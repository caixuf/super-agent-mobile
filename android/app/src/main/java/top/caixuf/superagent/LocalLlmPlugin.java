package top.caixuf.superagent;

import android.content.Context;
import android.os.StatFs;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 本地小模型原生桥骨架（local-llm-spike 子任务 B，2026-12-22）。
 * 引擎选型与接入路径见 docs/local-llm.md：主选 llama.cpp JNI
 * （GGUF 双档通用），LiteRT-LM 为 Gemma 4 备选，MediaPipe
 * LLM Inference 已 maintenance-only 不新接。
 *
 * 本骨架的诚实口径（与全仓一致，不假流式、不假成功）：
 * - download / cancelDownload / status / deleteModel 是真实现：
 *   原生 HTTP（HttpURLConnection）落 filesDir/models/<modelId>/，
 *   Range 断点续传（.part 文件），完成后 sha256 校验再原子改名。
 * - load / generate 明说引擎未接入（reject，code
 *   local-llm/engine-not-integrated），绝不发假 token 事件、
 *   不把「文件在」冒充「模型已加载」。JNI 引擎接入后只换
 *   load/generate/stop 的内部实现，JS 契约不变。
 * - stop 幂等：骨架期无生成可停，明说 stopped=false。
 *
 * JS 契约以 src/modules/local-llm.js §④ 为准（A 线定版，
 * 本文件逐项对齐，不自创字段）：
 *   status() -> {models:{[id]:{state,downloadedBytes,totalBytes,
 *                sha256}}, loadedModelId, generating}
 *                state: missing|paused|ready|failed（只报落盘
 *                事实；目录外模型不报，JS 以目录为准对账；
 *                sha256 为下载完成时实测值存 sidecar 文件，
 *                未下载为 null，不在 status 时现算 GB 级哈希）
 *   download({id,url,file,sha256,resume}) -> {id,bytes,sha256}
 *                事件 {kind:'download-progress',id,
 *                      downloadedBytes,totalBytes}
 *   cancelDownload({id}) -> {cancelled}（半成品保留可续）
 *   deleteModel({id}) -> {deleted,freedBytes}（含半成品）
 *   load({id,file,contextTokens}) / unload()
 *                骨架期 load 明说引擎未接入 reject
 *                （code local-llm/load-failed，message 明说
 *                engine not integrated），不假装 loaded；
 *                unload 幂等 resolve
 *   generate({id,modelId,messages,maxTokens,temperature,
 *             topP,repeatPenalty})
 *                骨架期 reject（code
 *                local-llm/generate-failed，message 明说引擎
 *                未接入），不发任何假 token 事件；引擎接入后
 *                事件 {kind:'token',id,delta}* ->
 *                {kind:'done',id,finishReason} 并 resolve
 *                {id,text,finishReason}，聊天模板归原生套
 *   stop({id}) -> {stopped}，幂等
 *
 * 下载安全口径：
 * - 只收 https；重定向手动跟随（上限 5 跳，仍须 https），
 *   Hugging Face resolve 链接会 302 到 CDN，不跟随下不了；
 *   本桥不发任何鉴权头，gated 仓（Gemma 3/3n 官方仓）会
 *   401/403，明说 gated，不内嵌 token（见 docs/local-llm.md）。
 * - modelId / fileName 只收 [A-Za-z0-9._-] 且不含 ".."，
 *   防路径穿越；落点恒在 filesDir/models/ 之下。
 * - sha256 传了就必须对上：不对删 .part 并 reject
 *   local-llm/verify-failed，绝不把坏文件改名成正式模型。
 *   没传 sha256 时 sha256Verified=false 明说未钉校验和
 *   （与 voice.js approxBytes/null 口径一致），正式发布前
 *   模型清单必须钉版 sha256。
 * - 单下载并发：同一时刻只跑一个下载（1~3GB 文件并行下载
 *   只会互相拖慢且难算空间），忙时 reject local-llm/busy。
 * - expectedBytes 已知时先查可用空间（留 5% 余量），
 *   不够 reject local-llm/no-space，不下到一半才爆。
 * - 错误信息只带固定文案 + HTTP 状态码，不透传 exception
 *   message（可能含完整 URL），与 HttpStream 同口径。
 */
