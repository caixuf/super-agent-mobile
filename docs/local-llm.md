# 本地小模型（local-llm，2026-12-22 引擎接入；2026-12-23 合入集成线）

结论先行：**llama.cpp v1.2.0 JNI 已接入，CPU-only arm64
真推理；三档 Gemma 3 1B QAT Q4_0（687MB，轻量）/ Qwen3
1.7B Q4_K_M（1.19GB，均衡=默认推荐）/ Qwen3-4B-Instruct-
2507 Q4_K_M（2.33GB，强档，纯直答 non-thinking），非 gated
源钉版 sha256，模型按需下载不进 APK。** 2026-12-23 low
优化：默认档由弱档改均衡、双/三档已下载选最强、全量系统词
只抽记忆事实（工具/规则碎片不进小模型）、历史 4 轮+旧长
回复压 160 字、采样 0.7/0.9/复读罚 1.15、闲聊 192 token
封顶要详细才 512、人设短包带长度示例。强档真机下载校验/
decode 速度/发热未验，估算 CPU 6–10 tok/s。 「设置 → 本地模型」二级页下载/删除/
开启离线兜底。**大模型永远优先，本地小模型只离线兜底**
（2026-12-23 合入集成线定版，spike 期「开启=只走本地」语义
作废）：平时走云端大模型（含工具循环）；仅断网、云端未配、
或云端网络/超时失败且零字时切本地顶上，切换 toast 明说不
静默；鉴权/限流/中止等非离线错误不兜底。Qwen3 关思考
（空 think 预填 + 流式剥标签双保险）。定位离线兜底短陪聊：
回复短、只记得最近几轮、生成发热耗电，UI 明说。

落地清单：

| 件 | 位置 | 口径 |
|---|---|---|
| JS 核心层 | `src/modules/local-llm.js` | 三档目录（钉版）/下载状态机/桥契约/chatStream 适配/人设短包/通道偏好 |
| 原生桥 | `LocalLlmPlugin.java` | download 真实现（Range 续传+sha256+sidecar）、load/generate/stop 真推理、内存门控 |
| JNI shim | `android/app/src/main/cpp/local_llm_jni.cpp` | 单例 model+ctx、chat template（legacy）、流式 token、UTF-8 攒字、think 过滤、计时 |
| 引擎 .so | `jniLibs/arm64-v8a/liblocal_llm.so`（不进 git） | `scripts/build-local-llm-native.sh` 钉版构建：NDK r27c + llama.cpp v1.2.0（7b923e60）+ KleidiAI v1.32.0，静态链单 .so，armv8.2-a+dotprod+fp16 单变体 |
| 设置 UI | `src/components/settings-local-llm.js` | 设置二级页三档下载/暂停/删除、开启/关闭离线兜底、占用与上次 tok/s；无桥列目录明说 App 内下载 |
| 聊天路由 | `src/modules/local-llm.js` `routeChatWithLocalFallback` + `src/app/assembly.js` | 大模型优先双传输（chatStream/chatWithTools）同口径；chat-stream 离线/未配闸对兜底已开启放行（私密闸不变）；关痕全清删模型文件 |

以下为选型与核查记录（spike 期原文保留，数字以本节与
文末「引擎接入实测」为准）。

## 三条路线对比

