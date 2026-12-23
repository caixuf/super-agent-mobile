# 语音 spike（原生层 + 体积实测，2026-12-22）

> 子任务 B 交付：sherpa-onnx AAR 核实、VoicePlugin.java 原生桥、
> APK 体积增量实测。JS 状态机/下载编排/音色映射见
> `src/modules/voice.js`（子任务 A），按住说话 UI 见
> `src/app/voice-ui.js`（子任务 C），集成收口见下节。
> **未真机验证**：AEC 效果、ASR/TTS 真机延迟音质、barge-in
> 回声、模型真下载全链均未在真机跑过，构建成功不冒充可用。

## 结论先行

| 项 | 实测/结论 |
|---|---|
| sherpa-onnx 版本 | v2.0.4（2026-12-09 发布，GitHub releases 正式版；`nightly` 不用） |
| AAR 体积 | 58,117,176 B（55.4 MiB），sha256 `1a0408dd…0905efc`，含 4 个 ABI |
| arm64-v8a .so 合计 | 37,232,920 B 未压缩 / 13,902,720 B 压缩后（AAR 内 deflate 口径） |
| espeak-ng（GPL-3.0） | **v2.0.4 AAR 不含**：无独立 .so、无 espeak 符号、运行时明说已移除（证据见下） |
| APK 增量（arm64 only） | **+15,673,478 B（约 14.9 MiB）**，15,509,796 -> 31,183,274 B（同资产基线对比，见「体积实测」） |
| 模型进 APK？ | 不进。ASR/TTS/VAD 模型按需下载到 app 私有目录，APK 只涨运行时 .so + dex |

## 集成状态（2026-12-22 收口）

三件（JS 核心 / UI / 原生桥）已接线成一条链，真桥在场走
真实现；模型未下载打开即下载引导（约 169 MB，建议 Wi-Fi）；
原生无桥（旧包）入口打开明说更新 App，网页无桥不注入麦钮：

| 环节 | 接线 |
|---|---|
| 门面挂载 | `assembly.js` 装配 composer 时 `voiceBridgeOrNull()` 探测真桥（Capacitor Voice 插件方法齐全 + 原生平台），在场才把 `createVoiceFacade`（`src/app/voice-facade.js`：`createVoiceSession` 状态机 + `createModelManager` 下载编排的 UI 形状适配）挂 `window.__saVoice`；无桥不挂门面（原生旧包走不可用说明页，网页不注入入口） |
| 模型下载 | UI 一键下载 -> 门面聚合逐模型进度 -> 管理器顺序下 VAD->ASR->TTS（Range 续传、校验）；蜂窝网络大体积先弹确认（`navigator.connection.type` 粗判，读不到按 unknown 不拦不冒充 Wi-Fi），拒绝明说不下 |
| 听 | 按住开麦前 `prepare` 加载模型（缺识别模型明说）；partial/电平实时转发 UI；松开 `stopListening` 等原生 final（1.5s 超时回 partial，不编造）；VAD 提前判停的 final 直接回 |
| 想->说 | 识别文本走同一条 `sendText` 聊天链路；`chat.send` 返回本轮回复正文（`assistantReply`/流式落点统一记 `lastReplyText`），`sendText` 回传 `onTranscript`，UI 进「说」态朗读；无回复回 null 不编造朗读 |
| 朗读/打断 | 门面按当前形象 `voiceForPersona` 选音色（sid/speed/pitch）调原生 `speak`，电平驱动律动，播完 onEnd 关 sheet；打断按钮/关 sheet 经门面 `stopSpeaking` 停播 + 状态机回 idle，被打断不冒充播完。thinking 态打断只关 UI 不取消聊天请求（回复回来不再朗读） |
| 测试 | `tests/voice.test.mjs`（核心 36）+ `tests/voice-facade.test.mjs`（门面 12：下载聚合/蜂窝确认/听-停-final/音色/打断/无桥 mock 认领）假桥全链；全量单测 970（969 过 1 跳过）+ smoke PASS。`npm test` 尾部 `verify-apk --require` 门禁需真 APK，本轮未跑（明说）；e2e-gate 卡「私密 modeBar」为存量红（干净 HEAD 同样失败，与语音无关） |