@CapacitorPlugin(name = "LocalLlm")
public class LocalLlmPlugin extends Plugin {

    private static final String ENGINE = "none"; // JNI 接入后改 "llama.cpp"
    private static final int CONNECT_TIMEOUT_MS = 15000;
    // 读超时是「多久没收到字节」而非总时长：大文件慢网下
    // 总时长可达小时级，但 60s 无字节基本可判定连接已死。
    private static final int READ_TIMEOUT_MS = 60000;
    private static final int MAX_REDIRECTS = 5;
    private static final int BUFFER_BYTES = 256 * 1024;
    private static final long PROGRESS_MIN_INTERVAL_MS = 250;

    private final ExecutorService pool = Executors.newSingleThreadExecutor(runnable -> {
        Thread t = new Thread(runnable, "local-llm-download");
        t.setDaemon(true);
        return t;
    });

    private final AtomicBoolean downloading = new AtomicBoolean(false);
    private volatile String downloadingModelId = "";
    private volatile HttpURLConnection activeConn;
    private volatile boolean cancelRequested = false;
    private volatile boolean destroyed = false;

    // ------------------------------------------------------------
    // status
    // ------------------------------------------------------------

    @PluginMethod
    public void status(PluginCall call) {
        // 只报落盘事实（A 线 §④）：扫 filesDir/models/<id>/，
        // 有正式文件=ready，只有 .part=paused，目录不存在的
        // 模型不报（JS 以其目录为准，缺席即 missing）。
        JSObject models = new JSObject();
        File root = modelsRoot();
        File[] dirs = root.isDirectory() ? root.listFiles() : null;
        if (dirs != null) {
            for (File dir : dirs) {
                if (!dir.isDirectory() || !isSafeName(dir.getName())) {
                    continue;
                }
                File[] files = dir.listFiles();
                if (files == null) {
                    continue;
                }
                File ready = null;
                File part = null;
                for (File f : files) {
                    if (!f.isFile()) {
                        continue;
                    }
                    if (f.getName().endsWith(".part")) {
                        part = f;
                    } else if (!f.getName().endsWith(".sha256")) {
                        ready = f;
                    }
                }
                JSObject entry = new JSObject();
                if (ready != null && ready.length() > 0) {
                    entry.put("state", "ready");
                    entry.put("downloadedBytes", ready.length());
                    entry.put("totalBytes", ready.length());
                    String sha = readSidecarSha256(ready);
                    if (sha != null) {
                        entry.put("sha256", sha);
                    } else {
                        entry.put("sha256", org.json.JSONObject.NULL);
                    }
                } else if (part != null && part.length() > 0) {
                    entry.put("state", "paused");
                    entry.put("downloadedBytes", part.length());
                    // 总量原生不知（清单 approxBytes 在 JS 侧），
                    // 报 0 让 JS 回落目录约数，不编造总量。
                    entry.put("totalBytes", 0L);
                    entry.put("sha256", org.json.JSONObject.NULL);
                } else {
                    continue;
                }
                models.put(dir.getName(), entry);
            }
        }
        JSObject ret = new JSObject();
        ret.put("models", models);
        ret.put("loadedModelId", org.json.JSONObject.NULL);
        ret.put("generating", false);
        call.resolve(ret);
    }

    // ------------------------------------------------------------
    // download / cancelDownload
    // ------------------------------------------------------------