| 维度 | llama.cpp JNI（主选） | LiteRT-LM | MediaPipe LLM Inference |
|---|---|---|---|
| 模型格式 | GGUF（生态最大，任意量化档） | `.litertlm`（Google 转换清单为主） | `.task`/`.bin`（旧清单） |
| 双档通用 | ✅ 换文件换档，Qwen/Gemma/Llama 通吃 | ⚠️ 清单以 Gemma 为主，Qwen 只有小档（如 Qwen3-0.6B） | ⚠️ Gemma 3/3n、Qwen2.5 等旧模型 |
| 接入形态 | 自维护 JNI shim（~数百行 C++）+ 预编译 .so | Maven AAR `com.google.ai.edge.litertlm:litertlm-android`（0.18.0 起 minSdk 24），Kotlin API | Maven AAR `com.google.mediapipe:tasks-genai` |
| 维护状态 | 社区极活跃，C API 变动快须钉版 | Google 主推，2026 年内快速迭代（0.20.0） | **maintenance-only**，官方指引迁 LiteRT-LM |
| GPU | OpenCL（Adreno 优化）/ Vulkan（通用但大）/ CPU KleidiAI | GPU delegate 成熟，Gemma 4 官方测速强 | GPU delegate，旧 |
| NPU | Hexagon 路径在演进，非开箱 | NPU 支持（部分走 Early Access） | 无 |
| 许可证（引擎） | MIT | Apache-2.0 | Apache-2.0 |
| 本仓契合 | 与 sherpa-onnx AAR 先例同路：.so 不进 git、fetch+sha256 钉版、arm64 单 ABI | 需 Google Maven 拉 AAR，本机离线 Maven 仓无此坐标，要预取 | 同左，且接遗产 |

## 模型双档（GGUF，下载按需进 filesDir，不进 APK）

| 档 | 模型 | 文件 | 体积 | 许可证 / gated | 备注 |
|---|---|---|---|---|---|
| 轻档 | Qwen3-1.7B Q4_K_M | `Qwen3-1.7B-Q4_K_M.gguf` | ~1.28 GB | Apache-2.0 / 非 gated | 官方 Qwen GGUF 仓只有 Q8_0（1.75 GB），Q4_K_M 需用社区量化仓（如 bartowski）并钉 sha256，或自己从 BF16 量化后托管 |
| 重档 | Qwen3-4B Q4_K_M | `Qwen3-4B-Q4_K_M.gguf` | ~2.50 GB | Apache-2.0 / 非 gated | 官方 `Qwen/Qwen3-4B-GGUF` 直接有 Q4_K_M，8K 上下文内存约 4.2 GB 级 |
| 备选 | Gemma 4 E2B Q4_K_M（GGUF） | `gemma-4-E2B-it-Q4_K_M.gguf` | ~3.46 GB | Apache-2.0 / 非 gated | embedding 占比大，GGUF 比 `.litertlm` 版（2.59 GB）胖；多模态要另带 mmproj |
| 备选 | Gemma 4 E2B（LiteRT-LM） | `gemma-4-E2B-it.litertlm` | 2.59 GB | Apache-2.0 / 非 gated | 走 LiteRT-LM 时用；E4B 为 3.66 GB |
| 不选 | Gemma 3n E2B/E4B | `.litertlm` 3.66 / 4.92 GB | — | **Gemma Terms / HF gated** | 见下「许可证与 gated」；且已被 Gemma 4 取代 |

中文陪伴场景 Qwen3 中文明显占优；Gemma 4 的优势在多模态
（图/音）与 LiteRT-LM 官方 GPU 优化。双档先 Qwen，Gemma 4
留作「要看图时」的第二引擎评估，不在首版并行维护两套。

### A 线目录（local-llm.js LOCAL_MODELS）核查：两条 URL 都有坑

A 线定的双档是 Gemma 3 1B QAT int4（轻）+ Qwen3 1.7B Q4
（均衡），方向没问题，但目录里的 URL/体积经 B 线核查
（2026-12-22 检索）**现在下不下来**，合并波次须改目录：

| 档 | A 线目录 | 核查结果 | 修正建议 |
|---|---|---|---|
| 轻量 | `google/gemma-3-1b-it-qat-q4_0-gguf` 的 `gemma-3-1b-it-q4_0.gguf`，approxBytes 529MB | 该仓 **gated**（Gemma Terms，须登录接受条款，匿名直链 401/403；ollama 文档亦标注 gated）；文件实际 **~958MB**（fp16 embedding 表撑大），529MB 是 LiteRT int4 版量级，GGUF 版对不上 | 换非 gated 来源：社区重量化版 ~687MB（如 stduhpf small 版，仍是 Gemma 条款权重、再分发义务在）或干脆轻档也换 Qwen3-0.6B/1.7B 小量化；approxBytes 按实测改。**不建议首版背 Gemma 条款** |
| 均衡 | `Qwen/Qwen3-1.7B-GGUF` 的 `Qwen3-1.7B-Q4_0.gguf`，约 1.1GB | 官方仓**只有 Q8_0 一个文件**（1,834,426,016 B，sha256 `061b54da…`），Q4_0 文件不存在，直链 404 | 换社区量化仓：bartowski `Qwen_Qwen3-1.7B-GGUF` 的 Q4_K_M ~1.28GB / Q4_0 ~1.23GB，或 unsloth Q4_K_M ~1.11GB；Apache-2.0 非 gated，钉 sha256 即可。Q4_0 的好处是 ARM repack + 将来 OpenCL 兼容，Q4_K_M 质量更好——首版 CPU-only 选 Q4_K_M |