真机装配钉子（2026-12-22 真机「语音界面没装配成功」根因已修）：
Capacitor 原生注入的 `Plugins.Voice.addListener` 同步返回普通
对象 `{remove}`、不是 Promise（JSExport/native-bridge 生成；
只有 @capacitor/core registerPlugin 代理才回 Promise，本仓
不打包 core）。对它直接 `.then/.catch` 会在装配期同步抛
TypeError，整个语音界面挂不上。所有 voiceEvent 订阅统一走
`subscribeVoiceEvents` 归一（同步返回/Promise/同步抛错都不
外抛）；假桥必须用真机形状（同步回 {remove}），async 假桥会
掩盖此 bug。回归：`tests/voice-ui-dom.test.mjs` 真机形状桥
全链装配 + 未下载引导 + 说明页。

残差（集成层）：barge-in 语音打断需朗读期间保持开麦，
当前 UI 是顺序流（听->想->说），只有按钮打断；连续对话
（continuous）未开；模型 sha256 未钉版（清单 null，校验
只查齐全）；真机全链未验（见「未验项」）。

## AAR 打包内容核实（实测拆包）

来源：`https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-2.0.4.aar`
（下载后 sha256 `1a0408dd0b315e20c2f7a340476c56e5581e923f44e0dc38e9f7750640905efc`
与文件字节数 58,117,176 一并登记；AAR 本体不进 git，
`android/.gitignore` 的 `*.aar` 覆盖，落位
`android/app/libs/sherpa-onnx-2.0.4.aar`，构建前按
`android/app/build.gradle` 注释里的 URL+sha256 自行取）。

AAR 内容 = `classes.jar`（263,418 B，Kotlin API
`com.k2fsa.sherpa.onnx.*`）+ 4 ABI × 4 个 .so：

| arm64-v8a .so | 未压缩 B | AAR 内压缩 B |
|---|---:|---:|
| libonnxruntime.so | 22,249,560 | 7,960,089 |
| libsherpa-onnx-jni.so | 6,957,408 | 2,779,976 |
| libsherpa-onnx-c-api.so | 6,535,656 | 2,672,985 |
| libsherpa-onnx-cxx-api.so | 1,490,296 | 489,668 |
| **合计** | **37,232,920** | **13,902,720** |

其余 ABI 未压缩合计 110,755,044 B（armeabi-v7a
25,968,588、x86 43,003,040、x86_64 41,783,416）。`build.gradle` 已钉
`abiFilters 'arm64-v8a'`，只打 arm64（目标机型全 arm64，
其余 ABI 进包纯涨体积零用户）；代价明说：32 位/x86 设备
装不上或无原生库，模拟器 x86_64 也跑不了语音面——
模拟器验收语音需 arm64 镜像或真机，这点别到验收时才发现。

注：`libsherpa-onnx-cxx-api.so` 本插件不用（走 JNI API），
但 AAR 整体引入时 AGP 会一并打包；想再省 ~0.49 MB 压缩
体积可解包 AAR 只留 jni+c-api+onnxruntime 三个 .so 自维护，
spike 阶段不做（自维护 .so 集与上游版本对账成本更高）。

## GPL / espeak-ng 核实与规避路径

### 实测证据（v2.0.4）

1. AAR 内无 `libespeak*` 或任何 espeak 数据文件，只有上表
   4 个 .so/ABI；jni/c-api 的动态依赖字符串只有
   libonnxruntime/libandroid/liblog/libdl（及 QNN 可选名），
   无 espeak。
