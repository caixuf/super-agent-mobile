# 小桃语音全链验证（2026-12-23 凌晨，家里 Pixel 6 AVD + v1.3.6 存量包）

结论先行：**存量 v1.3.6 语音下载链是坏的**（ASR URL 404 + 国内直连
GitHub 龟速超时 + 体积低估 84MB），已修并钉版；原生下载/续传/解包/
校验在模拟器真跑通；prepare 加载 sherpa 在 x86_64 模拟器 ARM 翻译层
SIGSEGV 崩进程（真机 arm64 不受此路径影响、但未验）；模型链
（VAD/ASR/TTS 同模型同参数）本机真跑通。x86_64 测试包已打好，
卡在传家里机器通路，交接项见末尾。未打包发版、未动版本账。

环境：家里 WSL Pixel 6 AVD（emulator-5554，Android 14，
abilist x86_64,arm64-v8a，qemu `-no-audio`），已装 v1.3.6
code46（APK sha256 c76feb02… 与仓内一致），RECORD_AUDIO 未授权。
通路 Tailscale 隧道 SSH + CDP。并行操控手机线同用一台模拟器，
前台多次被抢（早期截图拍到闹钟页，已删并重拍 staged 图标注）。

## 逐项结果

| 项 | 结果 | 证据 |
|---|---|---|
| 语音入口 | PASS | `__saVoice.kind=core`、Voice 插件方法齐全、麦钮在场（aria「按住说话，点按打开语音」44px） |
| 下载引导 | PASS（文案体积错） | 点麦钮出引导「先把语音模型带回家…模型约 169 MB」；实际约 253 MB，清单低估已修。shots/02-guide-staged.jpg（修正后体积，debugSet staged） |
| UI 真下载（存量包） | **FAIL** | 点下载后 VAD 直连 GitHub 约 1–10KB/s，约 7 分钟下 278KB 后 SocketTimeout；错误页标题误用「没听清」、文案重复两遍续传说明、带英文异常类名。三处已修 |
| ASR 下载 URL | **FAIL（必 404）** | 清单 `sherpa-onnx-streaming-zipformer-zh-int8.tar.bz2` 上游不存在；真名带 `-2025-06-30` 后缀，132,634,597 B，包内文件名与代码预期一致。已修 |
| 镜像源 | PASS | gh-proxy.com 实测 0.55–7MB/s、Range 206；ghproxy.net 慢、mirror.ghproxy.com 不通、ghfast 403。清单改镜像优先+GitHub 兜底+逐源重试，sha256 钉版对账 |
| 原生下载全链 | PASS | CDP 直调原生 downloadModel（镜像 URL）：VAD 断点续传（278,528B .part 接着传）3s 完成；ASR 132MB 约 78s（含解包）；TTS 132MB 约 61s；三模型落盘、espeak-ng-data 未落盘、sidecar sha 与钉版一致、verifyModel「文件齐全，sha256 对账通过」 |
| 模型就绪 UI | PASS | getModelState ready/progress=1；点麦钮进「糖糖在听·按住说话」shots/05-ready.jpg（真图） |
| prepare 加载引擎 | **FAIL（模拟器）** | 全量 prepare 与 VAD-only prepare 均 SIGSEGV 崩进程（voice-download 线程，fault addr 0x8，ndk_translation 匿名代码段，两次同签名）。x86_64 AVD 跑 arm64 onnxruntime 的翻译层问题；真机 arm64 未验 |
| ASR 真识别（模型链） | PASS（本机） | sherpa-onnx Python 同模型同参数流式 512 帧步进：test_wavs 0/1 partial 轨迹+endpoint final 正常（1.wav 正确切两句），3s 静音 VAD 零误报、ASR 零编造，RTF 约 0.35 |
| TTS 真合成（模型链） | PASS（本机） | Kokoro sid47（小桃 zf_xiaoxiao，num_speakers=54 印证 sid 表）合成 6.28s，RMS 0.117；TTS→ASR 闭环大意可懂（「在呢」误识「三的」、「说会儿话」误识「说坏话」）；整句合成完才出声、RTF 约 2（本机 1.5CPU），门面已改切句逐句朗读 |
| 开麦/权限/出声（App 内） | 未验 | prepare 先崩，后续链路在模拟器存量包走不下去；且 qemu `-no-audio` 无宿主音频。x86_64 测试包待传机后验 |

## 修复（本地 commit，未发版）

- `src/modules/voice.js`：ASR 资产名修正、三模型真实体积+sha256
  钉版、镜像优先双源+逐源重试（续传跨源）、错误文案去重。
- `src/app/voice-ui.js`：错误标题按场景（下载没完成/没能开始听/
  没听清/没发出去/没能读出来）、SocketTimeout 等异常人话化、
  mock 体积对齐 253MB。
- `src/app/voice-facade.js`：朗读切句逐句送原生（首音不等整段
  合成），打断停队列。
- `VoicePlugin.java`：TTS 等播放头追上已写入帧数再收尾（原短等
  50ms 吞尾字）；prepare 独立线程（原与下载共用单线程，下载中
  开语音 prepare 排队悬挂）。
- `android/app/build.gradle`：`-PsaEmuX86` opt-in 带 x86_64 .so
  供模拟器验语音（默认仍 arm64 only，测试包不发版）。
- 测试：voice 三套件 57/57 pass（新增换源重试、切句队列、钉版
  清单、超时人话化）；smoke PASS。全量套件有 1 处 polish-me
  设置菜单失败，属并行线在途改动（assembly 版本与更新入口），
  非本线文件，未动。

## 交接项（卡点明说）

测试包 `super-agent-mobile-v1.3.6-voicefix-test.apk`
（68,332,248 B，sha256 68eaad69…，versionCode 46 /
versionName 1.3.6-voicefix-test，含 arm64+x86_64 .so 与本线
全部修复；含并行线在途 web 改动，仅供模拟器验证、勿发版）
在本机仓根。隧道 SSH 传大文件实测断管（256KB 块可达、
2MB 必断、并行更差），我传不过去。请父级用 Windows 客户端
files.download 传到家里 `D:\glimmer-test\` 后告知，我再
`adb install -r`（同签名、数据保留、模型已在机）验：
prepare 不崩、麦克风权限弹窗/授权、开麦聆听态与静音判停、
facade.speak 出声与电平/打断、UI 下载引导 253MB 与就绪态。
真机 arm64 全链与真人声识别仍欠真机。
