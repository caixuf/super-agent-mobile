package top.caixuf.superagent;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteFullException;
import android.database.sqlite.SQLiteOpenHelper;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * M1+M8 原生安全存储：SQLite KV + 字段级 AES-256-GCM，密钥托管 Android Keystore（不可导出）。
 *
 * 契约（docs/backend-modules-contract.md §4 M1）：
 *   get({key}) -> {value: string|null}
 *   set({key, value}) / remove({key})
 *   info() -> {backend, db_bytes, keys, sdk}
 *   keys() -> {keys: string[]}   （契约外附加：JS 水合枚举用，只暴露键名元数据）
 * 表 kv(k TEXT PRIMARY KEY, v TEXT, updated INTEGER)，v = base64(IV(12B) || AES-GCM 密文)。
 * Keystore alias = sa_store_key_v1。
 *
 * 失败语义：解密失败（密钥失效/数据损坏）以错误码 storage/corrupt reject，绝不返回空串冒充无数据；
 * API < 23 无 KeyGenParameterSpec，以 storage/unavailable reject，JS 层显式降级并明说。
 * 残差（契约明说）：DB 元数据（行数/大小/时间戳/键名）可见，值本身加密。
 *
 * 注册：MainActivity.registerPlugin(SecureStorePlugin.class) —— 归 M8 线（契约 §1），本文件不自注册。
 */
@CapacitorPlugin(name = "SecureStore")
public class SecureStorePlugin extends Plugin {

    private static final String KEY_ALIAS = "sa_store_key_v1";
    private static final String DB_NAME = "sa_secure_store.db";
    private static final int DB_VERSION = 1;
    private static final int GCM_IV_BYTES = 12;
    private static final int GCM_TAG_BITS = 128;

    private static final String ERR_CORRUPT = "storage/corrupt";
    private static final String ERR_QUOTA = "storage/quota";
    private static final String ERR_UNAVAILABLE = "storage/unavailable";

    // 单线程串行执行：保证 JS 侧 bak->main 轮换等写入顺序，SQLite/加解密不占主线程
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private StoreDb dbHelper;
    private boolean aadMigrationChecked = false; // 本进程已跑一次性迁移
    private boolean aadMigrated = false; // 迁移截止已置位：回退永久关闭

    @Override
    public void load() {
        dbHelper = new StoreDb(getContext());
    }

    @Override
    protected void handleOnDestroy() {
        executor.shutdown();
        if (dbHelper != null) dbHelper.close();
        super.handleOnDestroy();
    }

    // ---------------- Capacitor 方法 ----------------