2. arm64 三个 sherpa .so 全文字符串检索：`espeak_` 符号
   0 处、`phontab`/`espeak-data` 0 处；唯一 `espeak-ng`
   命中是运行时警告原文：
   “WARNING: --kokoro-lang is deprecated and ignored in
   sherpa-onnx >= v2.0.0. espeak-ng is no longer used.
   Language is determined by the lexicon files you provide.”
   （另有 `has_espeak`/`use_espeak` 是模型元数据字段名，
   不是 espeak-ng 代码。）
3. 上游 v2.0.4 源码树：`cmake/` 下无 espeak/cppjieba
   构建脚本（v1 时代有），Kotlin API 里 Kokoro/Vits/Matcha
   的 `dataDir` 标注 “deprecated, ignored; use lexicon or
   phonemeCodepoints”、`dictDir` 标注 “unused”。
4. sherpa-onnx 本体 LICENSE 为 Apache-2.0（v2.0.4 仓根
   LICENSE 实读）；onnxruntime 为 MIT。两者商用分发均可，
   义务是保留版权/许可声明（NOTICE 归属，见法务确认项）。

### 规避路径（已落地口径）

- **钉 v2.0.4 或更高，不降回 v1.x AAR**。v1 时代
  sherpa-onnx 的 TTS 面静态链 espeak-ng（GPL-3.0）且
  Kokoro/Piper 模型包带 `espeak-ng-data`；一旦降版，
  GPL 义务整包回来（见下动态链接节），不是“不用那个
  功能就没事”——分发的是含 GPL 代码的二进制。
- **中文走 lexicon 路径，不碰 espeak**：Kokoro 配置只给
  `lexicon-zh.txt`（+ 有则 `lexicon-us-en.txt`/
  `lexicon-gb-en.txt` 中英混读）与中文 rule FST
  （phone/date/number-zh.fst），`dataDir`/`dictDir`/`lang`
  恒空字符串。jieba 分词字典同理不用（`dictDir` 未用；
  cppjieba 本体 MIT，但其词典数据来源另需核，避开最省事）。
- **模型包里的 espeak-ng-data 不落盘**：Kokoro 模型
  tar.bz2 里仍带 `espeak-ng-data/` 目录（上游打包遗留），
  VoicePlugin 解包时整目录跳过，`verifyModel` 对该项
  跳过校验——设备上不持有、不分发这份 GPL 数据，顺带省盘。
- 模型按需下载而非随 APK 分发，也降低了“分发”面：
  但下载源/镜像若由我们运营，仍是分发行为，模型许可
  照样要核（见下）。

### 动态链接义务（为什么不能靠“动态链接”绕 GPL）

若将来引入含 GPL 代码的 .so（例如降版 AAR 或自编
espeak-ng）：Android APK 把 .so 与 app 代码打进同一
分发物、运行时同进程动态链接，按 FSF 的一贯立场这构成
GPL 意义上的组合/衍生作品，分发时须向接收者提供整个
组合的对应源码并以 GPL 授权，不能只开源那一个 .so
了事；静态/动态链接之别在 GPL-3.0 文本里并不构成
豁免。业界对此有不同法律观点，但 spike 结论是**不
赌这个观点**：当前 v2 路径根本不含 GPL 代码，无此义务；
任何重新引入 GPL 组件的变更，先过法务再进包。
（本节是工程侧风险记录，不是法律意见。）

### 商用分发法务确认项（上架/对外分发前逐项过）

1. sherpa-onnx（Apache-2.0）与 onnxruntime（MIT）的
   版权/许可声明随包呈现方式（App 内开源许可页或
   NOTICE 文件），及 kotlin-stdlib、commons-compress
   （均 Apache-2.0）同项。
2. 模型权重许可逐个核原文再分发/镜像：Kokoro-82M
   权重与 `voices.bin` 音色数据、Zipformer 中文 ASR
   模型（icefall 训练产物）、Silero VAD（MIT 说法需核
   模型仓原文）、lexicon/FST 文件的来源许可。模型
   “能下载”不等于“可商用再分发”，此项未核完前只做
   自用/内测。
