package top.caixuf.superagent.secretary;

import android.content.Context;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * M10 秘书原生保险箱：分享捕获 / 通知摘要 / 闹钟计划 / 围栏 / 偏好的一份 JSON，
 * AES-256-GCM 加密落盘，密钥托管 Android Keystore（alias sa_secretary_key_v1，不可导出）。
 * 与 M1 SecureStore 分开：秘书线不碰 M1/M8 文件，密钥域隔离，任一损坏不拖垮另一边。
 *
 * 降级明说：API < 23 无 KeyGenParameterSpec，退化为 App 私有目录明文（allowBackup=false
 * 仍生效），capabilities.vaultEncrypted=false 暴露给 JS，不假装加密。
 * 解密失败抛异常，绝不返回空 JSON 冒充无数据。
 */
public final class SecretaryVault {
    private static final String KEY_ALIAS = "sa_secretary_key_v1";
    private static final String FILE_NAME = "secretary_vault.bin";
    private static final int GCM_IV_BYTES = 12;
    private static final int GCM_TAG_BITS = 128;
    private static final Object LOCK = new Object();

    private SecretaryVault() {}

    public static boolean isEncrypted() { return Build.VERSION.SDK_INT >= 23; }

    // 总量上限（防任意 App 直发 Intent 灌爆磁盘，评审 P1-10）
    public static final int MAX_CAPTURES = 500;
    public static final int MAX_NOTIFICATIONS = 500;
    public static final long MAX_ATTACHMENT_TOTAL_BYTES = 200L * 1024 * 1024;
    public static final long MAX_SHARE_BATCH_BYTES = 50L * 1024 * 1024;
    public static final int MAX_SHARE_IMAGES = 10;

    public interface Mutator { void mutate(JSONObject vault) throws Exception; }

    /**
     * 事务式 load-modify-save：全程持 LOCK，通知监听/分享/插件三入口并发
     * 不丢更新（评审 P1-7）。所有 RMW 调用方必须走这里，禁止裸 load+save。
     */
    public static JSONObject update(Context ctx, Mutator mutator) throws Exception {
        synchronized (LOCK) {
            JSONObject vault = load(ctx);
            mutator.mutate(vault);
            save(ctx, vault);
            return vault;
        }
    }

    /** 附件目录当前总字节（递归，分享灌入前查总量上限）。 */
    public static long attachmentTotalBytes(Context ctx) {
        return dirBytes(attachmentDir(ctx));
    }

    private static long dirBytes(File dir) {
        File[] files = dir.listFiles();
        long total = 0;
        if (files != null) for (File f : files) {
            total += f.isDirectory() ? dirBytes(f) : f.length();
        }
        return total;
    }

    /** 递归删除目录内全部文件/子目录，返回删除文件数（R3 P0：子目录不漏账）。 */
    private static int deleteRecursive(File dir) {
        int removed = 0;
        File[] files = dir.listFiles();
        if (files == null) return 0;
        for (File f : files) {
            if (f.isDirectory()) {
                removed += deleteRecursive(f);
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            } else if (f.delete()) removed++;
        }
        return removed;
    }

    /** 递归计数目录内仍存在的文件数（删后复扫）。 */
    private static int countRecursive(File dir) {
        File[] files = dir.listFiles();
        int n = 0;
        if (files != null) for (File f : files) {
            n += f.isDirectory() ? countRecursive(f) : 1;
        }
        return n;
    }

    /**
     * 清痕 scope=all 原生段：删保险箱文件（含 tmp）+ 附件目录全部文件 +
     * 拍照 cache。返回 {attachmentsRemoved, remaining}，remaining 为删后
     * 复扫仍存在的目标数，JS 据此 verified，账实相符才报清净。
     */
    public static int[] clearAll(Context ctx) {
        synchronized (LOCK) {
            int removed = 0;
            File vault = new File(ctx.getFilesDir(), FILE_NAME);
            File tmp = new File(ctx.getFilesDir(), FILE_NAME + ".tmp");
            if (vault.exists() && vault.delete()) removed++;
            if (tmp.exists() && tmp.delete()) removed++;
            removed += deleteRecursive(attachmentDir(ctx));
            File photoCache = new File(ctx.getCacheDir(), "secretary-photos");
            removed += deleteRecursive(photoCache);
            // 删 Keystore 密钥（P2）：文件删了密钥还留着，密文残差仍可解；
            // 密钥一并删，残差彻底不可解。下次 save 自动生成新密钥。
            boolean keyDeleted = true;
            if (isEncrypted()) {
                try {
                    KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
                    ks.load(null);
                    if (ks.containsAlias(KEY_ALIAS)) ks.deleteEntry(KEY_ALIAS);
                    keyDeleted = !ks.containsAlias(KEY_ALIAS);
                } catch (Exception e) {
                    keyDeleted = false;
                }
            }
            int remaining = 0;
            if (!keyDeleted) remaining++;
            if (vault.exists()) remaining++;
            if (tmp.exists()) remaining++;
            remaining += countRecursive(attachmentDir(ctx));
            remaining += countRecursive(photoCache);
            return new int[]{removed, remaining};
        }
    }