另注：Qwen3-1.7B 官方版是 hybrid thinking 模型，chat
模板默认开思考——原生套模板时须关 thinking（模板参数/
`/no_think`），否则小模型把 token 烧在思考段、陪伴回复
又慢又怪。引擎接入波次必验项。

## 体积增量账（APK 增量，模型文件不算）

现状：v1.1.0 APK 32,319,294 B（docs/apk-build.md），已含
sherpa-onnx arm64 .so（未压缩合计约 37 MB，压缩后约
13.9 MB，docs/voice-spike.md），`abiFilters 'arm64-v8a'`
已钉（build.gradle），本地 LLM 沿用单 ABI 不新增 ABI 膨胀。

| 路线 | APK 增量估算 | 依据 / 口径 |
|---|---|---|
| llama.cpp CPU-only（strip、-Os、裁 common/mtmd） | **目标 5~15 MB，未实测** | 公开数据离散度大：有 AAR 形态 CPU+mtmd ~2 MB（压缩、强裁剪）；也有 debug 未 strip 的 libllama+libggml*+libomp 未压缩 ~25 MB、libllama.so 单个 ~28~32 MB 的报告。差在 strip/裁剪/是否带 common（Jinja 模板库可达数十 MB）与 mtmd（多模态）。首版只要文本：不带 mtmd、chat template 用 llama 核心的 `llama_chat_apply_template`、不用 common 全家桶 |
| + Vulkan 后端 | **+~68 MB（libggml-vulkan.so）** | shader 字节码全集塞在一个 .so 里；除非实测收益压倒体积，首版不带 |
| + OpenCL 后端 | 增量小（kernel 可 embed），未实测 | 但只对 Adreno 有优化，且量化格式被绑 Q4_0（见下） |
| LiteRT-LM AAR | **未实测** | 需先把 AAR 拉到本地量 arm64 .so 合计；Kotlin stdlib 仓里已有（voice 线引入），边际成本低。量完再回填本表，不猜数 |
| MediaPipe tasks-genai | 未实测 | 不选，不量 |

模型文件 1.28~2.50 GB 是用户按需下载进 `filesDir/models/`，
不进 APK；设置页必须明说体积与 Wi-Fi 建议（JS/UI 线口径）。

## NDK / CMake 接入（llama.cpp 路线）

本机工具链现状（2026-12-22 实查 `~/workspace/toolchain`）：
JDK 17 / Android SDK 34 / Gradle 8.2.1 离线仓都在，
**没有 NDK**（`android-sdk/` 下无 `ndk/` 目录），宿主机有
cmake、无 ninja 需确认。接入前置动作：

1. 预取 NDK（建议 r27 LTS 系，llama.cpp Android 示例与
   社区预编译多以 r27 验证）到 `~/workspace/toolchain`，
   与现有工具链同规矩：不装系统目录、下载缓存留档。
   Java 进程直连被沙盒拦（docs/apk-build.md），NDK 包走
   curl/python 经批准代理预取，同 SDK 的老路。
2. 两种 .so 来源二选一，推荐 **A**（与 sherpa-onnx 先例一致）：
   - **A. 预编译 .so + fetch 钉版**：在能跑 NDK 的环境一次
     编出 arm64 .so 集，`android/app/libs/` 放置（不进 git，
     .gitignore 覆盖），build.gradle 注释写清来源 commit +
     sha256 + 复现命令。日常 assembleDebug 不依赖 NDK，
     离线构建链不变。
   - **B. externalNativeBuild 现编**：llama.cpp 以 submodule/
     vendor 进仓，Gradle 调 CMake 现编。仓体积 +~33 MB
     源码（裁剪后量级），每次构建多几分钟，且本机离线
     环境要先备齐 NDK+CMake+ninja。适合引擎要频繁改时。
