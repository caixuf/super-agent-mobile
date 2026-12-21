# super-agent-mobile 前端工程席独立复评 R5（换人）

- 评审对象：`e456481`（`git log` 核实），仓 `~/workspace/projects/super-agent-mobile`
- 对照：R4 工程席 9.1，`report/review-r4/fe-engineering.md` 冲 9.5 条件六条
- 方法：逐条核代码、自跑 `npm test` 整链（含 smoke 前置 build + e2e-gate 真 Chromium）、自写探针（settings key 绑定变体/在途竞态/孤儿 key/私密同家点击、热区新构造 15 类+allowlist markup 变体、providers body 挂起、router force 生产形态、/tmp 副本 build 指纹/陈旧 dist/坏 import/语法错误）不采信自报。只读代码，只写本报告。签名线并行改动（.gitignore/build.gradle/APK/dist 哈希 churn）忽略。

## 结论

**整体工程分：9.2 / 10（R4 9.1，+0.1），未达 9.5 线。16 组件无一达 9.5，最高 C01/C14 9.3。**

R4 两条 P1 主路径真修：跨供应商点选/手动刷新都不再自动发旧 key（settings 扣住 + llm 层 `resolveDiscoveryTarget` 归属校验双层，探针 A 两路 discoverCalls=0），私密+无本地 settings 可挂载（llm `cachedModels` 读不抛 + settings 两处 try/catch）。build 整图指纹、smoke 先 build、TS diagnostics、E2E 14 步含 settings/tasks/私密文案、无 Chromium 默认红、热区 R4 六类全抓、writePause 等值守卫、providers redirect/指纹/未来时间/可取消——六条里四条基本落地。

封顶原因三件：①条件 5 基本没做——settings 供应商区只留「抽取边界标记」注释，1261→1397 行反涨，connect 仍 1470 行手写 prim-field、mountField 0 处；②key 绑定还有变体洞：typed key 防抖窗口内改 base 地址即自动发往新 origin、在途发现清 key/改地址不取消且旧结果渲染并覆写模型名；③假绿口径残差：子模块仍裸名 URL（整图指纹只换入口名，挡不住子模块 HTTP 缓存配新入口）、`SA_SMOKE_NO_BUILD=1` 陈旧 dist 照绿与注释「陈旧照样红」不符、坏 import 过 build+smoke。9.5 要求零假绿，这几账未清。

## 分数表（工程席，R4 → R5）

| # | 组件 | R4 | R5 | 变化依据 |
|---|---|---|---|---|
| C01 | 主题 token + base | 9.3 | **9.3** | 未动。仍扣 `*` 藏滚动条、`:focus{outline:none}` 依赖 focus-visible |
| C02 | AppShell/路由/store + 装配 | 9.2 | **9.3** | writePause 等值守卫落地（同内容不再恒通知）、llmSavedConfigured/privateMode 状态分开透传、modeBar 私密文案不假报。扣：force flush 生产调用方不传 relatedTarget，异步 force 仍同步 deliver（探针实证，click 竞态只护了构造形态）、装配层未瘦 |
| C03 | 首页 | 9.1 | **9.2** | 私密+已配置文案真状态（卡/气泡/引导三处）。扣：问候时钟组件内算、签名外跨小时陈旧未解 |
| C04 | 聊天流 | 9.2 | **9.3** | 私密已配置引导/回执不说还没接、规则与抽取候选归一去重。扣：777 行、组件直挂逐 token |
| C05 | 消息气泡 | 9.1 | **9.1** | 未动 |
| C06 | 输入栏 | 9.2 | **9.2** | 未动 |
| C07 | 记忆面板 | 9.0 | **9.0** | 未动。扣 update 全量查库 |
| C08 | 记忆条目 | 9.1 | **9.1** | 未动 |
| C09 | 记忆健康度 | 9.1 | **9.1** | 未动 |
| C10 | 日程/任务 | 9.0 | **9.0** | 组件未动（893 行未拆）；E2E 已进日程屏是门禁进步，不记组件分 |
| C11 | 设置/BYOK | 8.6 | **9.0** | P1×2 主路径真修、key 切家作废、discovery AbortController 接切家/销毁（探针 G destroy 真 abort）、保存/测试路径 origin 换绑拒绝。扣：1397 行全仓第二大且供应商区未拆（只有边界标记注释）、typed key 改 base 自动外发变体、在途旧结果渲染覆写、孤儿 key（有 key 无 base）留空保存可换绑新 origin、缓存列表展示不验 key 指纹、storageParts 直读他键未改 |
| C12 | 状态体系 | 9.2 | **9.2** | 未动。扣 error 洪泛仍丢（有计数）、全局单例无 teardown |
| C13 | 动画转场 | 9.2 | **9.2** | 未动。组件 @keyframes 0、motion 26 单份维持 |
| C14 | 基础件与图标 | 9.3 | **9.3** | 未动。扣 className 任意合法类名注入、含 `:` 的 dataValue/id 静默丢弃 |
| C15 | 连接中心 | 9.0 | **9.0** | 未动：1470 行全仓最大、手写 prim-field markup、mountField 仍 0 处、状态翻转整区重建 |
| C16 | 贴身秘书 | 9.1 | **9.1** | 未动。扣 1060 行、回调引用变化即全量重建（直挂场景） |