3. 音色克隆/拟声边界：Kokoro 预置音色与真人声线
   相似度、用户自备音色时的肖像/声音权益与同意门
   （产品侧已有同意门口径，原生层不另开后门）。
4. 国内分发合规：语音合成内容标识、生成式 AI 服务
   相关备案/标识要求、应用商店对录音权限与隐私政策
   的披露（麦克风用途、音频不出设备——本实现音频
   只在端侧推理，不上传，隐私文案可据此写但须与
   实际行为一致）。
5. 若改走自托管模型镜像：镜像分发即再分发，第 2 项
   许可须覆盖再分发；直连上游 GitHub 下载则注意
   上游可用性与国内网络可达性（产品风险，非许可）。

## VoicePlugin.java 原生桥

文件：`android/app/src/main/java/top/caixuf/superagent/VoicePlugin.java`
（Capacitor 插件名 `Voice`，MainActivity 已注册；契约以
`src/modules/voice.js` §④ 为准，错误码对齐 `VOICE_ERR`）。

| 方法 | 行为 |
|---|---|
| `prepare({asrDir,ttsDir,vadPath,vadSilenceMs})` | 加载已落盘模型（默认 `filesDir/voice-models/<id>/`，传入路径只许在 app 私有目录内）；返回 `{asrReady,ttsReady,vadReady,missing:[{id,files}],ttsSampleRate,ttsNumSpeakers}`，缺哪个明说哪个 |
| `startListening({vadSilenceMs})` | 麦克风权限（拒绝 reject `voice/mic-denied`）；VOICE_COMMUNICATION 16k 单声道录音 + AEC/NS/AGC（可用才开，resolve 回报实际标志）；Silero VAD 帧 + Zipformer 流式解码 |
| `stopListening()` | 停录，尾音 flush，残句作 final 发出 |
| `speak({text,sid,speed,pitch})` | Kokoro 逐句合成（generateWithCallback）+ AudioTrack 流式播放；播完 resolve + `tts-end` 事件；pitch 用 playbackRate 缩放 + speed 预补偿的 spike 近似 |
| `stopSpeaking()` | 立即停播（打断）；被打断的 speak 以 `{interrupted:true}` 收尾、不发 `tts-end` |
| `modelStatus()` | 三模型 `{state:ready/paused/missing,downloadedBytes,totalBytes}`，以落盘为准 |
| `downloadModel({id,url,archive,resume})` | HTTPS + Range 断点续传到 `<id>.part`（服务器不认 Range 则从头下不假续传）；tar.bz2 解包剥顶层目录、跳 espeak-ng-data、zip-slip 防护；算 sha256 存 sidecar；进度事件节流 250ms |
| `cancelDownload({id})` | 断连取消，`.part` 保留供续传 |
| `verifyModel({id,files,sha256})` | 文件齐全性（espeak-ng-data 跳过）+ sha256 与 sidecar 对账；未钉版明说只查齐全 |

事件 `voiceEvent`：`vad{speech,rms}`（变化即发 + 100ms
节流）、`partial{text}`、`final{text}`（endpoint 判停，
rule2 尾随静音 = vadSilenceMs，默认 450ms 与 JS 同口径）、
`level{rms}`（TTS 逐句电平）、`tts-end`、
`download-progress{id,downloadedBytes,totalBytes}`、
`error{code,message}`。

并发口径：聆听/合成/下载各一条专用线程；ASR/VAD 与 TTS
分锁（合成占锁会堵死 barge-in 的 VAD 帧）；speak 世代号
防新句顶旧句时旧线程误清状态；`handleOnDestroy` 全停
全释放。聆听与合成可并发（barge-in 前提，AEC 压回声，
效果依机型、真机未验）。