3. CMake 关键开关（社区 Android 实测口径，接入时逐项验证）：
   `GGML_NATIVE=OFF`（交叉编译必须）、`LLAMA_OPENSSL=OFF`、
   `BUILD_SHARED_LIBS=ON`；CPU 变体分发二选一：
   `GGML_CPU_ALL_VARIANTS=ON + GGML_BACKEND_DL=ON`
   （运行时按 dotprod/i8mm/SVE 选 kernel，但要求
   `useLegacyPackaging=true` 让 .so 落盘可 dlopen，且
   .so 数量/体积涨）或单变体 armv8.2-a+dotprod 保底
   （体积小、老芯片慢）。`GGML_CPU_KLEIDIAI=ON`（Arm int4
   kernel）与 `GGML_OPENMP` 收益待真机 A/B，不预设。
4. minSdk：仓里现 22。LiteRT-LM AAR 要求 24；llama.cpp
   OpenCL/Vulkan 示例以 android-28 为目标平台。CPU-only
   可较低，但为统一与 16 KB 页对齐（Android 15+ 设备
   要求 .so LOAD 段 16 KB 对齐，NDK r27+ 默认处理、
   旧预编译 .so 要验）建议评估抬到 24 起步，GPU 后端
   再按 28 门控。抬 minSdk 是产品决策，待拍板。
5. JNI shim 设计（引擎接入波次实现，契约已在插件里定死）：
   单例 model+context（手机内存只容一份）、
   `nativeLoad(path, contextSize, threads, gpuLayers)`、
   `nativeGenerate(prompt, params, callback)` 逐 token
   回调 Java 层发 `localLlmEvent {kind:'token'}`、
   `nativeStop()` 置原子标志在 token 间退出；
   chat template 取 GGUF 元数据（`llama_chat_apply_template`），
   不在 JS 侧手拼各模型模板；UTF-8 跨 token 断字要在
   shim 层攒完整字符再回调，JS 拿到的是可直接渲染的增量。

## GPU / OpenCL / Q4_0 坑（实测前先认账）

- **OpenCL 只认 Adreno**：llama.cpp OpenCL 后端为高通
  Adreno 优化（验证机型 8 Gen 3 / 8 Elite 级），Mali
  （天玑/麒麟）无可用 OpenCL 驱动路径，等于 CPU。
  小桃用户机型未知分布，GPU 不能当默认假设。
- **Q4_0 绑定**：OpenCL 后端只对 Q4_0 优化，官方建议
  `llama-quantize --pure` 全权重 Q4_0；Q4_K_M 在该后端
  不支持或走慢路径。后果：若要 OpenCL，模型文件要另备
  Q4_0 版（同档多一份 ~1.2/2.4 GB 下载、质量略低于
  Q4_K_M），双档变四文件，清单与 UI 都涨。首版建议
  **CPU-only + Q4_K_M**，真机测出 CPU decode 不够用
  再评估 OpenCL/Q4_0 或 LiteRT-LM/Gemma 4 GPU。
- **Vulkan 通用但胖且驱动方差大**：+68 MB .so、Mali/
  Adreno/Xclipse 驱动质量参差、首帧 shader 编译卡顿；
  不进首版。
- **CPU 也不慢到不能用**：旗舰机 CPU decode 小模型
  （1.7B Q4）量级为十几 tok/s（社区报告口径，未在本仓
  真机验证），陪伴聊天够用；prefill 长上下文是主要等待，
  靠上下文裁剪（只喂最近 N 轮 + 记忆摘要）控制。
- **热与电**：持续 decode 是满载 CPU，几分钟就热降频；
  产品口径上本地模型定位「离线/隐私兜底 + 短回复」，
  不与云端长文生成抢活，UI 明说。