整体 9.2 按六维：组件边界 9.0（上帝组件 settings/connect/secretary 合计 3927 行，settings 反涨）、状态管理 9.3（saved/effective 分开、writePause 守卫）、性能 9.2、健壮性 9.2（P1 主路径清零，绑定变体+body 挂起残）、契约纪律 9.3（整图指纹/diagnostics/E2E 红门禁；子模块裸名与 NO_BUILD 口径破）、可维护 9.3（503 测+E2E 14 步+smoke build-first；坏 import 不设防封顶）。

## R4 冲 9.5 条件六条逐项判定

| # | 条件 | 判定 | 证据 |
|---|---|---|---|
| 1 | 修 P1×2 并补测（跨供应商不复用已存 key、私密态 settings 可挂载） | **基本真修** | 探针 A：已存 MiniMax 点 OpenRouter + 手动刷新，discoverCalls 均 0；llm 层显式 key=已存 key 且 origin 不同抛 key-mismatch、换家无 key 时 keyWithheld 明说；typed key 切家作废有仓内测。私密挂载：cachedModels 读不抛+settings 兜底，仓内 dom-r4n 私密挂载/关私密恢复测。残变体见新抓 P2-1/2/3 |
| 2 | build 整图指纹、smoke 前 build、TS diagnostics 失败即失败 | **基本真修** | /tmp 副本探针：子模块真代码改动→入口 app.7d4692f3→app.055b55f9、index 必变；语法错误 build exit 1 且 dist 未被删（预转译在 rm 之前）；smoke 默认先 build。残：子模块 URL 仍裸名（P2-5）、SA_SMOKE_NO_BUILD 陈旧照绿（P2-6）、坏 import 过 build+smoke（P2-7） |
| 3 | E2E settings/tasks 入步；无 Chromium 红或 CI 保障 | **真修**（默认口径） | 自跑 E2E 14 步含日程屏、设置屏+表单顺序、私密态文案、关私密恢复；`CHROME=/nonexistent` 探针 e2e-gate exit 1 明说。残：仓内仍无 CI workflow（靠默认红满足条件二选一）；`SA_E2E_ALLOW_SKIP=1` 显式逃逸仍绿但日志明说未验，可接受；私密冷启动重挂载进 settings 未进 E2E（现为进屏后开私密），靠单测兜 |
| 4 | 热区补六类或口径诚实；force flush 护 click 竞态 | **部分** | 热区 R4 六类探针 6/6 全抓，checked 235→239，审计头注释明说静态声明层下限。残：新构造漏 15 类（P2-4）；force 只在调用方传 relatedTarget/screenEl 时延帧，生产四处 force 调用（refreshHost/refreshSecretaryPerms/drain/clear）都不传，探针生产形态 force 同步 deliver=true——异步刷新撞上正点按钮仍可吞 click，仓内测只测了构造形态 |
| 5 | settings 供应商区拆独立模块、connect mountField、writePause 等值守卫 | **未做**（仅 writePause 真修） | settings 供应商区只有 369 行「抽取边界标记」注释，文件 1261→1397 行；connect mountField 0 处、prim-field 手写 markup 照旧、1470 行未动。writePause 等值守卫真落地（assembly JSON 比对+store Object.is 判变） |
| 6 | providers 接线硬化（redirect/缓存绑指纹/fetchedAt 钳未来/discovery 可取消） | **基本真修** | 探针 fetch opts redirect:'error'+credentials:'omit'；新鲜缓存须 keyFp 一致、换 key 重拉；fetchedAt 未来 isCacheFresh=false、sanitize 超 +5min 丢弃；AbortSignal 接切家/销毁/超时。残：响应 body 挂起时 timeout/abort 失效（P2-8）、缓存展示路径不验指纹（P2-9） |