    // ---- 闹钟/围栏 id 索引（R3 P0 原生清痕账目）----
    // 保险箱读不出时靠索引按 requestCode=id.hashCode() 盲取消闹钟/
    // 围栏（PendingIntent extras 带标题/备注明文，清后不许到点弹）。
    // 索引只存 id（无标题/备注），与保险箱同目录；scheduleReminders
    // 全量同步写 complete 索引，addGeofence 增量追加（旧版存量围栏
    // 可能不在索引内，complete=false 时清痕计 remaining 不假报）。
    private static File indexFile(Context ctx, String name) {
        return new File(ctx.getFilesDir(), name);
    }

    public static void writeIdIndex(Context ctx, String name,
                                    java.util.Collection<String> ids, boolean complete) {
        synchronized (LOCK) {
            try (FileOutputStream fos = new FileOutputStream(indexFile(ctx, name))) {
                StringBuilder sb = new StringBuilder(complete ? "complete\n" : "partial\n");
                for (String id : ids) {
                    if (id != null && !id.isEmpty()) sb.append(id).append('\n');
                }
                fos.write(sb.toString().getBytes(StandardCharsets.UTF_8));
            } catch (Exception ignored) {
                // 索引写失败不清痕假报：clearAllData 读不到 complete 索引
                // 且保险箱读不出时计 remaining（见 SecretaryPlugin）。
            }
        }
    }

    /** 返回 {complete, ids}；索引不存在/读失败返回 null。 */
    public static Object[] readIdIndex(Context ctx, String name) {
        synchronized (LOCK) {
            File f = indexFile(ctx, name);
            if (!f.exists()) return null;
            try {
                byte[] raw = new byte[(int) f.length()];
                try (FileInputStream in = new FileInputStream(f)) {
                    int off = 0;
                    while (off < raw.length) {
                        int n = in.read(raw, off, raw.length - off);
                        if (n < 0) break;
                        off += n;
                    }
                }
                String[] lines = new String(raw, StandardCharsets.UTF_8).split("\n");
                java.util.List<String> ids = new java.util.ArrayList<>();
                for (int i = 1; i < lines.length; i++) {
                    if (!lines[i].trim().isEmpty()) ids.add(lines[i].trim());
                }
                return new Object[]{"complete".equals(lines[0].trim()), ids};
            } catch (Exception e) {
                return null;
            }
        }
    }

    public static void deleteIdIndex(Context ctx, String name) {
        synchronized (LOCK) {
            //noinspection ResultOfMethodCallIgnored
            indexFile(ctx, name).delete();
        }
    }

    // 旧版存量闹钟未证实标记：保险箱读不出且无 complete 索引时置位，
    // 后续清痕持续计 remaining；JS scheduleReminders 全量对账后解除
    // （未知旧闹钟靠 ReminderReceiver 保险箱成员校验抑制触发/续排）。
    public static void markAlarmsUnverified(Context ctx, boolean on) {
        ctx.getSharedPreferences("sa_secretary_meta", Context.MODE_PRIVATE)
                .edit().putBoolean("alarms_unverified", on).apply();
    }

    public static boolean alarmsUnverified(Context ctx) {
        return ctx.getSharedPreferences("sa_secretary_meta", Context.MODE_PRIVATE)
                .getBoolean("alarms_unverified", false);
    }

    public static JSONObject load(Context ctx) throws Exception {
        synchronized (LOCK) {
            File f = new File(ctx.getFilesDir(), FILE_NAME);
            if (!f.exists() || f.length() == 0) return empty();
            byte[] raw;
            try (FileInputStream in = new FileInputStream(f)) {
                raw = new byte[(int) f.length()];
                int off = 0;
                while (off < raw.length) {
                    int n = in.read(raw, off, raw.length - off);
                    if (n < 0) break;
                    off += n;
                }
            }
            String json;
            if (isEncrypted()) {
                if (raw.length <= GCM_IV_BYTES) throw new IllegalStateException("secretary vault corrupt: too short");
                byte[] iv = new byte[GCM_IV_BYTES];
                System.arraycopy(raw, 0, iv, 0, GCM_IV_BYTES);
                try {
                    json = decryptWithAad(raw, iv);
                    markAadMigrated(ctx); // AAD 版已证实，回退永久关闭
                } catch (Exception aadFail) {
                    // AAD 回退迁移截止（R3 P2）：仅迁移完成前允许旧版
                    // 无 AAD 解密；成功后立即全量重写为 AAD 版并置
                    // 截止标记，此后旧密文（含调换/回滚副本）一律拒绝。
                    if (aadMigrated(ctx)) throw aadFail;
                    json = decryptLegacyNoAad(raw, iv);
                    JSONObject migrated = new JSONObject(json);
                    save(ctx, migrated); // 一次性重写为 AAD 版（save 内置标记）
                }
            } else {
                json = new String(raw, StandardCharsets.UTF_8);
            }
            JSONObject obj = new JSONObject(json);
            JSONObject e = empty();
            for (String k : new String[]{"captures", "notifications", "alarms", "geofences"}) {
                if (!obj.has(k)) obj.put(k, e.getJSONArray(k));
            }
            if (!obj.has("prefs")) obj.put("prefs", e.getJSONObject("prefs"));
            return obj;
        }
    }