- **内存**：模型 mmap + KV cache（上下文越长越大）+
  计算缓冲；4B 档 8K 上下文总量约 4 GB 级，低内存机
  会被系统杀。load 前按 `ActivityManager` 可用内存与
  档位门控，不够明说降档，不硬上 OOM 闪退。

## 许可证与下载源（gated 问题）

| 对象 | 许可证 | HF gated | 对小桃的影响 |
|---|---|---|---|
| llama.cpp / ggml | MIT | — | 随便用，保留版权声明进 THIRD_PARTY_NOTICES |
| LiteRT-LM / MediaPipe | Apache-2.0 | — | 同上 |
| Qwen3-1.7B / 4B（含官方 GGUF） | Apache-2.0 | 非 gated | ✅ 直链下载，商用/再分发无碍；社区量化仓同样 Apache-2.0，但要钉 sha256 防换包 |
| Gemma 4 E2B/E4B | Apache-2.0（2026-04 起，首个 Apache 的 Gemma） | 非 gated | ✅ 直链可下 |
| Gemma 3 / 3n 及更早 | Gemma Terms of Use（自定义条款 + 禁止用途政策，再分发须传递限制） | **gated**：须登录 HF 并接受条款，匿名直链 401/403 | ❌ App 内无法替用户接受条款；内嵌 HF token 是把凭证发给所有用户，不做。要用只能自托管镜像（再分发义务随之而来）或让用户自备 token（体验差）。结论：不用 3/3n |

下载源实操：

- HF `resolve/main/<file>` 直链会 302 到 CDN，
  `LocalLlmPlugin` 已手动跟随 https 重定向并保留 Range
  头续传；401/403 明说 `local-llm/gated`。
- 国内网络直连 HF 慢/不稳是已知风险（未在本机实测下载
  速度）：清单层应预留镜像 URL 字段（ModelScope 上有
  Qwen 官方仓，GGUF 文件是否齐全待核；或自托管对象
  存储，Apache-2.0 模型再分发无障碍）。sha256 钉版后
  镜像与源站可互换校验，不怕镜像换包。
- 模型清单（JS 线维护）每档至少钉：`modelId / url /
  fileName / sha256 / expectedBytes / license`。
  sha256 未钉时插件 `sha256Verified=false` 明说，
  正式发布前必须钉满（与 voice 模型同一纪律）。

## JS 契约（已对齐 A 线 local-llm.js §④）

插件名 `LocalLlm`，事件 `localLlmEvent`。`LocalLlmPlugin.java`
逐项按 A 线 §④ 实现，不自创字段：

| 方法 | 入参（A 线） | 原生行为（骨架期） |
|---|---|---|
| `status` | 无 | 扫 `filesDir/models/<id>/` 报落盘事实 `{models:{[id]:{state:ready\|paused,downloadedBytes,totalBytes,sha256}}, loadedModelId:null, generating:false}`；sha256 取下载完成时写的 sidecar，不现算 GB 哈希；paused 的 totalBytes 报 0 让 JS 回落目录约数 |
| `download` | `{id,url,file,sha256,resume}` | 真实现：https + 手动跟随重定向（保 Range）+ `.part` 续传 + sha256 校验（钉版不对删 .part）+ 原子改名 + sidecar；resolve `{id,bytes,sha256实测}`；事件 `download-progress {id,downloadedBytes,totalBytes}` |
| `cancelDownload` | `{id}` | 断连停下，.part 保留续传 |
| `deleteModel` | `{id}` | 删 `models/<id>/` 全部（含 .part/sidecar），回 `{deleted,freedBytes}` |
| `load` | `{id,file,contextTokens}` | 文件缺失 reject `local-llm/model-missing`；否则 reject `local-llm/load-failed` 且 message 明说引擎未接入（JS 包装成 load-failed 人话，不假装 loaded） |
| `unload` | 无 | 幂等 resolve |
| `generate` | `{id,modelId,messages,maxTokens,temperature,topP,repeatPenalty}` | reject `local-llm/generate-failed`，message 明说引擎未接入、不发假 token；引擎接入后事件 `token {id,delta}` → `done {id,finishReason}`，resolve `{id,text,finishReason}`，聊天模板归原生套（Qwen3 关 thinking 见上） |
| `stop` | `{id}` | 幂等 resolve `{stopped:false}` |

