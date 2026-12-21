package top.caixuf.superagent;

import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.HttpURLConnection;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

import javax.net.ssl.SSLException;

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
 * 只收 http/https；错误信息只带异常类名与固定文案，不透传
 * exception message（可能含 host/URL），更不带请求头/key。
 *
 * 有界口径（R7 N1/N5）：start 同步登记 inflight 占位再派发
 * 线程，cancel 先于 start 注册时记入有界墓碑集、start 见墓
 * 碑直接不发请求——取消竞态下请求不得发出；线程池与排队
 * 均有界，满载明说拒绝；readTimeout 非零有限值兜底（JS 侧
 * idle/总超时为主口径，JS 已死时原生线程不无限期阻塞）；
 * handleOnDestroy 断全部在途连接并关池。JS 侧 chunk 队列
 * 上限见 native-http.js（背压界在 JS 队列）。
 *
 * 取消时序语义（R8-1/R8-3）：墓碑命中除不发请求外还发终态
 * error 事件——真取消时 JS 已 settle、事件被丢弃无害；陈旧
 * 墓碑误吞新请求时 JS 立即 settle 不靠超时（JS id 另带会话
 * 随机前缀防撞，双保险）。run 内在 connect() 建立连接后、
 * 写 body / 取响应码（请求字节真正发出点）前复查 cancelled：
 * cancel 落在复查之前 => 零请求字节发出（硬保证）；cancel
 * 落在复查之后、字节刷出之前 => disconnect() 中断发起中
 * 的连接，Android OkHttp 底座下后续写/读应失败而非重发，
 * 但此微秒窗不作硬保证（真机时序未测）；字节已刷出后
 * cancel 与 fetch abort 同义——断连停读、不再交付事件，
 * 已到达服务器的请求不回收。
 */
@CapacitorPlugin(name = "HttpStream")
public class HttpStreamPlugin extends Plugin {

    private static final int CONNECT_TIMEOUT_MS = 15000;
    // JS idle（默认 30s）/总超时（默认 60s）为主口径；此为
    // JS 已死无人 cancel 时的兜底上限，须显著大于 JS 口径。
    private static final int READ_TIMEOUT_MS = 300000;
    private static final int MAX_CANCELLED_TOMBSTONES = 256;

    /** 在途请求占位：start 注册时即建，conn 连接后回填。 */
    private static final class Inflight {
        volatile HttpURLConnection conn;
        volatile boolean cancelled;
        // 排队中任务引用：cancel 时可从池队列摘除，立刻释放
        // 队列位，不等被线程取出才发现已取消（R8-4）。
        volatile Runnable task;
    }

    // 线程数与排队均有界（R8-4）：core=max=8，前 8 个并发流
    // 立刻上线程——聊天长流+发现+测试连接同开不互相排队等
    // 长流结束（旧 core=2 时第 3 流排队等前两流，注释与实际
    // 不符）。第 9 起进 32 队列，满载 RejectedExecution 明说
    // 拒绝。allowCoreThreadTimeOut：空闲 60s 线程回收，不常驻。
    private final ThreadPoolExecutor pool = createPool();

