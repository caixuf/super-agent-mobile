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

    /** 附件目录当前总字节（分享灌入前查总量上限）。 */
    public static long attachmentTotalBytes(Context ctx) {
        File[] files = attachmentDir(ctx).listFiles();
        long total = 0;
        if (files != null) for (File f : files) if (f.isFile()) total += f.length();
        return total;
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
            File[] atts = attachmentDir(ctx).listFiles();
            if (atts != null) {
                for (File f : atts) if (f.isFile() && f.delete()) removed++;
            }
            File photoCache = new File(ctx.getCacheDir(), "secretary-photos");
            File[] cached = photoCache.listFiles();
            if (cached != null) {
                for (File f : cached) if (f.isFile() && f.delete()) removed++;
            }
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
            File[] attsAfter = attachmentDir(ctx).listFiles();
            if (attsAfter != null) for (File f : attsAfter) if (f.isFile()) remaining++;
            File[] cachedAfter = photoCache.listFiles();
            if (cachedAfter != null) for (File f : cachedAfter) if (f.isFile()) remaining++;
            return new int[]{removed, remaining};
        }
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
                json = decryptVault(raw, iv);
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
        }
    }

    private static final byte[] AAD = "secretary_vault_v1".getBytes(StandardCharsets.UTF_8);

    /** AAD 解密；旧版无 AAD 密文回退解密（下次 save 自动重写为 AAD 版，不丢数据）。 */
    private static String decryptVault(byte[] raw, byte[] iv) throws Exception {
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), new GCMParameterSpec(GCM_TAG_BITS, iv));
            cipher.updateAAD(AAD);
            return new String(cipher.doFinal(raw, GCM_IV_BYTES, raw.length - GCM_IV_BYTES),
                    StandardCharsets.UTF_8);
        } catch (Exception aadFail) {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), new GCMParameterSpec(GCM_TAG_BITS, iv));
            return new String(cipher.doFinal(raw, GCM_IV_BYTES, raw.length - GCM_IV_BYTES),
                    StandardCharsets.UTF_8);
        }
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
