package top.caixuf.superagent;

import android.Manifest;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.AudioTrack;
import android.media.MediaRecorder;
import android.media.audiofx.AcousticEchoCanceler;
import android.media.audiofx.AutomaticGainControl;
import android.media.audiofx.NoiseSuppressor;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;


import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import com.k2fsa.sherpa.onnx.EndpointConfig;
import com.k2fsa.sherpa.onnx.EndpointRule;
import com.k2fsa.sherpa.onnx.FeatureConfig;
import com.k2fsa.sherpa.onnx.OfflineTts;
import com.k2fsa.sherpa.onnx.OfflineTtsConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsKokoroModelConfig;
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig;
import com.k2fsa.sherpa.onnx.OnlineModelConfig;
import com.k2fsa.sherpa.onnx.OnlineRecognizer;
import com.k2fsa.sherpa.onnx.OnlineRecognizerConfig;
import com.k2fsa.sherpa.onnx.OnlineStream;
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig;
import com.k2fsa.sherpa.onnx.SileroVadModelConfig;
import com.k2fsa.sherpa.onnx.Vad;
import com.k2fsa.sherpa.onnx.VadModelConfig;

import org.apache.commons.compress.archivers.tar.TarArchiveEntry;
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream;
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 原生语音桥（voice-spike 子任务 B，2026-12-22）：sherpa-onnx
 * v2.0.4 AAR（arm64-v8a，见 docs/voice-spike.md 体积/GPL 账）。
 * JS 契约以 src/modules/voice.js §④ 为准（插件名 Voice，
 * addListener('voiceEvent') 事件流 + 方法调用，与 HttpStream
 * 同风格）；本文件只实现原生面，不碰 JS/UI。
 *
 * 能力：录音（VOICE_COMMUNICATION + AEC/NS/AGC，硬件不支持时
 * 明说标志位不假装）-> Silero VAD 帧事件 + Zipformer 流式
 * ASR partial/final；Kokoro TTS 流式合成（generateWithCallback
 * 逐句回调）-> AudioTrack 播放 + level 电平事件，stopSpeaking
 * 可打断（barge-in 由 JS 状态机据 VAD 事件决策，原生只执行）。
 *
 * 模型口径：全部落 app 私有目录 filesDir/voice-models/<id>/，
 * 按需下载（Range 断点续传 + tar.bz2 解包，commons-compress）
 * 不进 APK；解包时跳过 espeak-ng-data（v2.0 起 sherpa-onnx
 * 不再使用 espeak-ng，中文走 lexicon-zh.txt，GPL 规避见
 * docs/voice-spike.md）。prepare 只加载已落盘模型，缺哪个
 * 明说哪个（ready 标志 + missing 清单），不静默降级。
 *
 * 线程口径：聆听/合成/下载各一条专用线程（单线程池），
 * sherpa 对象只在各自线程触碰（prepare 在下载池外同步建，
 * 与聆听/合成互斥靠 stateLock + listening/speaking 标志，
 * 运行中 prepare 明说拒绝）；handleOnDestroy 全停全释放。
 * 错误码对齐 JS VOICE_ERR（voice/*），事件 error 同码。
 *
 * 未真机验证（spike）：AEC 实际效果、Zipformer/Kokoro 真机
 * 延迟与音质、barge-in 回声表现均待真机，文档明说不冒充。
 */
@CapacitorPlugin(name = "Voice", permissions = {
        @Permission(alias = "microphone", strings = {Manifest.permission.RECORD_AUDIO}),
})
public class VoicePlugin extends Plugin {

    private static final int SAMPLE_RATE = 16000;
    private static final int FRAME_SAMPLES = 512; // Silero 窗口 512 @16k = 32ms
    private static final String MODELS_DIR = "voice-models";

    // 模型 id 与 JS VOICE_MODELS 对齐；requiredFiles 不含
    // espeak-ng-data（v2 不用，解包跳过、校验跳过，见类注释）。
    private static final String ID_VAD = "vad-silero";
    private static final String ID_ASR = "asr-zipformer-zh-int8";
    private static final String ID_TTS = "tts-kokoro-int8-multi-lang-v1_1";
    // 旧 Kokoro v1.0 目录（2026-12-23 升 v1.1-zh 真人音色）：
    // prepare 时清掉释放约 170MB，JS 清单已只认 v1_1，
    // 留着只占盘、不会再被加载。
    private static final String ID_TTS_LEGACY = "tts-kokoro-int8-multi-lang-v1_0";
    private static final Map<String, String[]> REQUIRED_FILES = new ConcurrentHashMap<>();
    static {
        REQUIRED_FILES.put(ID_VAD, new String[]{"silero_vad.onnx"});
        REQUIRED_FILES.put(ID_ASR, new String[]{
                "encoder.int8.onnx", "decoder.onnx", "joiner.int8.onnx", "tokens.txt"});
        REQUIRED_FILES.put(ID_TTS, new String[]{
                "model.int8.onnx", "voices.bin", "tokens.txt", "lexicon-zh.txt"});
    }

    private final ExecutorService listenExec = Executors.newSingleThreadExecutor(r -> daemon(r, "voice-listen"));
    private final ExecutorService speakExec = Executors.newSingleThreadExecutor(r -> daemon(r, "voice-speak"));
    private final ExecutorService downloadExec = Executors.newSingleThreadExecutor(r -> daemon(r, "voice-download"));
    // prepare 独立线程：与下载共用单线程时，下载中开语音会让
    // prepare 排队等整个下载完（ensurePrepared 悬挂无反馈）。
    private final ExecutorService prepareExec = Executors.newSingleThreadExecutor(r -> daemon(r, "voice-prepare"));
    // ASR/VAD 与 TTS 分锁：合成回调整句占锁会堵死聆听帧
    // （barge-in VAD 失效）；prepare/destroy 按 asr->tts 序双锁。
    private final Object asrLock = new Object();
    private final Object ttsLock = new Object();
    private volatile boolean destroyed = false;

    private OnlineRecognizer recognizer;
    private OfflineTts tts;
    private Vad vad;

    private final AtomicBoolean listening = new AtomicBoolean(false);
    private final AtomicBoolean speaking = new AtomicBoolean(false);
    private volatile AudioTrack currentTrack;
    // speak 世代号：新句顶旧句/stop 时递增，旧线程据此收尾，
    // 不误清新句的 speaking 标志。
    private volatile int speakGeneration = 0;
    private final Map<String, Download> downloads = new ConcurrentHashMap<>();
    // 出声设备变化监听（耳机插拔/蓝牙断开）：load 注册、
    // destroy 注销；变化发 voiceEvent {kind:"audio-route"}，
    // JS 门面朗读中先停播再明说，不赌新路由还是耳机。
    private AudioDeviceCallback routeCallback;
    private volatile String lastRoute = "";