错误码沿用 A 线 `LOCAL_LLM_ERR` 命名空间；原生内部细分码
（gated/http/network/no-space/verify-failed/busy 等）随
reject 透出，JS 当前包装为 download-failed 等大类并保留
message——gated 的人话提示已写进 message，UI 不改也能说清。

## 引擎接入实测（2026-12-22，OnePlus 16 / PYB110 / SM8975 / Android 17）

APK：versionCode 87 / 1.0.87，50,952,192 B，sha256
`8c03ff15b01ba67c876be8f62da9396d9fe4a878920ea3b971b09a72107ffeb1`，
证书固定 `1089c560…`；引擎增量压缩后约 2.76 MB
（liblocal_llm.so 5,454,760 B + libomp.so 961,440 B）。
装前旧包 1.2.1-dev/code37 已 pull 备份并核证书同源，
`install -r` 保数据升级；期间并行线 1.2.3-dev/code39
曾覆盖安装，其包已备份在公司机
`xiaotao-backup-20261222/parallel-1.2.3-dev-code39.apk`。

下载（用户报「下载模型总是失败」后复验）：根因两层——
① 目录原为 gated/404 死 URL（已换 ggml-org 非 gated
钉版）；② Capacitor 原生桥 `addListener` 同步返回
handle、无 `.then`，JS 按 Promise 用会在下载/生成前
直接抛错（假桥已改同步形态锁回归）。另国内直连 HF
公司网实测约 0.2 MB/s、hf-mirror 约 1.2 MB/s，故
**镜像作主源、HF 官方作备源**，主源失败自动切备源
Range 续传，sha256 钉版兜底。真机删 Gemma 后经
App 下载链重下：720,425,600 B / 16 s（约 45 MB/s，
手机 Wi-Fi），进度事件单调、verifying→ready，
sha256Verified=true。证据
`report/local-llm-20261222/download-raw.txt`。

生成（manager.chatStream 真链，三条中文暧昧 prompt
各两轮；稳态取第二轮，首轮含模型加载约 4–9 s）：

| 模型 | 首字 TTFT | decode | 样本原文（节选） |
|---|---|---|---|
| Gemma 3 1B QAT Q4_0 | 0.27–0.44 s | 41–48 tok/s | 「哎呀！洗完澡？是啊！感觉像刚剪了新发一样，嫩嫩的～」偶有英文乱入（gosh darn it） |
| Qwen3 1.7B Q4_K_M | 约 0.70 s | 约 32 tok/s | 「嘛，你这话说得我好难受啊。不过嘛，我早就想你了啦！…（眨眨眼）要不我帮你吹一下？」无 think 标签泄漏 |

偶发 decode 掉到 3–11 tok/s（并发使用/热/调度抖动，
未定位单因）；电池温度 35.5→36.3 °C、Thermal
Status 0、电量 91% USB 充电中，短测未见热降频
定论。质量定位不变：离线兜底下限，短、飘、称呼
偶飘，未达云端人设成品感。原始记录
`report/local-llm-20261222/bench-*-raw.txt`，设置页
截图同目录。

## 残差账（明说）

1. 后台下载存活未做：切后台/杀 App 靠 `.part` 续传，
   UI 明说下载中勿杀；前台服务/WorkManager 后续。
2. minSdk 22 未抬，引擎 .so 以 android-24 +
   armv8.2-a+dotprod 单变体构建，老芯片/低版本
   load 失败时明说 unavailable，覆盖决策待拍板。
3. CPU-only，GPU/OpenCL/Vulkan/NPU 未接；LiteRT-LM
   第二引擎未做。
4. 长时间持续生成热降频、OOM 门控边界、低端机
   速度未测；偶发 decode 抖动根因未定位。
5. Qwen 1.19 GB 全量 App 内下载未单独复验（同链
   Gemma 已验，Qwen 文件经 adb 落盘 + sha256 对账）。