    @PluginMethod
    public void get(PluginCall call) {
        String key = call.getString("key");
        if (!validKey(call, key)) return;
        run(call, () -> {
            String stored = queryValue(key);
            JSObject ret = new JSObject();
            if (stored == null) {
                ret.put("value", JSONObject.NULL);
            } else {
                ret.put("value", decrypt(key, stored));
            }
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void set(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (!validKey(call, key)) return;
        if (value == null) {
            call.reject("set value must not be null; use remove()", ERR_UNAVAILABLE);
            return;
        }
        run(call, () -> {
            ContentValues cv = new ContentValues();
            cv.put("k", key);
            cv.put("v", encrypt(key, value));
            cv.put("updated", System.currentTimeMillis());
            db().insertWithOnConflict("kv", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
            call.resolve();
        });
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String key = call.getString("key");
        if (!validKey(call, key)) return;
        run(call, () -> {
            db().delete("kv", "k = ?", new String[]{key});
            call.resolve();
        });
    }

    @PluginMethod
    public void info(PluginCall call) {
        run(call, () -> {
            requireKeystore();
            JSObject ret = new JSObject();
            ret.put("backend", "sqlite-aesgcm-keystore");
            File f = getContext().getDatabasePath(DB_NAME);
            ret.put("db_bytes", f.exists() ? f.length() : 0);
            ret.put("keys", countKeys());
            ret.put("sdk", Build.VERSION.SDK_INT);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void keys(PluginCall call) {
        run(call, () -> {
            JSArray arr = new JSArray();
            try (Cursor c = db().query("kv", new String[]{"k"}, null, null, null, null, null)) {
                while (c.moveToNext()) arr.put(c.getString(0));
            }
            JSObject ret = new JSObject();
            ret.put("keys", arr);
            call.resolve(ret);
        });
    }

    /**
     * 清痕 scope=all 原生收尾（P2）：删全部行 + WAL checkpoint(TRUNCATE) +
     * VACUUM 回收页 + 删 Keystore 密钥，复扫计数。JS clearTraces 在逐键
     * 删除验证后调用；verified 只在 remaining==0 时 true。
     * 删密钥后下次 set 自动生成新密钥（新装语义）。
     */
    @PluginMethod
    public void clearAllData(PluginCall call) {
        run(call, () -> {
            SQLiteDatabase database = db();
            database.delete("kv", null, null);
            try (Cursor c = database.rawQuery("PRAGMA wal_checkpoint(TRUNCATE)", null)) {
                if (c.moveToFirst()) { /* checkpoint 结果读掉即完成 */ }
            }
            database.execSQL("VACUUM");
            boolean keyDeleted = true;
            try {
                KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
                ks.load(null);
                if (ks.containsAlias(KEY_ALIAS)) ks.deleteEntry(KEY_ALIAS);
                keyDeleted = !ks.containsAlias(KEY_ALIAS);
            } catch (Exception e) {
                keyDeleted = false;
            }
            long remaining = countKeys() + (keyDeleted ? 0 : 1);
            JSObject ret = new JSObject();
            ret.put("verified", remaining == 0);
            ret.put("keyDeleted", keyDeleted);
            ret.put("remaining", remaining);
            call.resolve(ret);
        });
    }

    // ---------------- 内部 ----------------

    private interface Task { void run() throws Exception; }

    private void run(PluginCall call, Task task) {
        executor.execute(() -> {
            try {
                ensureAadMigration();
                task.run();
            } catch (StoreException e) {
                call.reject(e.getMessage(), e.code, e);
            } catch (SQLiteFullException e) {
                call.reject("SQLite storage full: " + e.getMessage(), ERR_QUOTA, e);
            } catch (Exception e) {
                call.reject("SecureStore failure: " + e.getMessage(), ERR_UNAVAILABLE, e);
            }
        });
    }

    private boolean validKey(PluginCall call, String key) {
        if (key == null || key.isEmpty() || key.length() > 256) {
            call.reject("invalid key", ERR_UNAVAILABLE);
            return false;
        }
        return true;
    }

    private SQLiteDatabase db() {
        requireKeystore();
        return dbHelper.getWritableDatabase();
    }

    private void requireKeystore() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            throw new StoreException(ERR_UNAVAILABLE,
                    "Android Keystore AES requires API 23+, device SDK=" + Build.VERSION.SDK_INT);
        }
    }

    private String queryValue(String key) {
        try (Cursor c = db().query("kv", new String[]{"v"}, "k = ?",
                new String[]{key}, null, null, null)) {
            return c.moveToFirst() ? c.getString(0) : null;
        }
    }

    private long countKeys() {
        try (Cursor c = db().rawQuery("SELECT COUNT(*) FROM kv", null)) {
            return c.moveToFirst() ? c.getLong(0) : 0;
        }
    }

    /**
     * 取 Keystore 密钥；alias 不存在才生成。alias 存在但取不出（密钥失效/被清）时
     * 显式报错，绝不静默生成新密钥把旧数据变成不可解的孤儿还假装正常。
     */
    private SecretKey secretKey() throws Exception {
        requireKeystore();
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) {
            KeyStore.Entry entry = ks.getEntry(KEY_ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) {
                return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            }
            throw new StoreException(ERR_CORRUPT,
                    "Keystore key " + KEY_ALIAS + " exists but is unreadable (invalidated?)");
        }
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .build());
        return gen.generateKey();
    }

    private String encrypt(String key, String plaintext) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, secretKey());
        // AAD 绑定键名（P2）：密文行间调换（把 llm_cfg 密文挪到 sync_cfg）
        // 解密即失败，不设防的旧版靠回退迁移（见 decrypt）。
        cipher.updateAAD(key.getBytes(StandardCharsets.UTF_8));
        byte[] iv = cipher.getIV();
        byte[] ct = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
        byte[] out = new byte[iv.length + ct.length];
        System.arraycopy(iv, 0, out, 0, iv.length);
        System.arraycopy(ct, 0, out, iv.length, ct.length);
        return Base64.encodeToString(out, Base64.NO_WRAP);
    }

    private String decrypt(String key, String stored) throws Exception {
        byte[] raw;
        try {
            raw = Base64.decode(stored, Base64.NO_WRAP);
        } catch (IllegalArgumentException e) {
            throw new StoreException(ERR_CORRUPT, "stored value is not valid base64", e);
        }
        if (raw.length <= GCM_IV_BYTES) {
            throw new StoreException(ERR_CORRUPT, "stored value too short (truncated?)");
        }
        byte[] iv = new byte[GCM_IV_BYTES];
        byte[] ct = new byte[raw.length - GCM_IV_BYTES];
        System.arraycopy(raw, 0, iv, 0, GCM_IV_BYTES);
        System.arraycopy(raw, GCM_IV_BYTES, ct, 0, ct.length);
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, secretKey(), new GCMParameterSpec(GCM_TAG_BITS, iv));
            cipher.updateAAD(key.getBytes(StandardCharsets.UTF_8));
            return new String(cipher.doFinal(ct), StandardCharsets.UTF_8);
        } catch (Exception aadFail) {
            // AAD 回退迁移截止（R3 P2）：一次性全量迁移（ensureAadMigration）
            // 完成并置截止标记后回退永久关闭——旧行调换/回滚副本无法再
            // 靠回退解密洗白。截止前回退成功就地重写为 AAD 版。
            if (aadMigrated) {
                throw new StoreException(ERR_CORRUPT,
                        "AES-GCM decrypt failed (key invalidated or data corrupt)", aadFail);
            }
            try {
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, secretKey(), new GCMParameterSpec(GCM_TAG_BITS, iv));
                String plain = new String(cipher.doFinal(ct), StandardCharsets.UTF_8);
                try {
                    ContentValues cv = new ContentValues();
                    cv.put("k", key);
                    cv.put("v", encrypt(key, plain));
                    cv.put("updated", System.currentTimeMillis());
                    db().insertWithOnConflict("kv", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
                } catch (Exception ignored) {
                    // 重写失败不阻断读取，下次 set 自然写 AAD 版
                }
                return plain;
            } catch (Exception e) {
                throw new StoreException(ERR_CORRUPT,
                        "AES-GCM decrypt failed (key invalidated or data corrupt)", e);
            }
        }
    }

    /**
     * AAD 一次性全量迁移（R3 P2）：首次调用时遍历全部行，旧版无 AAD
     * 行解密后过键名 schema 校验才重写为 AAD 版——调换到别键的旧行
     * 明文形状与目标键不符，不洗白（留原行，截止后不可读，明说于
     * 代码账目）；双路都解不开的损坏行留原样。全量过完置 meta
     * 截止标记，此后 decrypt 不再回退。标记存 meta 表，清痕删 kv
     * 不删标记（新写恒 AAD，无需再开回退窗口）。
     */
    private void ensureAadMigration() throws Exception {
        if (aadMigrationChecked) return;
        SQLiteDatabase database = db();
        database.execSQL("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)");
        try (Cursor c = database.query("meta", new String[]{"v"}, "k = ?",
                new String[]{"aad_migrated"}, null, null, null)) {
            if (c.moveToFirst() && "1".equals(c.getString(0))) {
                aadMigrated = true;
                aadMigrationChecked = true;
                return;
            }
        }
        java.util.List<String[]> rows = new java.util.ArrayList<>();
        try (Cursor c = database.query("kv", new String[]{"k", "v"}, null, null, null, null, null)) {
            while (c.moveToNext()) rows.add(new String[]{c.getString(0), c.getString(1)});
        }
        for (String[] row : rows) {
            String key = row[0];
            String plain;
            try {
                plain = decryptAadOnly(key, row[1]);
                continue; // 已是 AAD 版
            } catch (Exception aadFail) {
                try {
                    plain = decryptLegacyOnly(row[1]);
                } catch (Exception legacyFail) {
                    continue; // 损坏行：留原样，截止后仍报 corrupt 不假装
                }
            }
            if (!legacyPlainMatchesKey(key, plain)) {
                continue; // 疑似调换旧行：不重写洗白，截止后不可读
            }
            ContentValues cv = new ContentValues();
            cv.put("k", key);
            cv.put("v", encrypt(key, plain));
            cv.put("updated", System.currentTimeMillis());
            database.insertWithOnConflict("kv", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
        }
        ContentValues flag = new ContentValues();
        flag.put("k", "aad_migrated");
        flag.put("v", "1");
        database.insertWithOnConflict("meta", null, flag, SQLiteDatabase.CONFLICT_REPLACE);
        aadMigrated = true;
        aadMigrationChecked = true;
    }

    private String decryptAadOnly(String key, String stored) throws Exception {
        byte[][] parts = splitIvCt(stored);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, secretKey(),
                new GCMParameterSpec(GCM_TAG_BITS, parts[0]));
        cipher.updateAAD(key.getBytes(StandardCharsets.UTF_8));
        return new String(cipher.doFinal(parts[1]), StandardCharsets.UTF_8);
    }

    private String decryptLegacyOnly(String stored) throws Exception {
        byte[][] parts = splitIvCt(stored);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, secretKey(),
                new GCMParameterSpec(GCM_TAG_BITS, parts[0]));
        return new String(cipher.doFinal(parts[1]), StandardCharsets.UTF_8);
    }

    private byte[][] splitIvCt(String stored) throws Exception {
        byte[] raw = Base64.decode(stored, Base64.NO_WRAP);
        if (raw.length <= GCM_IV_BYTES) throw new StoreException(ERR_CORRUPT, "stored value too short");
        byte[] iv = new byte[GCM_IV_BYTES];
        byte[] ct = new byte[raw.length - GCM_IV_BYTES];
        System.arraycopy(raw, 0, iv, 0, GCM_IV_BYTES);
        System.arraycopy(raw, GCM_IV_BYTES, ct, 0, ct.length);
        return new byte[][]{iv, ct};
    }

    /**
     * 旧行明文与键名 schema 对账（防调换洗白）：已知键按各自形状
     * 校验；quarantine 键本就是损坏原文隔离，任意文本放行（调换进
     * quarantine 无害，调换出 quarantine 进正式键会被正式键 schema 拦）。
     * 未知键要求 JSON 可解析（新键须登记此处或 ALL_NATIVE_KEYS 账目）。
     */
    private boolean legacyPlainMatchesKey(String key, String plain) {
        try {
            switch (key) {
                case "sa_mem_v2":
                case "sa_mem_v2_bak": {
                    JSONObject o = new JSONObject(plain);
                    return o.optInt("schema") == 2 && o.has("checksum")
                            && o.optJSONArray("items") != null;
                }
                case "sa_mem_v1":
                case "sa_mem_v1_backup":
                    return new JSONObject(plain).optJSONArray("items") != null;
                case "sa_device_id":
                    return plain.startsWith("dev-");
                case "sa_secretary_v1": {
                    JSONObject o = new JSONObject(plain);
                    return o.optJSONArray("reminders") != null
                            || o.optJSONArray("tasks") != null;
                }
                case "sa_sync_queue_v1":
                case "sec:sa_sync_queue_v1":
                    return new JSONObject(plain).optJSONArray("ops") != null;
                case "sec:connect_cfg_v1":
                case "sec:sync_cfg":
                    return new JSONObject(plain).optString("base", null) != null;
                case "sec:sa_sync_token_v1":
                    return !plain.isEmpty() && !plain.trim().startsWith("{");
                case "sa_mem_v2_quarantine":
                case "sa_mem_v2_quarantine_bak":
                case "sa_secretary_v1_quarantine":
                    return true;
                default:
                    new JSONObject(plain); // 未知键至少须是 JSON 对象
                    return true;
            }
        } catch (Exception e) {
            return false;
        }
    }

    private static class StoreException extends RuntimeException {
        final String code;
        StoreException(String code, String message) { super(message); this.code = code; }
        StoreException(String code, String message, Throwable cause) { super(message, cause); this.code = code; }
    }

    private static class StoreDb extends SQLiteOpenHelper {
        StoreDb(Context ctx) { super(ctx, DB_NAME, null, DB_VERSION); }

        @Override
        public void onConfigure(SQLiteDatabase db) {
            super.onConfigure(db);
            db.enableWriteAheadLogging(); // 崩溃一致性：WAL + 默认 synchronous=FULL
        }

        @Override
        public void onCreate(SQLiteDatabase db) {
            db.execSQL("CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, updated INTEGER NOT NULL)");
        }

        @Override
        public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
            // 永不破坏性升级：未来版本在此做增量迁移，旧数据（加密记忆）不得丢弃
        }
    }
}