    private static Thread daemon(Runnable r, String name) {
        Thread t = new Thread(r, name);
        t.setDaemon(true);
        return t;
    }

    private static final class Download {
        volatile boolean cancelled;
        volatile HttpURLConnection conn;
    }

    @Override
    public void load() {
        // AudioDeviceCallback/getDevices 均 API 23+；minSdk 22
        // 设备不注册（残差：只能朗读前对一次路由，UI 明说）。
        if (Build.VERSION.SDK_INT < 23) return;
        try {
            AudioManager am = (AudioManager) getContext()
                    .getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            lastRoute = connectedRoute(am);
            routeCallback = new AudioDeviceCallback() {
                @Override public void onAudioDevicesAdded(AudioDeviceInfo[] added) {
                    emitRouteIfChanged();
                }
                @Override public void onAudioDevicesRemoved(AudioDeviceInfo[] removed) {
                    emitRouteIfChanged();
                }
            };
            am.registerAudioDeviceCallback(routeCallback,
                    new Handler(Looper.getMainLooper()));
        } catch (Throwable ignored) {
            // 低版本/厂商 ROM 不支持回调：JS 只能朗读前对一次
            // 路由，残差由 UI 明说，不假装能监听。
            routeCallback = null;
        }
    }

    private void emitRouteIfChanged() {
        if (destroyed) return;
        try {
            AudioManager am = (AudioManager) getContext()
                    .getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            String route = connectedRoute(am);
            if (route.equals(lastRoute)) return;
            lastRoute = route;
            JSObject ev = new JSObject();
            ev.put("kind", "audio-route");
            ev.put("route", route);
            ev.put("connected", route);
            ev.put("headset", "headset".equals(route));
            ev.put("actualRouteKnown", false);
            emit(ev);
        } catch (Throwable ignored) { }
    }

    /**
     * 出声设备连接态（诚实口径）：只能测「连着耳机/没连
     * 耳机」，测不到媒体流当前实际走哪条（蓝牙连着但系统
     * 选扬声器等情形存在），故回 connected 语义，UI 文案
     * 必须说「走哪条以系统为准」，不冒充「朗读走耳机」。
     * HDMI/USB 音频/底座/BLE 音箱等外接设备在场时回
     * unknown（可能外放也可能走外接，不冒充扬声器）。
     * 听筒不算耳机：媒体流不会走听筒。
     */
    private static String connectedRoute(AudioManager am) {
        boolean headset = false;
        boolean external = false;
        for (AudioDeviceInfo d
                : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            int t = d.getType();
            if (t == AudioDeviceInfo.TYPE_WIRED_HEADSET
                    || t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                    || t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
                    || t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                    || t == AudioDeviceInfo.TYPE_USB_HEADSET
                    || t == AudioDeviceInfo.TYPE_BLE_HEADSET) {
                headset = true;
            } else if (t == AudioDeviceInfo.TYPE_HDMI
                    || t == AudioDeviceInfo.TYPE_HDMI_ARC
                    || t == AudioDeviceInfo.TYPE_HDMI_EARC
                    || t == AudioDeviceInfo.TYPE_USB_DEVICE
                    || t == AudioDeviceInfo.TYPE_DOCK
                    || t == AudioDeviceInfo.TYPE_BLE_SPEAKER
                    || t == AudioDeviceInfo.TYPE_REMOTE_SUBMIX
                    || t == AudioDeviceInfo.TYPE_LINE_ANALOG
                    || t == AudioDeviceInfo.TYPE_LINE_DIGITAL) {
                external = true;
            }
        }
        if (headset) return "headset";
        if (external) return "unknown";
        return "speaker";
    }

    // ------------------------------------------------------------ 路径
    private File modelsRoot() {
        return new File(getContext().getFilesDir(), MODELS_DIR);
    }

    private File modelDir(String id) {
        return new File(modelsRoot(), id);
    }

    private File partFile(String id) {
        return new File(modelsRoot(), id + ".part");
    }

    /** prepare 传入的目录只许落在 app 私有目录内，防路径穿越。 */
    private File resolvePrivateDir(String path, File fallback) throws IOException {
        if (path == null || path.isEmpty()) return fallback;
        File f = new File(path).getCanonicalFile();
        String root = getContext().getFilesDir().getCanonicalPath();
        if (!f.getPath().startsWith(root + File.separator)) {
            throw new IOException("模型路径不在 app 私有目录内，已拒绝");
        }
        return f;
    }

    private static boolean present(File f) {
        return f.isFile() && f.length() > 0;
    }

    private List<String> missingFiles(String id) {
        List<String> missing = new ArrayList<>();
        String[] required = REQUIRED_FILES.get(id);
        if (required == null) return missing;
        for (String name : required) {
            if (!present(new File(modelDir(id), name))) missing.add(name);
        }
        return missing;
    }

    // ------------------------------------------------------------ prepare
    /**
     * 加载已落盘模型。参数均可空（默认 filesDir/voice-models/
     * <id>/）：{asrDir, ttsDir, vadPath, vadSilenceMs}。
     * 返回 {asrReady, ttsReady, vadReady, missing:[{id,files}]}；
     * 一个都没就绪也 resolve 明说（JS 据此给人话降级），
     * 只有路径非法/原生创建抛错才 reject。
     */
    @PluginMethod
    public void prepare(PluginCall call) {
        if (listening.get() || speaking.get()) {
            call.reject("正在聆听/说话，先停下再重新加载模型", "voice/bad-transition");
            return;
        }
        final float vadSilenceSec = Math.max(0.1f,
                call.getInt("vadSilenceMs", 450) / 1000f);
        prepareExec.execute(() -> {
            try {
                cleanupLegacyTts();
                File asrDir = resolvePrivateDir(call.getString("asrDir", ""), modelDir(ID_ASR));
                File ttsDir = resolvePrivateDir(call.getString("ttsDir", ""), modelDir(ID_TTS));
                File vadFile = resolvePrivateDir(call.getString("vadPath", ""),
                        new File(modelDir(ID_VAD), "silero_vad.onnx"));
                JSObject result = new JSObject();
                JSArray missing = new JSArray();
                synchronized (asrLock) {
                  synchronized (ttsLock) {
                    releaseEnginesLocked();
                    boolean vadReady = present(vadFile);
                    if (vadReady) vad = createVad(vadFile);
                    else missing.put(missingEntry(ID_VAD, Arrays.asList("silero_vad.onnx")));
                    boolean asrReady = missingIn(asrDir, REQUIRED_FILES.get(ID_ASR)).isEmpty();
                    if (asrReady) recognizer = createRecognizer(asrDir, vadSilenceSec);
                    else missing.put(missingEntry(ID_ASR,
                            missingIn(asrDir, REQUIRED_FILES.get(ID_ASR))));
                    boolean ttsReady = missingIn(ttsDir, REQUIRED_FILES.get(ID_TTS)).isEmpty();
                    if (ttsReady) tts = createTts(ttsDir);
                    else missing.put(missingEntry(ID_TTS,
                            missingIn(ttsDir, REQUIRED_FILES.get(ID_TTS))));
                    result.put("vadReady", vadReady);
                    result.put("asrReady", asrReady);
                    result.put("ttsReady", ttsReady);
                    if (ttsReady) {
                        result.put("ttsSampleRate", tts.sampleRate());
                        result.put("ttsNumSpeakers", tts.numSpeakers());
                    }
                  }
                }
                result.put("missing", missing);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("语音模型加载失败：" + safeDetail(e), "voice/models-missing");
            }
        });
    }

