package top.caixuf.superagent;

import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 原生 HTTP 流式桥（CORS 根治，2026-12-21）：WebView 裸 fetch 受
 * CORS 预检约束（MiniMax 不放行 x-api-key/anthropic-version，
 * OpenAI/方舟连 Authorization 都不放行）；CapacitorHttp 官方
 * 通道整包缓冲无流式。故自有桥：HttpURLConnection 分块读、
 * 事件回传 JS（src/modules/native-http.js 适配成 fetch 形态）。
 *
 * 契约：start({id,url,method,headers,body}) / cancel({id})；
 * 事件 httpEvent: {id,kind:headers,status,headers} ->
 * {id,kind:chunk,data:base64}* -> {id,kind:done|error,message}。
 * 安全：重定向不跟随（3xx 原样回 JS 分类，key 不跨源转发）；
 * 只收 http/https；错误信息不带请求头/key。
 */
@CapacitorPlugin(name = "HttpStream")
public class HttpStreamPlugin extends Plugin {

    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final Map<String, HttpURLConnection> inflight = new ConcurrentHashMap<>();

    @PluginMethod
    public void start(PluginCall call) {
        String id = call.getString("id", "");
        String url = call.getString("url", "");
        String method = call.getString("method", "GET");
        String body = call.getString("body", "");
        JSObject headers = call.getObject("headers", new JSObject());
        if (id.isEmpty() || !(url.startsWith("https://") || url.startsWith("http://"))) {
            call.reject("bad request");
            return;
        }
        call.resolve();
        pool.execute(() -> run(id, url, method, headers, body));
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String id = call.getString("id", "");
        HttpURLConnection conn = inflight.remove(id);
        if (conn != null) conn.disconnect();
        call.resolve();
    }

    private void emit(JSObject ev) {
        notifyListeners("httpEvent", ev);
    }

    private void run(String id, String url, String method, JSObject headers, String body) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            inflight.put(id, conn);
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(0); // idle/总超时由 JS 侧 AbortSignal 管
            conn.setRequestMethod(method);
            Iterator<String> keys = headers.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                conn.setRequestProperty(k, headers.optString(k, ""));
            }
            if (body != null && !body.isEmpty()) {
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                conn.setDoOutput(true);
                conn.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bytes);
                }
            }
            int status = conn.getResponseCode();
            JSObject head = new JSObject();
            head.put("id", id);
            head.put("kind", "headers");
            head.put("status", status);
            JSObject respHeaders = new JSObject();
            for (Map.Entry<String, List<String>> e : conn.getHeaderFields().entrySet()) {
                if (e.getKey() == null || e.getValue() == null || e.getValue().isEmpty()) continue;
                respHeaders.put(e.getKey().toLowerCase(), String.join(", ", e.getValue()));
            }
            head.put("headers", respHeaders);
            emit(head);
            InputStream in = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            if (in != null) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) != -1) {
                    if (n == 0) continue;
                    JSObject chunk = new JSObject();
                    chunk.put("id", id);
                    chunk.put("kind", "chunk");
                    chunk.put("data", Base64.encodeToString(buf, 0, n, Base64.NO_WRAP));
                    emit(chunk);
                }
                in.close();
            }
            JSObject done = new JSObject();
            done.put("id", id);
            done.put("kind", "done");
            emit(done);
        } catch (Exception e) {
            JSObject err = new JSObject();
            err.put("id", id);
            err.put("kind", "error");
            err.put("message", e.getClass().getSimpleName() + ": " + String.valueOf(e.getMessage()));
            emit(err);
        } finally {
            inflight.remove(id);
            if (conn != null) conn.disconnect();
        }
    }
}