新增依赖（`android/app/build.gradle`）：sherpa AAR（本地
文件，见上）、`kotlin-stdlib:2.1.20`（sherpa Android API
是 Kotlin，无 stdlib 运行时必崩；构建时 D8 对 Kotlin
2.1 metadata 有 rewriting 警告——AGP 8.2.1 的 D8 较旧，
警告只涉及 metadata 反射信息、构建成功，真机若现
Kotlin 运行时异常先怀疑此项，备选降 stdlib 到与 AGP
同代的 1.9.x 并复验 sherpa 类引用）、
`commons-compress:1.21`（tar.bz2 解包，Apache-2.0；
其传递依赖已在本地 Maven 仓解析通过）。Manifest 新增
`MODIFY_AUDIO_SETTINGS`（普通权限，通话音频模式/AEC）；
`RECORD_AUDIO` 原已声明。

## 体积实测

方法：同一工作区、同一 web 资产（`npm run build` +
`npx cap sync android`，embedding 模型在本 worktree 缺失
走 hash fallback，故基线比 v1.1.0 出货包 32.3 MB 小——
**增量对比同资产有效，绝对值不与出货包比**），
`gradle-inprocess.sh assembleDebug` 前后各打一次。

| 包 | 字节 | 说明 |
|---|---:|---|
| 基线（无语音原生层） | 15,509,796 | sha256 `8c99febb…e98a`，无 lib/ 目录 |
| 加 VoicePlugin + sherpa AAR（arm64） | 31,183,274 | sha256 `5c6829ff…d1f`，BUILD SUCCESSFUL |
| **增量** | **+15,673,478（约 14.9 MiB）** | lib/arm64-v8a 四个 .so 在 APK 内压缩后 15,046,220 B（未压缩 37,232,920 B，AGP 默认 deflate 打包、非 stored）+ dex 压缩增量 625,268 B（kotlin-stdlib/commons-compress/sherpa classes/VoicePlugin）+ 清单等零头 |

模型下载体积（不进 APK，JS 清单约数，未实测钉版）：
Silero VAD ~2 MB、Zipformer 中文 int8 ~42 MB、
Kokoro int8 多语言 ~125 MB 下载包（解包后更大，
espeak-ng-data 跳过省一部分）。真下载实测后回填
sha256 钉版到 JS 清单，此前校验只查齐全性不冒充完整性。

## 未验项（明说）

- 真机全链未跑：模型真下载/解包、prepare 加载、
  开麦识别、Kokoro 出声、barge-in、AEC 实际效果、
  各机型 VOICE_COMMUNICATION 路由差异。
- x86_64 模拟器无 arm64 .so，语音面在模拟器不可用
  （abiFilters 决策的直接代价，见上）。
- TTS 播完判定是 spike 近似（write 阻塞返回 + 短等），
  长句/慢机型上 `tts-end` 时机需真机校准。
- pitch 变调是 playbackRate 近似，听感未验；
  不行就砍 pitch 只留 speed（JS 音色表 pitch 接近 1）。
- 模型许可原文未逐个核（法务确认项 2），商用分发前必过。

## 模拟器全链实测（2026-12-23，家里 Pixel 6 AVD，v1.3.6 存量包）

结论：**下载链在存量包上是坏的**，三处实锤已修（见
`report/voice-emu-20261223/REPORT.md`）：

1. ASR 资产名漏日期后缀（上游无
   `sherpa-onnx-streaming-zipformer-zh-int8.tar.bz2`），
   真名 `...-zh-int8-2025-06-30.tar.bz2`（132,634,597 B，
   内含 encoder.int8/decoder/joiner.int8/tokens 与代码预期
   一致）；清单体积低估近 100 MB（UI 报 169 MB、实际约
   253 MB）。已按实测钉体积 + 三模型 sha256。
2. 国内直连 GitHub release 实测约 10 KB/s 并
   SocketTimeout；镜像 gh-proxy.com 实测 0.55–7 MB/s 且
   支持 Range。清单改为镜像优先、GitHub 兜底、逐源重试，
   完整性靠 sha256 对账不靠信任镜像。原生下载/续传/解包/
   校验/espeak 跳过在模拟器真跑通（三模型落盘、sidecar
   与钉版 sha 一致、verifyModel 对账通过）。
