# 小桃内置代码执行器：选型 + 落地报告（2026-12-27）

## 结论先行

**选 Web Worker 沙箱跑 JS，零新增运行时体积**（新模块 dist 产物约 14.5KB）。
已落地最小可用：聊天里说「画个爱心」本地真执行出图进气泡；模型工具
`run_code` 可写任意 JS 画图/计算，图真发进聊天。离线、免费、无确认闸。
Python 两条路（Pyodide / Chaquopy）体积与改造成本都不划算，本期不做；
真需要 Python 时优先派后台（delegate_task），手机本地只跑 JS。

![爱心证据图](heart.png)

证据说明：上图（heart.png）是执行器真跑内置 `HEART_CODE` 记录的
44 条绘图命令经 `render-heart.py`（PIL 近似回放）渲染；另有真
Chromium 证据 `heart-browser.png`：CDP 实时驱动下 Blob Worker
真跑 + 真 canvas 回放，171ms 出 PNG dataUrl（300,078 字符，
图片仓上限内），隔离探针 document/fetch/localStorage/indexedDB
全 undefined，死循环 500ms 超时终止。Node worker 真跑 85ms，
日志「爱心画好啦」，命令含 2 段贝塞尔爱心路径 + 2 个渐变。

## 选型量化对比

当前基线：APK v1.6.27 约 61.6MB，dist 约 54MB（其中 embedding
模型 24MB）。

| 方案 | 新增体积 | 隔离 | 超时终止 | 离线 | Capacitor 安卓可行性 | 结论 |
|---|---|---|---|---|---|---|
| **Web Worker（选）** | **0**（复用 WebView 引擎；自研胶水 dist ~14.5KB） | 无 DOM；全局去能后无网络/存储 API；参数遮蔽 | `terminate()` 硬杀，死循环不冻 UI | 是 | Blob Worker 在安卓 WebView 可用；无 CSP 拦截（已查 index.html） | ✅ 落地 |
| iframe sandbox | 0 | opaque origin 隔离 DOM/存储好 | ❌ 与主线程同线程，死循环冻 UI，删 iframe 不能可靠中断 | 是 | 可行但要塞隐藏 iframe + postMessage | 淘汰（超时不可靠） |
| QuickJS-WASM（quickjs-emscripten） | wasm 503KB + 胶水约 40KB | 最强：独立引擎+堆上限，天然无 DOM/网络 | 需放 Worker 里才能硬杀（或指令计数中断） | 是 | wasm 在 WebView 可跑；要 vendor wasm 进 dist + 构建管线改造 | 备选（隔离不够时再上） |
| Pyodide（CPython→WASM） | core 解包约 13MB（wasm 9.15MB + stdlib.zip 2.43MB + 胶水 1.19MB，pyodide 314.0.7）；带 numpy/pandas 再 +7MB 级 | WASM 边界好，但 JS 互操作面大 | 放 Worker 可 terminate；冷启动桌面实测约 2s | 打包进 APK 则离线，+13MB | WebView 跑大 wasm 内存/启动压力大 | ❌ 体积/启动不划算 |
| Chaquopy（原生 CPython） | 官方 demo APK 46–57MB（多 ABI）；单 ABI 仍是十 MB 级 + stdlib；有应用 33MB→71MB 实测 | ❌ 与 App 同进程（官方 FAQ 明说），Python 代码能碰文件/网络，隔离最弱 | 线程难硬杀 | 是 | 要改 Gradle、定 ABI、原生插件桥；分发涉及商业授权核查 | ❌ 改造+隔离双输 |

数据来源（2026-12-27 查）：
- QuickJS wasm 503KB：https://earendil-works.github.io/djs/benchmarks.html
- Pyodide 文件构成：https://cdn.jsdelivr.net/npm/pyodide@314.0.7/ ；
  冷启动约 2s：https://sagebrush.space/articles/performance/01-sagebrush-and-pyodide
- Chaquopy demo 体积与同进程：https://www.AppBrain.com/app/chaquopy-python-for-android/com.chaquo.python.demo3 ；
  https://chaquo.com/chaquopy/doc/current/faq.html