## 本波新抓

- **P2-1 typed key 改 base 自动外发**：选 MiniMax 填 key（防抖 900ms 内）把 base 改成 `https://evil.example/v1`，探针实证自动 discovery 以 typed key 请求新 origin、providerId 仍 minimax-cn。typed key 只绑 providerId 不绑 base origin，llm 层对新填 key 一律放行。用户自改地址有自担成分，但粘贴错误/剪贴板污染下是真外发；修法：防抖触发时校验 base origin 与选供应商时一致，改地址作废自动发现（手动刷新/保存才算当场意志）。
- **P2-2 在途发现不随清 key/改地址取消，旧结果渲染覆写**：探针 C——发现 在途时清空 key+改 base，signal 未 abort；旧结果回来照常渲染列表并把模型名覆写为 stale-model-1。cancelDiscovery 只接切供应商/销毁，base/key input 不接。用户随后保存可能把 A 家模型名配 B 家地址。
- **P2-3 孤儿 key 留空保存换绑**：已存 cfg 有 key 无 base（部分配置/迁移残态）时，填新 origin+模型、key 留空点保存，探针实证旧 key 被绑到新 origin 落盘。validate 的换绑拒绝要求 snapshot.base 非空才触发；llm discovery 层同状态会抛 key-mismatch，settings 保存层不一致。
- **P2-4 热区审计新漏 15 类**：探针新构造中 `scale:.5` 独立属性、`zoom:.5`、`transform:scaleY(.5)`、`matrix(.5,…)`、`height:min(20px,44px)`、`clamp(20px,…)`、`min-height:var(--tap-small)`（`--tap` 前缀误判 44）、`width:calc(var(--tap) - 24px)`、`height:20pt`、`height:2vh`、`:where(button){height:20px}`、`*`、`@layer` 内缩小、后代属性选择器 `[data-act]` 全漏；allowlist markup 对账漏多行 `el('button',\n'sec-chip')` 与同行注释含 companion 词（`// prim-btn`）两种。239 checked 是下限，口径文案已诚实，但 `--tap-small` 前缀误判是真 bug 级。
- **P2-5 整图指纹挡不住子模块缓存**：改子模块只换入口名，`dist/components/settings.js` 等 44 个子模块 URL 裸名不变；新 index→新入口→import 裸名子模块，HTTP/WebView 缓存可配旧子模块。build 注释「缓存不会拿旧子模块配新入口」不成立（Capacitor 本地包风险低，网页/dev 形态真实）。真解是子模块 hash 改名+import 改写，或 import 带 `?v=graphHash`。
- **P2-6 SA_SMOKE_NO_BUILD 口径假绿**：/tmp 副本探针 src 改了未 build，`SA_SMOKE_NO_BUILD=1` smoke PASS（指纹自洽≠与 src 一致），与 smoke 注释「陈旧/被改产物照样红」矛盾。默认路径先 build 没问题，但逃逸口注释是假话，要么删逃逸要么改注释明说不验新鲜度。
- **P2-7 坏 import 过 build+smoke**：组件加 `import {nope} from './does-not-exist.js'`，build exit 0、smoke exit 0（TS transpile 只查语法不查模块解析，smoke 不对账 import 目标）。E2E 能兜已覆盖屏的图，懒加载分支/未覆盖动态 import 兜不住。修法：smoke 扫 dist import 相对目标存在性，成本低。
- **P2-8 providers body 挂起 timeout/abort 失效**：探针 fetch 已返回 headers、res.json() 永挂时，timeoutMs=300 与外部 AbortSignal 都不生效（timer 与 onAbort 在 finally 里随 headers 返回即清），discovery 永久 pending、刷新钮恒 disabled。llm 聊天路径同类需自查。
- **P2-9 缓存展示不验 key 指纹**：showCachedModels/cachedModels 按 provider+base 展示缓存列表，不比 keyFp；换账号/换 key 后进屏先看到旧账号列表（标「缓存列表」），点选+保存可绕过发现直接配错账号模型。新鲜命中路径已绑指纹，展示路径没绑。
- **P2-10 私密同家点击仍发起发现调用**：探针 E 私密+已存 MiniMax 点 MiniMax 钮，settings 以已存 key+远程 base 调 store.discoverModels（真 llm 层拒绝/改走本地，不外发）。生产不漏，但 settings 层不设防、靠下层兜底，且用户看到的是报错而非「私密暂停」明说。