    @PluginMethod
    public void download(PluginCall call) {
        String modelId = call.getString("id", "");
        String url = call.getString("url", "");
        String fileName = call.getString("file", "");
        String sha256Raw = call.getString("sha256", "");
        String sha256 = (sha256Raw == null ? "" : sha256Raw).trim().toLowerCase(Locale.ROOT);
        long expectedBytes = call.getLong("expectedBytes", 0L);
        if (!isSafeName(modelId) || !isSafeName(fileName)) {
            call.reject("bad id/file", "local-llm/bad-request");
            return;
        }
        if (!url.startsWith("https://")) {
            call.reject("only https model urls are accepted", "local-llm/bad-request");
            return;
        }
        if (!sha256.isEmpty() && !sha256.matches("[0-9a-f]{64}")) {
            call.reject("sha256 must be 64 hex chars", "local-llm/bad-request");
            return;
        }
        if (!downloading.compareAndSet(false, true)) {
            call.reject("another model download is in progress", "local-llm/busy");
            return;
        }
        downloadingModelId = modelId;
        cancelRequested = false;
        pool.execute(() -> {
            try {
                JSObject ret = runDownload(modelId, url, fileName, sha256, expectedBytes);
                call.resolve(ret);
            } catch (DownloadException e) {
                call.reject(e.getMessage(), e.code);
            } finally {
                activeConn = null;
                downloadingModelId = "";
                downloading.set(false);
            }
        });
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        String modelId = call.getString("id", "");
        boolean cancelled = false;
        if (downloading.get()
                && (modelId.isEmpty() || modelId.equals(downloadingModelId))) {
            cancelRequested = true;
            HttpURLConnection conn = activeConn;
            if (conn != null) {
                conn.disconnect();
            }
            cancelled = true; // .part 保留，下次 download 续传
        }
        JSObject ret = new JSObject();
        ret.put("cancelled", cancelled);
        call.resolve(ret);
    }

    private JSObject runDownload(String modelId, String url, String fileName,
                                 String sha256, long expectedBytes)
            throws DownloadException {
        File dir = new File(modelsRoot(), modelId);
        if (!dir.isDirectory() && !dir.mkdirs()) {
            throw new DownloadException("cannot create model dir", "local-llm/io");
        }
        File target = new File(dir, fileName);
        File part = new File(dir, fileName + ".part");

        // 已下完且校验对得上：直接回，不重复下几个 GB。
        if (target.isFile() && target.length() > 0) {
            String actual = sha256Of(target);
            if (sha256.isEmpty() || sha256.equals(actual)) {
                return downloadResult(modelId, target, actual, !sha256.isEmpty());
            }
            // 清单换版（sha 变了）：旧文件作废重下，不静默沿用。
            if (!target.delete()) {
                throw new DownloadException("cannot replace stale model file",
                        "local-llm/io");
            }
            new File(dir, fileName + ".sha256").delete();
        }

        if (expectedBytes > 0) {
            long need = expectedBytes - (part.isFile() ? part.length() : 0);
            long free = freeBytes(dir);
            if (need > 0 && free >= 0 && free < need + need / 20) {
                throw new DownloadException(
                        "not enough free space for model download",
                        "local-llm/no-space");
            }
        }

        long resumeFrom = part.isFile() ? part.length() : 0;
        HttpURLConnection conn = openFollowingRedirects(url, resumeFrom);
        activeConn = conn;
        int status = statusOf(conn);
        boolean append;
        long totalBytes;
        if (status == HttpURLConnection.HTTP_PARTIAL) {
            append = resumeFrom > 0;
            long len = conn.getContentLengthLong();
            totalBytes = len >= 0 ? resumeFrom + len : -1;
        } else if (status == HttpURLConnection.HTTP_OK) {
            // 服务器忽略 Range：从头下，覆盖 .part。
            append = false;
            resumeFrom = 0;
            totalBytes = conn.getContentLengthLong();
        } else if (status == 401 || status == 403) {
            conn.disconnect();
            throw new DownloadException(
                    "model url returned HTTP " + status
                            + " (gated repo needs license acceptance/token; "
                            + "pick a non-gated mirror)",
                    "local-llm/gated");
        } else if (status == 416 && resumeFrom > 0) {
            // Range 越界：.part 可能已是完整文件，走校验定夺。
            conn.disconnect();
            return finishPart(modelId, part, target, sha256);
        } else {
            conn.disconnect();
            throw new DownloadException(
                    "model url returned HTTP " + status, "local-llm/http");
        }

        long downloaded = resumeFrom;
        long lastProgressAt = 0;
        try (InputStream in = conn.getInputStream();
             FileOutputStream out = new FileOutputStream(part, append)) {
            byte[] buf = new byte[BUFFER_BYTES];
            int n;
            while ((n = in.read(buf)) != -1) {
                if (cancelRequested || destroyed) {
                    out.flush();
                    throw new DownloadException(
                            "download cancelled; partial file kept for resume",
                            "local-llm/cancelled");
                }
                out.write(buf, 0, n);
                downloaded += n;
                long now = System.currentTimeMillis();
                if (now - lastProgressAt >= PROGRESS_MIN_INTERVAL_MS) {
                    lastProgressAt = now;
                    notifyProgress(modelId, downloaded, totalBytes);
                }
            }
            out.flush();
            out.getFD().sync();
        } catch (IOException e) {
            if (cancelRequested || destroyed) {
                throw new DownloadException(
                        "download cancelled; partial file kept for resume",
                        "local-llm/cancelled");
            }
            throw new DownloadException(
                    "download interrupted (" + e.getClass().getSimpleName()
                            + "); partial file kept for resume",
                    "local-llm/network");
        } finally {
            conn.disconnect();
        }
        notifyProgress(modelId, downloaded, totalBytes);
        if (totalBytes > 0 && downloaded < totalBytes) {
            throw new DownloadException(
                    "download truncated; partial file kept for resume",
                    "local-llm/network");
        }
        return finishPart(modelId, part, target, sha256);
    }