评分口径（能力+体验，不设安全席）：Worker 方案能力够（画图/计算/
算法演示全覆盖，缺 Python 生态与 DOM 操作——本就不该给）、体验
最好（零体积、毫秒级启动、离线免费）。QuickJS 隔离更强但 +0.5MB
且要改构建管线，当前威胁模型（模型/用户自己写的代码在自己手机
跑）用不上；等真出现「跑不可信第三方代码」需求再换，接口
`runCode(code, opts)` 不变、只换 Worker 内引擎即可。

## 落地实现

- `src/modules/code-executor.js`（新）：`runCode()` + `HEART_CODE` +
  `renderCommands()`。三层隔离：① Worker 线程（无 DOM、terminate
  硬终止）；② Worker 全局去能（fetch/XHR/WebSocket/importScripts/
  indexedDB/caches/Worker/navigator/location/eval 等置 undefined
  并锁死，构造器逃逸落点仍是去能全局）；③ 参数遮蔽（注入面只有
  `canvas/ctx/console/print/sleep`，支持顶层 await 与 return 值）。
  上限：代码 20,000 字、超时默认 2s（上限 5s）、绘图命令 20,000
  条、日志 100 行、画布 64–1024（默认 720×720）。
  绘图是记录式 canvas：Worker 内 ctx 记录白名单命令，宿主在真
  canvas 回放出 PNG。不依赖 OffscreenCanvas（老 WebView 支持不一）。
  子集外 API（drawImage/getImageData/createPattern）明说不支持；
  measureText 为近似估宽。
- 模型工具 `run_code`（tool-layer 注册表，sequential 执行）：参数
  code/title/width/height 逐项校验；结果图随 `images` 回聊天层进
  气泡（与发照片同图片仓），`forModel` 只给人话结论+日志/返回值，
  dataUrl 不进模型上下文。本地沙箱不连主机，私密暂停不拦它。
- 本地指令 `draw_with_code`（chat-tools，与模型工具不重名）：
  「画个爱心 / 用代码画一颗爱心给我 / 能不能画个爱心吗」真出图；
  「运行代码：```js …```」跑用户贴的代码。疑问/否定/换图标说法
  不误触发。回执明说本地画的、没花钱没联网。
- chat-stream：工具循环收集工具图（上限 4 张），定稿落图片仓挂
  末气泡，存不进明说。

诚实边界：这不是操作系统级沙箱。代码可烧 CPU（超时终止兜底）、
占内存（上限收敛）、伪造 postMessage 结果（宿主只回放白名单命令，
伪造也只是画图）。不防 WebView 引擎自身漏洞。eval 无法用参数
遮蔽（严格模式禁 eval 作参数名），靠全局去能——测试已验逃逸后
`eval('typeof fetch')` 仍为 undefined。

## 测试

- 新增 `tests/code-executor.test.mjs` 9 测：Node worker_threads
  真跑同一份 Worker 源码——爱心命令+回放、隔离探针（含构造器
  逃逸）、死循环超时终止后可复用、日志/返回值/异步/错误、
  上限拦截、不支持 API 明说、回放白名单、聊天入口（画爱心+
  围栏+不误触发）、模型工具（注册表/校验/回图/forModel 无
  dataUrl/私密暂停不拦）。
- 既有断言同步更新：chat-tools 工具名单 +draw_with_code；
  tool-layer 工具计数 10→11。
- 全量 `npm test`：单测 1631 个，1630 过、1 红——红的是并行任务
  未提交的 `message-bubble.css` 改动触发的 dom-r16a 滚动条三件套
  断言（HEAD 版该文件无此选择器，与本线无关，未动他人文件）。
  smoke PASS（107 模块全可达）、e2e-gate PASS（Chromium 真渲染）、
  verify-apk PASS，均单独跑过。

## 未验/残差（明说）

- **真机未验**：时机不合适（不抢屏、不看聊天记录），未上真机。
  Chromium 真引擎已验 Blob Worker+真 canvas 全链；安卓 WebView
  同为 Chromium 内核但版本/厂商差异未验，需装机后说一句
  「画个爱心」确认。装机/发版不在本任务内，代码已合 main，
  下个版本包自然带上。
- 模型真调 run_code 的端到端（BYOK 模型写代码→出图）未真测，
  只验了工具层契约；模型不调用时本地指令仍可出图。
- Python 未做（选型结论如上）；需要时派后台或后续 QuickJS 路线。