## 实测证据

- `npm test` 自跑整链 exit 0：**503/503 pass、smoke PASS（src 42 files / css links 18 / app.js 103 lines / tap-targets 239 checked / dist 49 files，整图指纹现算一致）、build css 213,644B→bundle.b13bb013.css 161,733B、JS src 1,068,830B→dist 933,848B 入口 app.7d4692f3.js 整图指纹 b0537c41、E2E PASS 14 步真 Chromium**（含日程/设置/私密文案/横屏/控制台零 error）。单测复跑 503/503 确认计数。
- 自写探针（/tmp，未入库）：settings 七例（A 跨家两路 0 调用、B 改 base 外发、C 在途旧结果渲染覆写、D 孤儿 key 换绑、E 私密同家发起、F 缓存展示、G destroy abort）；热区 21 类构造（R4 六类全抓、新漏 15 类、allowlist markup 5 变体抓 3 漏 2）；providers body 挂起双例+redirect opts+fetchedAt+4min 钳新鲜；router force 生产形态同步 deliver；/tmp 副本 build 四例（子模块改入口变、NO_BUILD 陈旧绿、语法错 exit 1 且 dist 保留、坏 import 双绿）；e2e-gate 无 Chromium exit 1。
- 量化：connect/settings/secretary 1470/1397/1060 行；组件 @keyframes 0、motion 26；connect mountField 0 处；dist 子模块裸名照旧。

## 冲 9.5 条件

1. 条件 5 真做：settings 供应商区按已有边界标记拆独立模块（discovery 状态机可单测、文件回落千行内）、connect 表单改 mountField；上帝组件不拆，边界维封顶 9.0。
2. key 绑定补变体：typed key 绑 base origin（改地址作废自动发现）、base/key 编辑取消在途发现且旧结果不渲染不覆写、孤儿 key 留空保存拒绝换绑、私密态 settings 层直接明说不发起。
3. 假绿口径清零：子模块 import 带版本（hash 改名或 `?v=`）、SA_SMOKE_NO_BUILD 删或注释改诚实、smoke 对账 dist import 目标存在性。
4. 热区再扩：scale/zoom/scaleY/matrix/min/clamp/pt/vh/:where/@layer/后代属性选择器，修 `--tap*` 前缀误判，allowlist 对账跨行+注释不算 companion；或口径文案再收窄并真渲染量测兜底入 E2E。
5. force flush 生产形态护 click：assembly force 调用传 relatedTarget/screenEl，或 router 对 force 默认延一帧（数据延一帧不丢）；仓内测补生产形态断言。
6. providers 收尾：body 读取纳入 timeout/abort、缓存展示路径绑 keyFp（或明说旧账号列表）、E2E 补私密冷启动进 settings 步。

当前 9.2 是「P1 主路径清零、门禁真硬化、但拆分欠账+绑定变体+口径残差」的分数：进步扎实，9.5 的零假绿还差上面六条，尤其第 1、3 条是结构账不是补丁账。