    public static void save(Context ctx, JSONObject obj) throws Exception {
        synchronized (LOCK) {
            byte[] plain = obj.toString().getBytes(StandardCharsets.UTF_8);
            byte[] out;
            if (isEncrypted()) {
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
                cipher.updateAAD(AAD); // AAD 绑定用途（P2），密文不能挪作他用
                byte[] iv = cipher.getIV();
                byte[] ct = cipher.doFinal(plain);
                out = new byte[iv.length + ct.length];
                System.arraycopy(iv, 0, out, 0, iv.length);
                System.arraycopy(ct, 0, out, iv.length, ct.length);
            } else {
                out = plain;
            }
            // 先写临时文件再 rename，避免写一半进程被杀损坏整箱
            File tmp = new File(ctx.getFilesDir(), FILE_NAME + ".tmp");
            try (FileOutputStream fos = new FileOutputStream(tmp)) { fos.write(out); }
            File dst = new File(ctx.getFilesDir(), FILE_NAME);
            if (!tmp.renameTo(dst)) {
                try (FileOutputStream fos = new FileOutputStream(dst)) { fos.write(out); }
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            }
            if (isEncrypted()) markAadMigrated(ctx); // 落盘恒 AAD 版
        }
    }

    private static final byte[] AAD = "secretary_vault_v1".getBytes(StandardCharsets.UTF_8);

    private static String decryptWithAad(byte[] raw, byte[] iv) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), new GCMParameterSpec(GCM_TAG_BITS, iv));
        cipher.updateAAD(AAD);
        return new String(cipher.doFinal(raw, GCM_IV_BYTES, raw.length - GCM_IV_BYTES),
                StandardCharsets.UTF_8);
    }

    /** 旧版无 AAD 解密：仅 AAD 迁移截止前调用（见 load）。 */
    private static String decryptLegacyNoAad(byte[] raw, byte[] iv) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), new GCMParameterSpec(GCM_TAG_BITS, iv));
        return new String(cipher.doFinal(raw, GCM_IV_BYTES, raw.length - GCM_IV_BYTES),
                StandardCharsets.UTF_8);
    }

    // AAD 迁移截止标记（SharedPreferences 只存布尔，不含数据）：
    // 置位后无 AAD 回退永久关闭，旧密文调换/回滚无法洗白。
    private static boolean aadMigrated(Context ctx) {
        return ctx.getSharedPreferences("sa_secretary_meta", Context.MODE_PRIVATE)
                .getBoolean("vault_aad_migrated", false);
    }

    private static void markAadMigrated(Context ctx) {
        ctx.getSharedPreferences("sa_secretary_meta", Context.MODE_PRIVATE)
                .edit().putBoolean("vault_aad_migrated", true).apply();
    }

    private static JSONObject empty() throws Exception {
        JSONObject o = new JSONObject();
        o.put("captures", new JSONArray());
        o.put("notifications", new JSONArray());
        o.put("alarms", new JSONArray());
        o.put("geofences", new JSONArray());
        JSONObject prefs = new JSONObject();
        prefs.put("contentCapture", false);          // 通知内容捕获默认关（隐私默认）
        prefs.put("allowlist", new JSONArray());
        o.put("prefs", prefs);
        o.put("widgetText", "");
        return o;
    }

    private static SecretKey getOrCreateKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) {
            return ((KeyStore.SecretKeyEntry) ks.getEntry(KEY_ALIAS, null)).getSecretKey();
        }
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return gen.generateKey();
    }

    /** 附件目录（拍照/分享图片本体，App 私有；文件名随机，不带原名防泄漏）。 */
    public static File attachmentDir(Context ctx) {
        File d = new File(ctx.getFilesDir(), "secretary-attachments");
        //noinspection ResultOfMethodCallIgnored
        d.mkdirs();
        return d;
    }

    public static String newId(String prefix) {
        return prefix + Long.toString(System.currentTimeMillis(), 36)
                + Integer.toString((int) (Math.random() * 1_000_000), 36);
    }

    public static String b64(byte[] b) { return Base64.encodeToString(b, Base64.NO_WRAP); }
}