    private static List<String> missingIn(File dir, String[] required) {
        List<String> missing = new ArrayList<>();
        for (String name : required) {
            if (!present(new File(dir, name))) missing.add(name);
        }
        return missing;
    }

    private static JSObject missingEntry(String id, List<String> files) {
        JSObject entry = new JSObject();
        entry.put("id", id);
        JSArray arr = new JSArray();
        for (String f : files) arr.put(f);
        entry.put("files", arr);
        return entry;
    }

    /** 清旧 Kokoro v1.0 模型目录/校验记录/半成品，只删已知 id。 */
    private void cleanupLegacyTts() {
        try {
            deleteRecursively(modelDir(ID_TTS_LEGACY));
            //noinspection ResultOfMethodCallIgnored
            new File(modelsRoot(), ID_TTS_LEGACY + ".sha256").delete();
            //noinspection ResultOfMethodCallIgnored
            partFile(ID_TTS_LEGACY).delete();
        } catch (Throwable ignored) {
            // 清不掉不拦 prepare：旧目录只是占盘，不影响 v1.1 加载。
        }
    }

    private static void deleteRecursively(File f) {
        if (f == null || !f.exists()) return;
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteRecursively(k);
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    private Vad createVad(File model) {
        SileroVadModelConfig silero = new SileroVadModelConfig();
        silero.setModel(model.getAbsolutePath());
        silero.setThreshold(0.5f);
        silero.setMinSilenceDuration(0.25f);
        silero.setMinSpeechDuration(0.1f);
        silero.setWindowSize(FRAME_SAMPLES);
        silero.setMaxSpeechDuration(30f);
        VadModelConfig config = new VadModelConfig();
        config.setSileroVadModelConfig(silero);
        config.setSampleRate(SAMPLE_RATE);
        config.setNumThreads(1);
        config.setProvider("cpu");
        return new Vad(null, config);
    }

    private OnlineRecognizer createRecognizer(File dir, float vadSilenceSec) {
        OnlineTransducerModelConfig transducer = new OnlineTransducerModelConfig();
        transducer.setEncoder(new File(dir, "encoder.int8.onnx").getAbsolutePath());
        transducer.setDecoder(new File(dir, "decoder.onnx").getAbsolutePath());
        transducer.setJoiner(new File(dir, "joiner.int8.onnx").getAbsolutePath());
        OnlineModelConfig model = new OnlineModelConfig();
        model.setTransducer(transducer);
        model.setTokens(new File(dir, "tokens.txt").getAbsolutePath());
        model.setNumThreads(2);
        model.setProvider("cpu");
        model.setModelType("zipformer2");
        FeatureConfig feat = new FeatureConfig();
        feat.setSampleRate(SAMPLE_RATE);
        feat.setFeatureDim(80);
        EndpointConfig endpoint = new EndpointConfig();
        // rule2：有声后尾随静音达 vadSilenceMs 判一句说完
        // （JS VAD_SILENCE_MS=450 同口径）；rule1/rule3 保持默认量级。
        endpoint.setRule1(new EndpointRule(false, 2.4f, 0f));
        endpoint.setRule2(new EndpointRule(true, vadSilenceSec, 0f));
        endpoint.setRule3(new EndpointRule(false, 0f, 20f));
        OnlineRecognizerConfig config = new OnlineRecognizerConfig();
        config.setFeatConfig(feat);
        config.setModelConfig(model);
        config.setEndpointConfig(endpoint);
        config.setEnableEndpoint(true);
        config.setDecodingMethod("greedy_search");
        return new OnlineRecognizer(null, config);
    }

    private OfflineTts createTts(File dir) {
        OfflineTtsKokoroModelConfig kokoro = new OfflineTtsKokoroModelConfig();
        kokoro.setModel(new File(dir, "model.int8.onnx").getAbsolutePath());
        kokoro.setVoices(new File(dir, "voices.bin").getAbsolutePath());
        kokoro.setTokens(new File(dir, "tokens.txt").getAbsolutePath());
        // v2.0 口径：dataDir 已废弃忽略、dictDir 未用，语言由
        // lexicon 文件决定（espeak-ng 不再参与，见文档 GPL 节）。
        // 中文为主 + 英文 lexicon 有则带上（中英混读），逗号分隔。
        List<String> lexicons = new ArrayList<>();
        for (String name : new String[]{"lexicon-zh.txt", "lexicon-us-en.txt", "lexicon-gb-en.txt"}) {
            File f = new File(dir, name);
            if (present(f)) lexicons.add(f.getAbsolutePath());
        }
        kokoro.setLexicon(String.join(",", lexicons));
        kokoro.setDataDir("");
        kokoro.setDictDir("");
        kokoro.setLang("");
        OfflineTtsModelConfig model = new OfflineTtsModelConfig();
        model.setKokoro(kokoro);
        model.setNumThreads(2);
        model.setProvider("cpu");
        OfflineTtsConfig config = new OfflineTtsConfig();
        config.setModel(model);
        // 中文数字/日期/电话读法 FST，有则启用（逗号分隔）。
        List<String> fsts = new ArrayList<>();
        for (String name : new String[]{"phone-zh.fst", "date-zh.fst", "number-zh.fst"}) {
            File f = new File(dir, name);
            if (present(f)) fsts.add(f.getAbsolutePath());
        }
        config.setRuleFsts(String.join(",", fsts));
        config.setMaxNumSentences(1);
        return new OfflineTts(null, config);
    }

    private void releaseEnginesLocked() {
        if (recognizer != null) { recognizer.release(); recognizer = null; }
        if (tts != null) { tts.release(); tts = null; }
        if (vad != null) { vad.release(); vad = null; }
    }

    // ------------------------------------------------------------ 聆听
    @PluginMethod
    public void startListening(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "microphonePermissionCallback");
            return;
        }
        doStartListening(call);
    }

    @PermissionCallback
    private void microphonePermissionCallback(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            doStartListening(call);
        } else {
            call.reject("麦克风权限被拒绝，语音输入用不了（打字不受影响）",
                    "voice/mic-denied");
        }
    }

    private void doStartListening(PluginCall call) {
        synchronized (asrLock) {
            if (recognizer == null) {
                call.reject("识别模型还没下载/加载，先下载模型再开麦",
                        "voice/models-missing");
                return;
            }
        }
        if (!listening.compareAndSet(false, true)) {
            JSObject r = new JSObject();
            r.put("alreadyListening", true);
            call.resolve(r);
            return;
        }
        listenExec.execute(() -> runListenLoop(call));
    }

    private void runListenLoop(PluginCall startCall) {
        AudioRecord recorder = null;
        AcousticEchoCanceler aec = null;
        NoiseSuppressor ns = null;
        AutomaticGainControl agc = null;
        OnlineStream stream = null;
        boolean startResolved = false;
        try {
            int minBuf = AudioRecord.getMinBufferSize(SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
            if (minBuf <= 0) throw new IOException("AudioRecord 最小缓冲不可用");
            // VOICE_COMMUNICATION：走通话音频路径，系统 AEC/NS
            // 才有机会生效（barge-in 时 TTS 回声靠它压，效果
            // 依机型，真机未验明说）。
            recorder = new AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                    SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT, Math.max(minBuf, FRAME_SAMPLES * 4));
            if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
                throw new IOException("AudioRecord 初始化失败");
            }
            int sessionId = recorder.getAudioSessionId();
            if (AcousticEchoCanceler.isAvailable()) {
                aec = AcousticEchoCanceler.create(sessionId);
                if (aec != null) aec.setEnabled(true);
            }
            if (NoiseSuppressor.isAvailable()) {
                ns = NoiseSuppressor.create(sessionId);
                if (ns != null) ns.setEnabled(true);
            }
            if (AutomaticGainControl.isAvailable()) {
                agc = AutomaticGainControl.create(sessionId);
                if (agc != null) agc.setEnabled(true);
            }
            AudioManager am = (AudioManager) getContext()
                    .getSystemService(Context.AUDIO_SERVICE);
            if (am != null) am.setMode(AudioManager.MODE_IN_COMMUNICATION);
            recorder.startRecording();
            synchronized (asrLock) {
                if (vad != null) vad.reset();
                stream = recognizer.createStream("");
            }
            JSObject started = new JSObject();
            started.put("sampleRate", SAMPLE_RATE);
            started.put("aec", aec != null && aec.getEnabled());
            started.put("noiseSuppressor", ns != null && ns.getEnabled());
            started.put("agc", agc != null && agc.getEnabled());
            started.put("vadReady", vad != null);
            startCall.resolve(started);
            startResolved = true;

            short[] pcm = new short[FRAME_SAMPLES];
            float[] frame = new float[FRAME_SAMPLES];
            String lastPartial = "";
            boolean lastSpeech = false;
            long lastVadEventMs = 0;
            while (listening.get() && !destroyed) {
                int n = recorder.read(pcm, 0, FRAME_SAMPLES);
                if (n <= 0) {
                    if (n < 0) throw new IOException("AudioRecord read 错误码 " + n);
                    continue;
                }
                double sumSq = 0;
                for (int i = 0; i < n; i++) {
                    frame[i] = pcm[i] / 32768f;
                    sumSq += (double) frame[i] * frame[i];
                }
                float rms = (float) Math.sqrt(sumSq / n);
                float[] samples = n == FRAME_SAMPLES ? frame : Arrays.copyOf(frame, n);
                boolean speech = false;
                synchronized (asrLock) {
                    if (vad != null) {
                        vad.acceptWaveform(samples);
                        speech = vad.isSpeechDetected();
                        while (!vad.empty()) vad.pop();
                    }
                    stream.acceptWaveform(samples, SAMPLE_RATE);
                    while (recognizer.isReady(stream)) recognizer.decode(stream);
                }
                long now = System.currentTimeMillis();
                if (speech != lastSpeech || now - lastVadEventMs >= 100) {
                    JSObject ev = new JSObject();
                    ev.put("kind", "vad");
                    ev.put("speech", speech);
                    ev.put("rms", rms);
                    emit(ev);
                    lastSpeech = speech;
                    lastVadEventMs = now;
                }
                String text;
                boolean endpoint;
                synchronized (asrLock) {
                    text = recognizer.getResult(stream).getText();
                    endpoint = recognizer.isEndpoint(stream);
                }
                if (text == null) text = "";
                if (!text.isEmpty() && !text.equals(lastPartial) && !endpoint) {
                    JSObject ev = new JSObject();
                    ev.put("kind", "partial");
                    ev.put("text", text);
                    emit(ev);
                    lastPartial = text;
                }
                if (endpoint) {
                    if (!text.trim().isEmpty()) {
                        JSObject ev = new JSObject();
                        ev.put("kind", "final");
                        ev.put("text", text.trim());
                        emit(ev);
                    }
                    synchronized (asrLock) { recognizer.reset(stream); }
                    lastPartial = "";
                }
            }
            // stopListening 收尾：flush 尾音，残句作 final 发出。
            synchronized (asrLock) {
                stream.inputFinished();
                while (recognizer.isReady(stream)) recognizer.decode(stream);
                String tail = recognizer.getResult(stream).getText();
                if (tail != null && !tail.trim().isEmpty()
                        && !tail.trim().equals(lastPartial.trim())) {
                    JSObject ev = new JSObject();
                    ev.put("kind", "final");
                    ev.put("text", tail.trim());
                    emit(ev);
                }
            }
        } catch (Exception e) {
            if (!startResolved) {
                startCall.reject("开麦失败：" + safeDetail(e), "voice/asr-failed");
            } else if (!destroyed) {
                emitError("voice/asr-failed", "聆听中断：" + safeDetail(e));
            }
        } finally {
            listening.set(false);
            if (stream != null) stream.release();
            if (recorder != null) {
                try { recorder.stop(); } catch (Exception ignored) { }
                recorder.release();
            }
            if (aec != null) aec.release();
            if (ns != null) ns.release();
            if (agc != null) agc.release();
            if (!speaking.get()) restoreAudioMode();
        }
    }

    @PluginMethod
    public void stopListening(PluginCall call) {
        listening.set(false);
        call.resolve();
    }

    // ------------------------------------------------------------ 合成播放
    /**
     * speak({text, sid, speed, pitch})：逐句合成逐句播放，
     * 全部播完 resolve 并发 tts-end；stopSpeaking 打断时
     * resolve {interrupted:true} 且不发 tts-end（JS 状态机
     * 靠打断路径切态，不冒充播完）。
     * pitch 实现：AudioTrack playbackRate 按 pitch 缩放采样率
     * （变调同时变速），合成 speed 预除 pitch 补偿时长——
     * spike 近似，真机听感未验；pitch=1 时零影响。
     * 播放通道：USAGE_MEDIA 走扬声器/媒体音量。此前用
     * USAGE_VOICE_COMMUNICATION + MODE_IN_COMMUNICATION，
     * 无耳机时很多机型路由到听筒且音量按通话走，手机拿远
     * 基本听不见（TTS「没出声」嫌疑，2026-12-23 改）。
     * 合成零帧/播放器没起来一律 reject 明说，不假装读过。
     */
    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text", "");
        if (text == null || text.trim().isEmpty()) {
            call.reject("没有要朗读的文字", "voice/tts-failed");
            return;
        }
        int sid = call.getInt("sid", 0);
        synchronized (ttsLock) {
            if (tts == null) {
                call.reject("合成模型还没下载/加载，现在只能看文字回复",
                        "voice/models-missing");
                return;
            }
            int speakers = tts.numSpeakers();
            if (sid < 0 || (speakers > 0 && sid >= speakers)) {
                call.reject("音色编号不对（sid=" + sid + "），没能朗读",
                        "voice/tts-failed");
                return;
            }
        }
        float speed = clamp(call.getFloat("speed", 1.0f), 0.5f, 2.0f);
        float pitch = clamp(call.getFloat("pitch", 1.0f), 0.8f, 1.25f);
        // 新一句顶掉旧一句：世代递增 + 停旧播，旧 speak 以
        // interrupted 收尾。
        int generation = ++speakGeneration;
        speaking.set(true);
        stopCurrentTrack();
        speakExec.execute(() -> runSpeak(call, text.trim(), sid, speed, pitch, generation));
    }

    private void runSpeak(PluginCall call, String text, int sid, float speed, float pitch,
                          int generation) {
        AudioTrack track = null;
        boolean interrupted = false;
        try {
            int sampleRate;
            synchronized (ttsLock) { sampleRate = tts.sampleRate(); }
            int minBuf = AudioTrack.getMinBufferSize(sampleRate,
                    AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_FLOAT);
            AudioTrack.Builder builder = new AudioTrack.Builder()
                    .setAudioAttributes(new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build())
                    .setAudioFormat(new AudioFormat.Builder()
                            .setSampleRate(sampleRate)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                            .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
                            .build())
                    .setBufferSizeInBytes(Math.max(minBuf, sampleRate * 4))
                    .setTransferMode(AudioTrack.MODE_STREAM);
            track = builder.build();
            currentTrack = track;
            if (pitch != 1.0f) {
                track.setPlaybackRate(Math.round(sampleRate * pitch));
            }
            // 聆听刚结束时系统可能还停在通话模式（听筒路由），
            // 朗读前恢复正常模式，配合 USAGE_MEDIA 走扬声器。
            if (!listening.get()) restoreAudioMode();
            if (track.getState() != AudioTrack.STATE_INITIALIZED) {
                throw new IOException("播放器没初始化成功");
            }
            track.play();
            if (track.getPlayState() != AudioTrack.PLAYSTATE_PLAYING) {
                throw new IOException("播放器没能开始播放");
            }
            final AudioTrack playing = track;
            final AtomicBoolean stopFlag = new AtomicBoolean(false);
            final java.util.concurrent.atomic.AtomicLong framesWritten =
                    new java.util.concurrent.atomic.AtomicLong(0);
            // stopSpeaking 通过 currentTrack.pause/flush + speaking
            // 标志通知；回调每句检查，返回 0 停合成。
            synchronized (ttsLock) {
                tts.generateWithCallback(text, sid, speed / pitch, samples -> {
                    if (!speaking.get() || generation != speakGeneration || destroyed) {
                        stopFlag.set(true);
                        return 0;
                    }
                    double sumSq = 0;
                    for (float s : samples) sumSq += (double) s * s;
                    JSObject ev = new JSObject();
                    ev.put("kind", "level");
                    ev.put("rms", samples.length == 0 ? 0
                            : Math.sqrt(sumSq / samples.length));
                    emit(ev);
                    int written = 0;
                    while (written < samples.length && speaking.get()
                            && generation == speakGeneration && !destroyed) {
                        int w = playing.write(samples, written,
                                samples.length - written, AudioTrack.WRITE_BLOCKING);
                        if (w < 0) { stopFlag.set(true); return 0; }
                        written += w;
                    }
                    framesWritten.addAndGet(written);
                    return (speaking.get() && generation == speakGeneration) ? 1 : 0;
                });
            }
            interrupted = stopFlag.get() || !speaking.get()
                    || generation != speakGeneration;
            if (!interrupted && framesWritten.get() == 0) {
                // 合成器没产出任何音频还 resolve 成功 = 假装读过。
                throw new IOException("合成没产出声音");
            }
            if (!interrupted) {
                // 等缓冲真播完再报 tts-end：write 阻塞返回只
                // 代表入队，缓冲（约 1 秒）里最后一截没播完就
                // cleanupTrack.stop() 会吞尾字。播放头帧数对账
                // 已写入帧数；pitch 缩放的是播放速率，帧数口径
                // 不变。超时按音频时长 + 5 秒兜底防死等。
                long totalFrames = framesWritten.get();
                long audioMs = sampleRate > 0 ? totalFrames * 1000L / sampleRate : 0;
                long deadline = System.currentTimeMillis() + audioMs + 5000;
                while (speaking.get() && !destroyed
                        && generation == speakGeneration
                        && System.currentTimeMillis() < deadline
                        && track.getPlayState() == AudioTrack.PLAYSTATE_PLAYING
                        && (track.getPlaybackHeadPosition() & 0xFFFFFFFFL) < totalFrames) {
                    Thread.sleep(30);
                }
                interrupted = !speaking.get() || generation != speakGeneration;
            }
        } catch (Exception e) {
            if (generation == speakGeneration) speaking.set(false);
            call.reject("朗读失败：" + safeDetail(e), "voice/tts-failed");
            cleanupTrack(track);
            return;
        }
        boolean wasSpeaking = generation == speakGeneration && speaking.get();
        if (generation == speakGeneration) speaking.set(false);
        cleanupTrack(track);
        if (!listening.get()) restoreAudioMode();
        JSObject r = new JSObject();
        r.put("interrupted", interrupted || !wasSpeaking);
        call.resolve(r);
        if (!interrupted && wasSpeaking) {
            JSObject ev = new JSObject();
            ev.put("kind", "tts-end");
            emit(ev);
        }
    }

    /**
     * audioRoute()：出声设备连接态，供 UI 在朗读前明示。
     * 诚实口径见 connectedRoute：测不到实际路由，回
     * {route, connected, headset, actualRouteKnown:false}，
     * UI 说「连着耳机，走哪条以系统为准」，不编造。
     * 设备变化另有 audio-route 事件（load 注册回调）。
     */
    @PluginMethod
    public void audioRoute(PluginCall call) {
        JSObject r = new JSObject();
        String route = "unknown";
        try {
            AudioManager am = (AudioManager) getContext()
                    .getSystemService(Context.AUDIO_SERVICE);
            if (am != null) route = connectedRoute(am);
        } catch (Throwable e) { // 低版本无 getDevices 等，一律 unknown
            route = "unknown";
        }
        r.put("route", route);
        r.put("connected", route);
        r.put("headset", "headset".equals(route));
        r.put("actualRouteKnown", false);
        call.resolve(r);
    }

    @PluginMethod
    public void stopSpeaking(PluginCall call) {
        speakGeneration++;
        speaking.set(false);
        stopCurrentTrack();
        call.resolve();
    }

    private void stopCurrentTrack() {
        AudioTrack track = currentTrack;
        if (track != null) {
            try { track.pause(); track.flush(); } catch (Exception ignored) { }
        }
    }

    private void cleanupTrack(AudioTrack track) {
        if (track == null) return;
        if (currentTrack == track) currentTrack = null;
        try { track.stop(); } catch (Exception ignored) { }
        track.release();
    }

    private void restoreAudioMode() {
        AudioManager am = (AudioManager) getContext()
                .getSystemService(Context.AUDIO_SERVICE);
        if (am != null && am.getMode() == AudioManager.MODE_IN_COMMUNICATION) {
            am.setMode(AudioManager.MODE_NORMAL);
        }
    }

    // ------------------------------------------------------------ 模型下载
    @PluginMethod
    public void modelStatus(PluginCall call) {
        JSObject result = new JSObject();
        for (String id : REQUIRED_FILES.keySet()) {
            JSObject entry = new JSObject();
            List<String> missing = missingFiles(id);
            File part = partFile(id);
            if (missing.isEmpty()) {
                entry.put("state", "ready");
                long sum = 0;
                for (String name : REQUIRED_FILES.get(id)) {
                    sum += new File(modelDir(id), name).length();
                }
                entry.put("downloadedBytes", sum);
                entry.put("totalBytes", sum);
            } else if (part.isFile() && part.length() > 0) {
                entry.put("state", "paused");
                entry.put("downloadedBytes", part.length());
                entry.put("totalBytes", 0);
            } else {
                entry.put("state", "missing");
                entry.put("downloadedBytes", 0);
                entry.put("totalBytes", 0);
            }
            result.put(id, entry);
        }
        call.resolve(result);
    }

    /** .part 校验不过（sha256 与钉版不符）：坏文件已删，可从头重下。 */
    private static final class VerifyFailed extends IOException {
        VerifyFailed(String message) { super(message); }
    }

    /**
     * downloadModel({id,url,archive,resume,sha256,expectedBytes})：
     * Range 续传到 <id>.part，完成后解包到 voice-models/<id>/
     * （tar.bz2 剥顶层目录、跳 espeak-ng-data、zip-slip 防护；
     * 单文件 .onnx 直接落位），算 sha256 存 sidecar 供
     * verifyModel。进度事件 download-progress 节流 250ms。
     * 失败保留 .part 供续传——但 .part 已下满时续传必吃
     * HTTP 416（Range 越界），那时走本地校验定夺（见
     * doDownload），不许 100% 卡死无限重试（2026-12-24
     * 真机 Kokoro 实锤）。
     */
    @PluginMethod
    public void downloadModel(PluginCall call) {
        String id = call.getString("id", "");
        String url = call.getString("url", "");
        String archive = call.getString("archive", "");
        String sha256 = call.getString("sha256", "");
        // Capacitor getLong 只认 Long、getDouble 只认
        // Double/Float/Integer：147MB 这类值 JSON 里是
        // Integer，单用 getLong 会静默落默认 0，双读兜底。
        Long expectedLong = call.getLong("expectedBytes", null);
        Double expectedDouble = call.getDouble("expectedBytes", null);
        long expectedBytes = expectedLong != null ? expectedLong
                : expectedDouble != null ? expectedDouble.longValue() : 0L;
        if (!REQUIRED_FILES.containsKey(id) || url == null
                || !url.startsWith("https://")) {
            call.reject("模型下载参数不对（id/url）", "voice/download-failed");
            return;
        }
        Download download = new Download();
        if (downloads.putIfAbsent(id, download) != null) {
            call.reject("这个模型正在下载", "voice/download-failed");
            return;
        }
        downloadExec.execute(() -> {
            try {
                long bytes = doDownload(id, url, archive, sha256,
                        expectedBytes, download);
                JSObject r = new JSObject();
                r.put("id", id);
                r.put("bytes", bytes);
                call.resolve(r);
            } catch (Exception e) {
                if (download.cancelled) {
                    call.reject("下载已取消，已下载的部分保留着可续传",
                            "voice/download-failed");
                } else if (e instanceof VerifyFailed) {
                    // 坏文件已删、没得续传，别叠「保留着可续传」
                    // 的假话；JS 会换下一源从头下。
                    call.reject("模型下载失败：" + safeDetail(e)
                            + "，重新下载会从头下",
                            "voice/download-failed");
                } else {
                    call.reject("模型下载失败：" + safeDetail(e)
                            + "（已下载的部分保留着可续传）",
                            "voice/download-failed");
                }
            } finally {
                downloads.remove(id, download);
            }
        });
    }

    private long doDownload(String id, String url, String archive,
                            String expectedSha256, long expectedBytes,
                            Download download) throws Exception {
        File root = modelsRoot();
        if (!root.isDirectory() && !root.mkdirs()) {
            throw new IOException("模型目录创建失败");
        }
        File part = partFile(id);
        // 最多两轮：第二轮只在「.part 已满但校验不过、坏文件
        // 已删」后从头重下。旧版 .part 下满后重试恒带
        // Range: bytes=<全长>-，服务器必回 416、代码抛错保留
        // .part，用户点多少次「再试一次」都 100% 卡死
        // （2026-12-24 真机 Kokoro 实锤；LocalLlmPlugin 早有
        // 416 走校验的修法，语音这边漏了）。
        for (int attempt = 0; attempt < 2; attempt++) {
            long existing = part.isFile() ? part.length() : 0;
            // 已下满钉版字节数：不发请求，直接本地校验定夺。
            if (expectedBytes > 0 && existing == expectedBytes) {
                try {
                    return finishPart(id, archive, part, expectedSha256);
                } catch (VerifyFailed e) {
                    if (attempt == 1) throw e;
                    continue; // 坏文件已删，下一轮从头下
                }
            }
            HttpURLConnection conn = openFollowingRedirects(url, existing, download);
            download.conn = conn;
            int status = conn.getResponseCode();
            long total;
            boolean append;
            if (status == HttpURLConnection.HTTP_PARTIAL) {
                append = existing > 0;
                total = existing + Math.max(0, conn.getContentLengthLong());
            } else if (status == HttpURLConnection.HTTP_OK) {
                append = false; // 服务器不认 Range：从头下，明说不假续传
                existing = 0;
                total = conn.getContentLengthLong();
            } else if (status == 416 && existing > 0) {
                // Range 越界：.part 已是完整文件（或超长坏文件），
                // 本地校验定夺——sha 对上直接解包，不对删掉重下。
                conn.disconnect();
                download.conn = null;
                try {
                    return finishPart(id, archive, part, expectedSha256);
                } catch (VerifyFailed e) {
                    if (attempt == 1) throw e;
                    continue;
                }
            } else {
                conn.disconnect();
                download.conn = null;
                throw new IOException("HTTP " + status);
            }
            long downloaded = existing;
            long lastEventMs = 0;
            try (InputStream in = new BufferedInputStream(conn.getInputStream());
                 OutputStream out = new BufferedOutputStream(
                         new FileOutputStream(part, append))) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) != -1) {
                    if (download.cancelled || destroyed) {
                        throw new IOException("cancelled");
                    }
                    out.write(buf, 0, n);
                    downloaded += n;
                    long now = System.currentTimeMillis();
                    if (now - lastEventMs >= 250) {
                        emitProgress(id, downloaded, total);
                        lastEventMs = now;
                    }
                }
            } finally {
                conn.disconnect();
                download.conn = null;
            }
            if (total > 0 && downloaded < total) {
                // 流提前断：.part 保留续传，明说没下完，不拿
                // 截断包去解包报看不懂的错。
                throw new IOException("下载中断（" + downloaded + "/"
                        + total + " 字节）");
            }
            emitProgress(id, downloaded, total > 0 ? total : downloaded);
            try {
                return finishPart(id, archive, part, expectedSha256);
            } catch (VerifyFailed e) {
                if (attempt == 1) throw e;
                // 刚下完就校验不过（镜像给错文件）：坏文件已删，
                // 本轮内从头再下一次，仍不过明说抛给 JS 换源。
            }
        }
        throw new IOException("模型下载校验没过，已重试仍失败");
    }

    /**
     * .part 收尾：sha256 与钉版对账（JS 传了才对，没传只算
     * sidecar 不冒充校验）-> 写 sidecar -> 解包 -> 删 .part。
     * 校验不过删坏文件抛 VerifyFailed（留着续传只会接着错、
     * 且下满后恒 416 卡死）；解包失败保留 .part 供重试。
     */
    private long finishPart(String id, String archive, File part,
                            String expectedSha256) throws Exception {
        if (!part.isFile() || part.length() == 0) {
            throw new IOException("下载没有拿到数据");
        }
        long bytes = part.length();
        emitProgress(id, bytes, bytes);
        String sha = sha256Hex(part);
        if (expectedSha256 != null && !expectedSha256.isEmpty()
                && !expectedSha256.equalsIgnoreCase(sha)) {
            //noinspection ResultOfMethodCallIgnored
            part.delete();
            throw new VerifyFailed("下载文件校验没过（sha256 对不上钉版），"
                    + "坏文件已删掉");
        }
        try (OutputStream out = new FileOutputStream(
                new File(modelsRoot(), id + ".sha256"))) {
            out.write(sha.getBytes("UTF-8"));
        }
        unpack(id, archive, part);
        // 解包成功才删 .part；失败保留供重试。
        //noinspection ResultOfMethodCallIgnored
        part.delete();
        return bytes;
    }

    private HttpURLConnection openFollowingRedirects(String url, long rangeFrom,
                                                     Download download)
            throws IOException {
        String current = url;
        for (int hop = 0; hop < 6; hop++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(20000);
            conn.setReadTimeout(60000);
            if (rangeFrom > 0) conn.setRequestProperty("Range", "bytes=" + rangeFrom + "-");
            int status = conn.getResponseCode();
            if (status == 301 || status == 302 || status == 303
                    || status == 307 || status == 308) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || !location.startsWith("https://")) {
                    throw new IOException("下载重定向不安全，已拒绝");
                }
                current = location;
                continue;
            }
            return conn;
        }
        throw new IOException("下载重定向过多");
    }

    private void unpack(String id, String archive, File part) throws IOException {
        File dir = modelDir(id);
        if (!dir.isDirectory() && !dir.mkdirs()) {
            throw new IOException("模型目录创建失败");
        }
        if (archive != null && archive.endsWith(".tar.bz2")) {
            String dirCanonical = dir.getCanonicalPath();
            try (TarArchiveInputStream tar = new TarArchiveInputStream(
                    new BZip2CompressorInputStream(
                            new BufferedInputStream(new FileInputStream(part))))) {
                TarArchiveEntry entry;
                while ((entry = tar.getNextTarEntry()) != null) {
                    String name = entry.getName();
                    // 剥顶层目录（sherpa 包内为 <model-dir>/...）
                    int slash = name.indexOf('/');
                    String rel = slash >= 0 ? name.substring(slash + 1) : name;
                    if (rel.isEmpty() || entry.isDirectory()) continue;
                    // GPL 规避 + 省盘：espeak-ng-data 不落盘
                    // （v2 运行时不用，见 docs/voice-spike.md）。
                    if (rel.startsWith("espeak-ng-data/") || rel.equals("espeak-ng-data")) {
                        continue;
                    }
                    // v1.1 包内 dict/ 是 jieba 分词字典，sherpa
                    // v2 dictDir 未用（本机同模型不带 dict 合成
                    // 实测通过），不落盘省空间、少一份数据许可面。
                    if (rel.startsWith("dict/") || rel.equals("dict")) {
                        continue;
                    }
                    File outFile = new File(dir, rel).getCanonicalFile();
                    if (!outFile.getPath().startsWith(dirCanonical + File.separator)) {
                        throw new IOException("模型包内路径越界，已拒绝：" + rel);
                    }
                    File parent = outFile.getParentFile();
                    if (parent != null && !parent.isDirectory() && !parent.mkdirs()) {
                        throw new IOException("解包目录创建失败");
                    }
                    try (OutputStream out = new BufferedOutputStream(
                            new FileOutputStream(outFile))) {
                        byte[] buf = new byte[64 * 1024];
                        int n;
                        while ((n = tar.read(buf)) != -1) out.write(buf, 0, n);
                    }
                }
            }
        } else {
            // 单文件模型（如 silero_vad.onnx）：按 required 首项落位
            String target = REQUIRED_FILES.get(id)[0];
            File outFile = new File(dir, target);
            try (InputStream in = new BufferedInputStream(new FileInputStream(part));
                 OutputStream out = new BufferedOutputStream(
                         new FileOutputStream(outFile))) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            }
        }
        List<String> missing = missingFiles(id);
        if (!missing.isEmpty()) {
            throw new IOException("解包后缺文件：" + String.join(", ", missing));
        }
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        String id = call.getString("id", "");
        Download download = downloads.get(id);
        if (download != null) {
            download.cancelled = true;
            HttpURLConnection conn = download.conn;
            if (conn != null) conn.disconnect();
        }
        call.resolve();
    }

    /**
     * verifyModel({id,files,sha256}) -> {ok, detail}。
     * files 中 espeak-ng-data 跳过（v2 不用、不落盘）；
     * sha256 非空时与下载时 sidecar 对账，无 sidecar 明说
     * 无法校验而不是假过。
     */
    @PluginMethod
    public void verifyModel(PluginCall call) {
        String id = call.getString("id", "");
        JSArray files = call.getArray("files", new JSArray());
        String sha256 = call.getString("sha256", null);
        JSObject r = new JSObject();
        if (!REQUIRED_FILES.containsKey(id)) {
            r.put("ok", false);
            r.put("detail", "不认识的模型 id");
            call.resolve(r);
            return;
        }
        List<String> missing = new ArrayList<>();
        for (int i = 0; i < files.length(); i++) {
            String name = files.optString(i, "");
            if (name.isEmpty() || name.equals("espeak-ng-data")
                    || name.startsWith("espeak-ng-data/")
                    || name.equals("dict") || name.startsWith("dict/")) continue;
            if (!present(new File(modelDir(id), name))) missing.add(name);
        }
        if (!missing.isEmpty()) {
            r.put("ok", false);
            r.put("detail", "缺文件：" + String.join(", ", missing));
            call.resolve(r);
            return;
        }
        if (sha256 != null && !sha256.isEmpty()) {
            File sidecar = new File(modelsRoot(), id + ".sha256");
            String actual = "";
            if (sidecar.isFile()) {
                try {
                    actual = new String(readAll(sidecar), "UTF-8").trim();
                } catch (IOException ignored) { }
            }
            if (actual.isEmpty()) {
                r.put("ok", false);
                r.put("detail", "没有下载校验记录，无法核对 sha256");
                call.resolve(r);
                return;
            }
            if (!actual.equalsIgnoreCase(sha256)) {
                r.put("ok", false);
                r.put("detail", "sha256 对不上，模型包可能损坏或版本不对");
                call.resolve(r);
                return;
            }
        }
        r.put("ok", true);
        r.put("detail", "文件齐全" + (sha256 == null || sha256.isEmpty()
                ? "（sha256 未钉版，只查齐全性）" : "，sha256 对账通过"));
        call.resolve(r);
    }

    // ------------------------------------------------------------ 工具
    private void emit(JSObject ev) {
        notifyListeners("voiceEvent", ev);
    }

    private void emitError(String code, String message) {
        JSObject ev = new JSObject();
        ev.put("kind", "error");
        ev.put("code", code);
        ev.put("message", message);
        emit(ev);
    }

    private void emitProgress(String id, long downloaded, long total) {
        JSObject ev = new JSObject();
        ev.put("kind", "download-progress");
        ev.put("id", id);
        ev.put("downloadedBytes", downloaded);
        ev.put("totalBytes", total);
        emit(ev);
    }

    private static float clamp(float v, float lo, float hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    private static String safeDetail(Exception e) {
        String msg = e.getMessage();
        return e.getClass().getSimpleName()
                + (msg == null || msg.isEmpty() ? "" : "：" + msg);
    }

    private static byte[] readAll(File f) throws IOException {
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[(int) Math.min(f.length(), 4096)];
            int n = in.read(buf);
            return n <= 0 ? new byte[0] : Arrays.copyOf(buf, n);
        }
    }

    private static String sha256Hex(File f) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new BufferedInputStream(new FileInputStream(f))) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) != -1) digest.update(buf, 0, n);
        }
        StringBuilder sb = new StringBuilder();
        for (byte b : digest.digest()) sb.append(String.format("%02x", b));
        return sb.toString();
    }

    @Override
    protected void handleOnDestroy() {
        destroyed = true;
        if (routeCallback != null) {
            try {
                AudioManager am = (AudioManager) getContext()
                        .getSystemService(Context.AUDIO_SERVICE);
                if (am != null) am.unregisterAudioDeviceCallback(routeCallback);
            } catch (Throwable ignored) { }
            routeCallback = null;
        }
        listening.set(false);
        speaking.set(false);
        stopCurrentTrack();
        for (Download d : downloads.values()) {
            d.cancelled = true;
            HttpURLConnection conn = d.conn;
            if (conn != null) conn.disconnect();
        }
        listenExec.shutdownNow();
        speakExec.shutdownNow();
        downloadExec.shutdownNow();
        prepareExec.shutdownNow();
        synchronized (asrLock) {
            synchronized (ttsLock) { releaseEnginesLocked(); }
        }
        super.handleOnDestroy();
    }
}