    /** 校验 .part 的 sha256（若钉版）后原子改名为正式模型文件。 */
    private JSObject finishPart(String modelId, File part, File target,
                                String sha256) throws DownloadException {
        if (!part.isFile() || part.length() == 0) {
            throw new DownloadException("download produced no data",
                    "local-llm/network");
        }
        String actual = sha256Of(part);
        if (!sha256.isEmpty() && !sha256.equals(actual)) {
            // 坏文件不留：留着下次续传只会接着错。
            part.delete();
            throw new DownloadException(
                    "sha256 mismatch; partial file deleted",
                    "local-llm/verify-failed");
        }
        if (target.exists() && !target.delete()) {
            throw new DownloadException("cannot replace model file",
                    "local-llm/io");
        }
        if (!part.renameTo(target)) {
            throw new DownloadException("cannot finalize model file",
                    "local-llm/io");
        }
        writeSidecarSha256(target, actual);
        return downloadResult(modelId, target, actual, !sha256.isEmpty());
    }

    private JSObject downloadResult(String modelId, File target,
                                    String actualSha256, boolean verified) {
        // A 线 §④：{id, bytes, sha256}，sha256 为实测值；
        // verified 只决定 sidecar 是否可信标记，JS 侧以目录
        // 钉版值与实测值对账（sha256Verified 在 JS 算）。
        JSObject ret = new JSObject();
        ret.put("id", modelId);
        ret.put("bytes", target.length());
        ret.put("sha256", actualSha256);
        return ret;
    }