    private static ThreadPoolExecutor createPool() {
        ThreadPoolExecutor executor = new ThreadPoolExecutor(
                8, 8, 60, TimeUnit.SECONDS, new ArrayBlockingQueue<>(32),
                runnable -> {
                    Thread t = new Thread(runnable, "http-stream");
                    t.setDaemon(true);
                    return t;
                },
                new ThreadPoolExecutor.AbortPolicy());
        executor.allowCoreThreadTimeOut(true);
        return executor;
    }
    private final Map<String, Inflight> inflight = new ConcurrentHashMap<>();
    // cancel 先于 start 的墓碑：LRU 有界；id 带 JS 会话随机
    // 前缀，页面重载不复用旧 id 空间（R8-3），陈旧墓碑靠
    // LRU 淘汰，误吞时终态 error 让 JS 立即 settle。
    private final Map<String, Boolean> cancelledIds = Collections.synchronizedMap(
            new LinkedHashMap<String, Boolean>(16, 0.75f, true) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<String, Boolean> eldest) {
                    return size() > MAX_CANCELLED_TOMBSTONES;
                }
            });
    // start 注册 / cancel 查表 / destroy 清理三者同锁，关掉
    // 「查墓碑与登记之间 cancel 插进来」的竞态窗口。
    private final Object registryLock = new Object();
    private volatile boolean destroyed = false;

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
        Inflight holder = new Inflight();
        int outcome; // 0=派发 1=墓碑不发 2=重复 id 3=已销毁
        synchronized (registryLock) {
            if (destroyed) {
                outcome = 3;
            } else if (cancelledIds.remove(id) != null) {
                outcome = 1; // cancel 先行：请求根本不发
            } else if (inflight.putIfAbsent(id, holder) != null) {
                outcome = 2;
            } else {
                outcome = 0; // 先登记占位，再派发执行
            }
        }
        if (outcome == 3) {
            call.reject("plugin destroyed");
            return;
        }
        if (outcome == 2) {
            call.reject("duplicate id");
            return;
        }
        call.resolve();
        if (outcome == 1) {
            // R8-3：墓碑命中发终态 error。真 cancel-before-start
            // 时 JS 已 finished、事件被丢弃；陈旧墓碑误吞时 JS
            // fetch 立即 reject settle，不靠调用方超时。
            emitError(id, "原生桥请求已被取消（墓碑命中），未发出");
            return;
        }
        Runnable task = () -> run(id, url, method, headers, body, holder);
        holder.task = task;
        try {
            pool.execute(task);
        } catch (RejectedExecutionException e) {
            inflight.remove(id, holder);
            if (!holder.cancelled) emitError(id, "原生桥请求队列已满，已拒绝");
        }
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String id = call.getString("id", "");
        Inflight holder;
        synchronized (registryLock) {
            holder = inflight.get(id);
            if (holder == null) {
                // start 尚未注册（或已结束）：记墓碑，后到的
                // start 见墓碑不发请求；已结束的 id 墓碑由
                // LRU 上限自然淘汰。
                cancelledIds.put(id, Boolean.TRUE);
            }
        }
        if (holder != null) {
            markCancelled(holder);
            // 仍在池队列排队则摘除立刻释放队列位（R8-4）；
            // 摘除成功 run 永不执行，inflight 由这里清理；
            // 已被线程取出则 remove 返回 false，run 自行收尾。
            Runnable task = holder.task;
            if (task != null && pool.remove(task)) {
                inflight.remove(id, holder);
            }
        }
        call.resolve();
    }

    // cancelled 置位与 run 内复查闸同锁（holder 监视器）：闸
    // 内读到 cancelled=false 时，cancel 的置位必在闸后，
    // disconnect 随即中断发起中的连接（语义见类注释 R8-1）。
    private static void markCancelled(Inflight holder) {
        HttpURLConnection conn;
        synchronized (holder) {
            holder.cancelled = true;
            conn = holder.conn;
        }
        if (conn != null) conn.disconnect();
    }

    // 发请求前复查闸：已取消则断连并返回 true（零字节发出）。
    private static boolean cancelledGate(Inflight holder, HttpURLConnection conn) {
        synchronized (holder) {
            if (!holder.cancelled) return false;
        }
        conn.disconnect();
        return true;
    }

    @Override
    protected void handleOnDestroy() {
        List<Inflight> holders;
        synchronized (registryLock) {
            destroyed = true;
            holders = new ArrayList<>(inflight.values());
            inflight.clear();
            cancelledIds.clear();
        }
        for (Inflight holder : holders) {
            markCancelled(holder);
        }
        pool.shutdownNow();
        super.handleOnDestroy();
    }

    private void emit(JSObject ev) {
        notifyListeners("httpEvent", ev);
    }

    private void emitError(String id, String message) {
        JSObject err = new JSObject();
        err.put("id", id);
        err.put("kind", "error");
        err.put("message", message);
        emit(err);
    }

    // 只带异常类名与固定文案：message 可能含 host/URL，不透传。
    private static String safeMessage(Exception e) {
        if (e instanceof UnknownHostException) {
            return "网络错误（UnknownHostException）：域名解析失败";
        }
        if (e instanceof SocketTimeoutException) {
            return "网络错误（SocketTimeoutException）：连接或读取超时";
        }
        if (e instanceof ConnectException) {
            return "网络错误（ConnectException）：连接被拒绝或不可达";
        }
        if (e instanceof SSLException) {
            return "网络错误（SSLException）：TLS 握手或证书失败";
        }
        if (e instanceof SocketException) {
            return "网络错误（SocketException）：连接中断";
        }
        if (e instanceof IOException) {
            return "网络错误（IOException）";
        }
        return "网络错误（" + e.getClass().getSimpleName() + "）";
    }

    private void run(String id, String url, String method, JSObject headers,
                     String body, Inflight holder) {
        HttpURLConnection conn = null;
        try {
            if (holder.cancelled || destroyed) return;
            conn = (HttpURLConnection) new URL(url).openConnection();
            holder.conn = conn;
            if (holder.cancelled) return;
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setRequestMethod(method);
            Iterator<String> keys = headers.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                conn.setRequestProperty(k, headers.optString(k, ""));
            }
            byte[] bodyBytes = (body != null && !body.isEmpty())
                    ? body.getBytes(StandardCharsets.UTF_8) : null;
            if (bodyBytes != null) {
                conn.setDoOutput(true);
                conn.setFixedLengthStreamingMode(bodyBytes.length);
            }
            // R8-1：显式 connect 只建 TCP/TLS、不发请求字节；
            // 连接建立后复查 cancelled 再写 body/取响应码，
            // cancel 落在复查前 => 零请求字节发出（硬保证），
            // 落在复查后由 disconnect 中断（语义见类注释）。
            if (cancelledGate(holder, conn)) return;
            conn.connect();
            if (cancelledGate(holder, conn)) return;
            if (bodyBytes != null) {
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bodyBytes);
                }
            }
            if (cancelledGate(holder, conn)) return;
            int status = conn.getResponseCode();
            if (holder.cancelled) return;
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
                try (InputStream stream = in) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = stream.read(buf)) != -1) {
                        if (holder.cancelled) return;
                        if (n == 0) continue;
                        JSObject chunk = new JSObject();
                        chunk.put("id", id);
                        chunk.put("kind", "chunk");
                        chunk.put("data", Base64.encodeToString(buf, 0, n, Base64.NO_WRAP));
                        emit(chunk);
                    }
                }
            }
            if (!holder.cancelled) {
                JSObject done = new JSObject();
                done.put("id", id);
                done.put("kind", "done");
                emit(done);
            }
        } catch (Exception e) {
            // 主动取消/销毁引发的断连异常不报 error（JS 已 settle）。
            if (!holder.cancelled && !destroyed) {
                emitError(id, safeMessage(e));
            }
        } finally {
            inflight.remove(id, holder);
            holder.conn = null;
            if (conn != null) conn.disconnect();
        }
    }
}