3. x86_64 AVD 靠 ndk_translation 跑 arm64 .so 时，
   `prepare` 加载 sherpa 引擎 SIGSEGV 整进程崩（VAD 单独
   加载亦崩，fault addr 0x8、翻译层匿名代码段；真机 arm64
   不受此影响但未验）。模拟器验语音须带 x86_64 .so：
   `assembleDebug -PsaEmuX86`（opt-in，默认仍 arm64 only，
   测试包不发版）。

模型链本机真跑（sherpa-onnx Python，同模型同参数）：
ASR 流式 partial/endpoint final 正常、静音零编造；
Kokoro sid47 合成 6.28s 音频、TTS→ASR 闭环大意可懂
（个别词误读）；TTS 整句合成完才出声、RTF 约 2（本机
1.5 CPU 口径），门面已改按句切分逐句朗读降首音延迟；
原生 TTS 尾音等待改播放头对账（原短等 50ms 吞尾字）。

仍未验：x86_64 测试包在模拟器的 prepare/开麦/出声
（测试包传家里机器的通路卡住，见报告交接项）、真机
arm64 全链、AEC/barge-in、麦克风真人声识别。

## Kokoro v1.1-zh 升级（2026-12-23）

TTS 模型 v1.0（4 中文女声、八形象复用 + playbackRate
变调）升 v1.1-zh int8（103 说话人、55 中文女声、八形象
独立音色 pitch 恒 1.0）。包 147,052,523 B，sha256
259c9c8b…（镜像下载实算钉版）；解包新增跳过 dict/
（jieba，v2 未用，本机不带 dict 合成实测通过）；旧
v1.0 目录 prepare 时自动清理。选声与样音见
report/kokoro11-20261223/。真机下载/出声未验。

## TTS 默认云端（2026-12-24 用户拍板）

朗读默认走 MiniMax 云端真人音色，Kokoro 只做离线兜底
（与大模型优先/本地小模型兜底同口径）：

| 项 | 口径 |
|---|---|
| 通路 | `POST api.minimax.cn/v1/t2a_v2`，`speech-2.8-hd`，同一把 MiniMax 国内 key（与聊天/生图同源：当前模型不是 MiniMax 时从已保存档案找 key），Bearer 鉴权，hex mp3 回传 |
| 音色 | 八形象各配系统音色（小桃甜心小玲/澜姐御姐/绒绒俏皮萌妹/夜魅妩媚御姐/晴晴少女/糖糖甜美/霜序淡雅学姐/暖姐温暖闺蜜），逐句情绪透传 happy/sad/angry/surprised；官方音色表核实 id，听感未真机试听定版，回调只改 `cloud-tts.js` 音色表 |
| 播放 | WebAudio 解码 + Analyser 真电平律动；逐句合成、下一句预取与本句播放重叠，首音只等第一句 |
| 回落 | 无 key/私密模式（私密未知同）不上云直接 Kokoro；云端断网/额度耗尽/限流/播放被系统拦，Kokoro 补读剩余句并在返回值明说 `cloudError`；两边都不可用两边原因一起报，不假成功 |
| 计费 | 按字走用户 MiniMax 额度，单次 POST 零自动重试防重复扣费；打断 abort 在途合成+停播放，不回落续读 |
| 界面 | 音色行明示「（云端）/（本地）」；下载引导明说朗读默认云端、本地只兜底（模型下载主要为本地听写+离线兜底） |

实现：`src/modules/cloud-tts.js`（能力判定/合成/错误分类，
与 image-gen 同口径）+ `voice-facade.js` 路由/预取/回落 +
`assembly.js` key 选源注入。钉子 `tests/cloud-tts.test.mjs`
12 条（假 fetch/假播放全链）。残差：真 key 云端出声/首音
延迟/八音色听感未真机验（MiniMax 额度 2026-12-23 已耗光，
恢复后真机点朗读验）；未打包未发 Release（9.0 口径）。