    /**
     * 手动跟随 https 重定向（HF resolve -> CDN 必经）。
     * 不用 setInstanceFollowRedirects：要保证每跳仍是 https，
     * 且 Range 头在重定向后仍带上（续传靠它）。
     */
    private HttpURLConnection openFollowingRedirects(String url, long resumeFrom)
            throws DownloadException {
        String current = url;
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            HttpURLConnection conn;
            try {
                conn = (HttpURLConnection) new URL(current).openConnection();
            } catch (IOException e) {
                throw new DownloadException("cannot open model url",
                        "local-llm/network");
            }
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestProperty("Accept-Encoding", "identity");
            if (resumeFrom > 0) {
                conn.setRequestProperty("Range", "bytes=" + resumeFrom + "-");
            }
            int status = statusOf(conn);
            if (status == 301 || status == 302 || status == 303
                    || status == 307 || status == 308) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || !location.startsWith("https://")) {
                    throw new DownloadException(
                            "model url redirected to a non-https location",
                            "local-llm/http");
                }
                current = location;
                continue;
            }
            return conn;
        }
        throw new DownloadException("too many redirects", "local-llm/http");
    }

    private int statusOf(HttpURLConnection conn) throws DownloadException {
        try {
            return conn.getResponseCode();
        } catch (IOException e) {
            conn.disconnect();
            if (cancelRequested || destroyed) {
                throw new DownloadException("download cancelled",
                        "local-llm/cancelled");
            }
            throw new DownloadException(
                    "cannot reach model url ("
                            + e.getClass().getSimpleName() + ")",
                    "local-llm/network");
        }
    }

    // ------------------------------------------------------------
    // load / generate / stop（骨架期明说引擎未接入）
    // ------------------------------------------------------------

    @PluginMethod
    public void load(PluginCall call) {
        String modelId = call.getString("id", "");
        String fileName = call.getString("file", "");
        if (isSafeName(modelId) && isSafeName(fileName)
                && !modelFile(modelId, fileName).isFile()) {
            call.reject("model file not downloaded yet",
                    "local-llm/model-missing");
            return;
        }
        // TODO(local-llm-spike): JNI 引擎接入后在此
        // llama_model_load + llama_init_from_model
        // （contextTokens 透传，同刻只驻留一个模型、加载新
        // 模型自动卸旧）；接入前不假装 loaded，message 明说。
        call.reject("local LLM engine not integrated yet "
                        + "(download/status work; see docs/local-llm.md)",
                "local-llm/load-failed");
    }

    @PluginMethod
    public void unload(PluginCall call) {
        // 骨架期无驻留模型；引擎接入后释放 context+model。
        // 幂等，恒 resolve（JS remove/unload 流程依赖）。
        JSObject ret = new JSObject();
        ret.put("unloaded", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void generate(PluginCall call) {
        // 入参（A 线 §④）：{id, modelId, messages, maxTokens,
        // temperature, topP, repeatPenalty}；聊天模板归原生套。
        if (call.getArray("messages") == null) {
            call.reject("messages is required", "local-llm/bad-request");
            return;
        }
        // TODO(local-llm-spike): JNI 接入后逐 token 发
        // {kind:'token', id, delta} 事件，结束发
        // {kind:'done', id, finishReason} 并 resolve
        // {id, text, finishReason}；接入前不发任何假 token。
        call.reject("local LLM engine not integrated yet "
                        + "(no fake streaming; see docs/local-llm.md)",
                "local-llm/generate-failed");
    }

    @PluginMethod
    public void stop(PluginCall call) {
        // 骨架期无生成可停；引擎接入后置 native stop 标志，
        // generate 循环在下一个 token 前退出并以
        // finishReason='stopped' 收尾。幂等，恒 resolve。
        JSObject ret = new JSObject();
        ret.put("stopped", false);
        call.resolve(ret);
    }

    // ------------------------------------------------------------
    // deleteModel
    // ------------------------------------------------------------

    @PluginMethod
    public void deleteModel(PluginCall call) {
        String modelId = call.getString("id", "");
        if (!isSafeName(modelId)) {
            call.reject("bad id", "local-llm/bad-request");
            return;
        }
        if (downloading.get() && modelId.equals(downloadingModelId)) {
            call.reject("model is downloading; cancel first",
                    "local-llm/busy");
            return;
        }
        // A 线只传 id：删 models/<id>/ 下全部（正式文件 +
        // .part + sha256 sidecar），释放空间口径一致。
        File dir = new File(modelsRoot(), modelId);
        long freed = 0;
        boolean deleted = false;
        File[] files = dir.isDirectory() ? dir.listFiles() : null;
        if (files != null) {
            for (File f : files) {
                if (f.isFile()) {
                    freed += f.length();
                    deleted = f.delete() || deleted;
                }
            }
            dir.delete();
        }
        JSObject ret = new JSObject();
        ret.put("deleted", deleted);
        ret.put("freedBytes", freed);
        call.resolve(ret);
    }

    // ------------------------------------------------------------
    // helpers
    // ------------------------------------------------------------

    @Override
    protected void handleOnDestroy() {
        destroyed = true;
        cancelRequested = true;
        HttpURLConnection conn = activeConn;
        if (conn != null) {
            conn.disconnect();
        }
        pool.shutdownNow();
        super.handleOnDestroy();
    }

    private File modelsRoot() {
        Context ctx = getContext();
        return new File(ctx.getFilesDir(), "models");
    }

    private File modelFile(String modelId, String fileName) {
        return new File(new File(modelsRoot(), modelId), fileName);
    }

    private static boolean isSafeName(String name) {
        return name != null && !name.isEmpty()
                && !name.contains("..")
                && name.matches("[A-Za-z0-9][A-Za-z0-9._-]*");
    }

    private static long freeBytes(File dir) {
        try {
            return new StatFs(dir.getAbsolutePath()).getAvailableBytes();
        } catch (RuntimeException e) {
            return -1;
        }
    }

    private static String sha256Of(File file) throws DownloadException {
        try (InputStream in = new FileInputStream(file)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buf = new byte[BUFFER_BYTES];
            int n;
            while ((n = in.read(buf)) != -1) {
                digest.update(buf, 0, n);
            }
            StringBuilder sb = new StringBuilder(64);
            for (byte b : digest.digest()) {
                sb.append(String.format(Locale.ROOT, "%02x", b));
            }
            return sb.toString();
        } catch (Exception e) {
            throw new DownloadException("cannot hash model file",
                    "local-llm/io");
        }
    }

    private void notifyProgress(String modelId, long downloaded, long total) {
        JSObject ev = new JSObject();
        ev.put("kind", "download-progress");
        ev.put("id", modelId);
        ev.put("downloadedBytes", downloaded);
        // 总量未知报 0，JS 回落目录 approxBytes（A 线口径）。
        ev.put("totalBytes", Math.max(0L, total));
        notifyListeners("localLlmEvent", ev);
    }

    private void writeSidecarSha256(File target, String sha256) {
        File sidecar = new File(target.getParentFile(),
                target.getName() + ".sha256");
        try (FileOutputStream out = new FileOutputStream(sidecar)) {
            out.write(sha256.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        } catch (IOException ignored) {
            // sidecar 写失败不推翻已校验的模型文件；status
            // sha256 回 null，JS 明说未钉版对账即可。
        }
    }

    private String readSidecarSha256(File target) {
        File sidecar = new File(target.getParentFile(),
                target.getName() + ".sha256");
        if (!sidecar.isFile() || sidecar.length() != 64) {
            return null;
        }
        try (InputStream in = new FileInputStream(sidecar)) {
            byte[] buf = new byte[64];
            int off = 0;
            int n;
            while (off < 64 && (n = in.read(buf, off, 64 - off)) != -1) {
                off += n;
            }
            String sha = new String(buf, 0, off,
                    java.nio.charset.StandardCharsets.UTF_8)
                    .trim().toLowerCase(Locale.ROOT);
            return sha.matches("[0-9a-f]{64}") ? sha : null;
        } catch (IOException e) {
            return null;
        }
    }

    private static final class DownloadException extends Exception {
        final String code;

        DownloadException(String message, String code) {
            super(message);
            this.code = code;
        }
    }
}
