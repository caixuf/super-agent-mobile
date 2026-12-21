# super-agent-mobile 前端工程席独立复评 R4（换人）

- 评审对象：`027983f`（`git log` 核实），仓 `~/workspace/projects/super-agent-mobile`
- 对照：R3 工程席 9.0，`report/review-r3/fe-engineering.md` 复评门槛六条
- 方法：逐条核代码、自跑 `npm test` 整链（含 smoke + e2e-gate 真 Chromium）、自写探针（secretary/connect identity、N3 变体、热区构造 21 类、toast 洪泛、providers 分类/缓存、settings 跨供应商 key/私密挂载、modeBar 重渲、typescript 语义、dist import 对账）不采信自报。只读代码，只写本报告。

## 结论

**整体工程分：9.1 / 10（R3 9.0，+0.1），未达 9.5 线。16 组件无一达 9.5，最高 C01/C14 9.3。**

R3 六条门槛大部分真落地：secretary 签名假绿根治、connect 分区签名、热区 R3 构造 7 类全抓（40→235 checked）、toast error 优先级+丢弃计数、keyframes 组件内 19→0、日期/问候单份、build 体积口径修正+入口 hash、E2E 进 `npm test` 并真跑 9 步。但本波新模块 providers/settings 供应商区带进两条 P1，把进步基本抵消：

1. **P1 跨供应商自动发旧 key**：已存 OpenAI key 时点「OpenRouter」供应商钮，探针实证 discovery 以旧 key 请求 `https://openrouter.ai/api/v1`——未保存、未确认，仅点击即把 A 家凭据发给 B 家。
2. **P1 私密模式 settings 挂载抛错**：私密开+无本地端点时，挂载期 `showCachedModels()` 调 `llm.cachedModels()`，后者经 `resolveDiscoveryTarget` 抛 `private` 且无人捕获，settings 整屏装配失败——恰好把「去设置关私密」的恢复路径堵死（冷启动/重挂载触发）。

另有 build hash 只覆盖入口、子模块全裸奔，smoke 在 build 之前验陈旧 dist，E2E 无 Chromium 时 SKIP 仍绿且 9 步不进 settings/tasks——9.5 的「零假绿」仍差这几账。

## 分数表（工程席，R3 → R4）

| # | 组件 | R3 | R4 | 变化依据 |
|---|---|---|---|---|
| C01 | 主题 token + base | 9.3 | **9.3** | 未动。仍扣 `*` 藏滚动条、`:focus{outline:none}` 依赖 focus-visible |
| C02 | AppShell/路由/store + 装配 | 9.0 | **9.2** | N3 三残洞收口（延帧复查编辑/null 延帧/force 尊重编辑，探针+仓内测）、shell destroy 真拆 DOM、modeBar writePause 段签名守 identity。扣：force 仍绕 click 竞态延帧（探针同步 deliver）、writePause 每 refresh 新对象致 store 恒通知（探针 5/5）、装配层 380+285 行未瘦 |
| C03 | 首页 | 9.0 | **9.1** | greeting 走共享单份。扣：问候时钟仍组件内算、签名外跨小时陈旧未解 |
| C04 | 聊天流 | 9.1 | **9.2** | detailed 分档真接线（import 档 candidate、脚注分档）、dayLabel 共享。扣：744 行、组件直挂逐 token |
| C05 | 消息气泡 | 9.0 | **9.1** | fmtTime 共享、头像/ops 结构。扣：长按真机 shim 测不出 |
| C06 | 输入栏 | 9.2 | **9.2** | 仅 CSS keyframes 收敛。扣同 R3 |
| C07 | 记忆面板 | 8.9 | **9.0** | writePause 原因+恢复路径透传、撤销窗口同源。扣：update 全量查库 |
| C08 | 记忆条目 | 9.0 | **9.1** | UNDO_WINDOW_MS 单源（文案与 timeout 同生成）。扣：render 全量重建 |
| C09 | 记忆健康度 | 9.0 | **9.1** | writePause 分 kind 明说、fmtTime 共享。扣：update 全量重建 |
| C10 | 日程/任务 | 8.9 | **9.0** | keyframes 收 motion。扣：893 行未拆、JS 本波未动 |
| C11 | 设置/BYOK | 8.7 | **8.6** | 主题契约必填真修（无回调禁用明说）；但供应商区带 P1×2（跨家发旧 key、私密挂载抛错）、1019→1261 行全仓第二大、discovery 不可取消/竞态、storageParts 直读他键未改。功能进步被工程账抵消还倒扣 |
| C12 | 状态体系 | 9.1 | **9.2** | toast 优先级（error 不被 info 挤、丢弃计数+warn，探针洪泛 9 error 丢 3 有计数）、error 技术详情折叠。扣：error 洪泛仍丢（明说但丢）、全局单例无 teardown |
| C13 | 动画转场 | 8.8 | **9.2** | 组件 @keyframes 19→0，motion 单份 26 个，组件 animation 全引 m-*（spin×5/rise×5/shimmer×4）。扣：motion 内仍有近义动画并存、JS m-* 引用仍少 |
| C14 | 基础件与图标 | 9.1 | **9.3** | greeting/dayLabel/fmtWhen/fmtTime/UNDO 单份落地，消费者面再扩。扣：className 任意合法类名注入、含 `:` 的 dataValue/id 静默丢弃（R3 残，未动） |
| C15 | 连接中心 | 8.7 | **9.0** | 分区签名真生效（探针 latency 变化 health 重建、header/dispatch/manage identity 不变）、fmtWhen 共享。扣：1470 行全仓最大、手写 prim-field markup 不用 mountField、状态翻转整区重建 |
| C16 | 贴身秘书 | 8.8 | **9.1** | 签名假绿根治（探针同分钟 identity 保持、跨分钟刷新；装配回调稳定故集成态真早退）、日期/问候共享。扣：1060 行、回调引用变化即全量重建（直挂场景） |

整体 9.1 按六维：组件边界 9.0（共享层再收敛，上帝组件 settings/connect/secretary 合计 3791 行未拆）、状态管理 9.2、性能 9.1（分区/签名/modeBar 签名真生效，writePause 通知 churn 拉低）、健壮性 9.0（新 P1×2）、契约纪律 9.2（keyframes/日期/主题守约，build hash 口径破）、可维护 9.1（487 测+E2E 门禁，skip-green 与覆盖盲区封顶）。

## R3 复评门槛六条逐项判定

| # | 门槛 | 判定 | 证据 |
|---|---|---|---|
| 1 | secretary 签名假绿+identity 测；connect 分区签名 | **真修** | secretarySig 先把 now 降分钟再 stringify；探针同分钟同数据 hero identity 不变、跨分钟重建；仓内 dom-r3j 有断言。connect 每区 HTML 串作签名，探针 latency 10→11 仅 health 重建，header/dispatch/末钮 identity 不变；banner 插入时 header 因文案变化重建属正当。残：secretary 回调引用变即重建（装配层回调稳定，集成态不触发） |
| 2 | N3 残洞：延帧复查/null 延帧/force 尊重编辑 | **基本真修** | 三项均落地+仓内测；探针双 flush 延帧只 deliver 一次（签名去重）。残洞：force+relatedTarget 在屏内仍同步 deliver（探针实证）——refreshHost/refreshSecretaryPerms 的 force 若撞上用户正点屏内按钮，click 仍可能被重渲染吞；编辑保护只护输入框不护 click |
| 3 | 热区扩审后代/修饰/media/width；toast error 不静默丢 | **基本真修** | R3 构造 7 类探针复测 7/7 全抓，checked 40→235。toast 优先级+计数+warn，探针 6 info 后 error 挤 info 上屏（仓内测）、9 error 洪泛丢 3 条有计数。残：新构造仍漏 6 类（见新抓 P2-3）；error 洪泛仍丢只是不再静默 |
| 4 | keyframes 收 motion、日期共享、connect mountField、上帝组件拆一刀 | **部分** | keyframes 组件内 0、motion 26 单份；greeting/dayLabel/fmtWhen/fmtTime 定义各 1（primitives），home 薄包装、secretary re-export。未做：connect 仍手写 prim-field markup（4 处）；上帝组件没拆反涨：connect 1459→1470、settings 1019→1261、secretary 1073→1060 |
| 5 | 构建体积口径/hash/smoke 扩查 dist modules | **部分** | 日志口径真修：JS 全量含 modules 按字节报（src 1,040,537B→dist 914,008B，-12.2% typescript 去注释，明说未做变量改名）；bundle/app 入口内容 hash+smoke 校验指纹一致；smoke dist 扩查全 JS（49 files）。残：hash 只覆盖 2 个入口，44 个子模块裸名（见 P2-1）；smoke 在 build 前跑、验的是上次产物（P2-2） |
| 6 | E2E 进门禁；settings onThemeChange 必填 | **部分** | `npm test` = 单测+smoke+e2e-gate，自跑真 Chromium 9 步 PASS、截图隔离 /tmp；主题无回调禁用明说探针通过。残：无 Chromium 时 e2e-gate SKIP 以 0 退出（日志明说但门禁绿）、仓内无 CI workflow 保证有浏览器；E2E 9 步不进 settings/tasks 屏——本波 P1 恰在盲区 |

## 本波新抓

- **P1-1 跨供应商自动发旧 key**：settings 点供应商钮即 `currentKeyForDiscovery()` 取已存 key（不分属哪家）自动 discovery。探针：已存 OpenAI 配置点 OpenRouter，discovery 调用 `{providerId:'openrouter', base:'https://openrouter.ai/api/v1', key:'<已存 OpenAI key>'}`。llm 层 `resolveDiscoveryTarget` 对显式传入 key 也不校验与 provider 归属。修法：仅当 pending provider 与已存 providerId/base 同源才复用已存 key，跨家必须等用户粘新 key；typed key 同理，切换供应商应作废自动发现。
- **P1-2 私密模式 settings 挂载抛错**：`mountSettings` 挂载期无条件 `showCachedModels()`→`store.cachedModels()`→真实 llm `resolveDiscoveryTarget` 在 privateMode+无 localBase 时抛 DiscoveryError，无 try/catch。探针以同语义 fake 复现挂载抛错。后果：开私密后冷启动进「我的」装配失败走错误占位，关私密的入口本身不可达。修法：cachedModels 读路径不应抛（返回 null+原因）或 showCachedModels 捕获明说；补私密态 mount DOM 测+E2E 进 settings 步。
- **P2-1 hash 子模块错位**：dist 仅 `bundle.<hash>.css`+`app.<hash>.js` 带指纹，其 import 的 `./app/assembly.js`、`./components/*.js`、`./modules/*.js` 共 44 个 JS 全裸名；只改子模块时 index 与 app 名都不变，Web/WebView 缓存可长期吃旧子模块配新入口（Capacitor 本地包风险低，网页/dev 形态真实）。smoke 只验两入口指纹自洽，不验子模块与 src 一致。
- **P2-2 smoke 验陈旧 dist + 整链不 hermetic**：`npm test` 顺序单测→smoke→e2e-gate(build)，smoke 查的 dist 是上一次 build 产物，src 改了而 dist 陈旧时 smoke 照绿（指纹自洽≠与 src 一致）；无 Chromium 时 e2e SKIP 不 build，陈旧 dist 永不刷新。本席首跑整链还撞上并行 build 中途改 dist 致 smoke 红、复跑绿——门禁对共享 dist 状态敏感。修法：smoke 前先 build 或比对 bundle/app 指纹与 src 现算值。
- **P2-3 热区审计新漏 6 类**：探针 21 类构造中 R3 七类全抓，但 `max-height:20px`、`transform:scale(.5)`、元素/属性/id 选择器（`button{height:20px}` checked=0）、`@supports` 内缩小、allowlist 类转可点（`.sec-chip{cursor:pointer;height:20px}` 免检）、`width:calc(var(--tap)/2)` 仍漏。235 checked 是下限保证，口径文案应收窄或再扩审；allowlist 至少应与 markup 可点性对账。
- **P2-4 typescript 去注释语义风险**：build 不查 transpile diagnostics——探针语法错误文件仍产出 output 且 build 会报 ok，smoke 不 parse dist JS，懒加载屏的坏 JS 要等用户点进去才爆；未用具名 import 被 TS elide（当前 dist 与 src import 对账全一致，无现行受害者，但「只为副作用的具名 import」未来会被静默删）。修法：`reportDiagnostics:true` 有 diag 即 build 失败。
- **P2-5 providers/settings 工程尾巴**：①发现请求 redirect 默认 follow，Anthropic `x-api-key` 自定义头在跨源重定向时浏览器不剥（Authorization 会剥），自定义 base 可把 key 带去重定向目标，应 `redirect:'error'`；②缓存不绑 key/账号且新鲜期不验 key，换账号同供应商 24h 内吃旧列表、错 key 也显示「列表已出现」；③`fetchedAt` 未来时间恒新鲜（探针 +10 年仍 fresh），sanitize 不钳；④discovery 无 AbortController 接 destroy/切供应商，旧结果靠 seq 挡但切到无 key 供应商时在途结果仍渲染到新供应商下；⑤模型列表上限 500 钮全渲染、监听挂组件级 signal 累积不释放；⑥`modelsUrl` 对带 query 的 base 拼出 `?key=abc/v1/models`（真实 llm 路径 normalized 剥 query 兜底，纯发现直调无兜底）。
- **P2-6 modeBar/writePause 通知 churn**：`refreshEnv` 每轮新建 writePause 对象，store 按引用判变恒通知（探针同内容 5 次通知 5 次），连带 shell render+router notify；modeBar 本体有签名守 identity 不重建 DOM，故只是浪费不是错。embed/counts 已有等值守卫，writePause 应同待遇。embed 轮询期 800ms 一轮。
- **P2-7 E2E 覆盖盲区**：9 步覆盖 home/chat/memory/nova/secretary/connect，不进 tasks/settings；settings 本波 +268 行供应商区零真渲染覆盖，P1-2 这类挂载抛错 E2E 抓不到。加 settings/tasks 步成本低。

providers 本体质量（除上）：分类探针 401/402/429/404/500/400/empty/bad-shape/network/html200 全部 kind 正确且错误文案不漏 key（scrub 生效）；parse 上限 500、缓存上限 8 条×200 模型、sanitize 只留 id/时间/身份不带 key、pickDefaultModel mini 不误伤 MiniMax、v4 base 拼 `/models` 正确——纯逻辑层扎实，问题在接线层（settings/llm 归属校验与读路径抛错）。

装配 detailed 分档探针：`extractByRulesDetailed` 三例——原话 chat-rule、转发/他说 import、无关句不抽，分档正确；chat-stream 与 assembly fallback 两路均按 source admit。残：assembly 在 ctx 两者皆缺时 detailed=null 静默无抽取（生产 app.js 传 detailed，不触发）。

## 实测证据

- `npm test` 自跑整链：首跑 487/487 单测过、smoke 因并行 build 改 dist 中途红（见 P2-2）；复跑 **exit 0：487/487 pass、smoke PASS（src 42 files / css links 18 / app.js 103 lines / tap-targets 235 checked / dist 49 files）、build css 212,064B→bundle.2530a245.css 160,806B（gzip 25,856B）、JS src 1,040,537B（modules 573,097 / components 392,282 / app 48,711 / top 26,447）→dist 914,008B、E2E PASS 9 步真 Chromium**。
- 自写探针（/tmp，未入库）：secretary identity 双例、connect 分区三例、N3 四变体、热区构造 21 类、toast 9 error 洪泛、providers 分类 10 例+缓存/URL/pick、settings 跨供应商 key+私密挂载、modeBar identity+通知计数、typescript diagnostics/elide、dist-src import 全量对账（46 JS 一致）、extraction 分档三例。结果逐条写入上表。
- 量化：组件 @keyframes 19→0（motion 26）；日期/问候函数定义各 2→1；connect/settings/secretary 行数 1470/1261/1060；dist 61 文件 40.4MB（含 24MB 模型+vendor）。

## 冲 9.5 条件

1. 修 P1×2 并补测：跨供应商不复用已存 key（归属校验进 llm 层+DOM 测断言 discovery 不被调用）、私密态 settings 可挂载（cachedModels 读不抛+私密 mount 测）。
2. build：子模块 hash 或整图指纹（改子模块 index 必变）、smoke 前 build 或指纹与 src 现算比对、transpile diagnostics 失败即 build 失败。
3. E2E：settings/tasks 入步；无 Chromium 时门禁应红或 CI 明确保障浏览器（仓内加 workflow），SKIP-green 不算门禁。
4. 热区审计补 max-height/transform/元素选择器/@supports/allowlist 对账，或口径文案改诚实下限；force flush 护 click 竞态。
5. 上帝组件至少 settings 供应商区拆出独立模块（discovery 状态机可单测）、connect 表单改 mountField；writePause 等值守卫。
6. providers 接线硬化：redirect:'error'、缓存绑 key 指纹或新鲜期仍验活口径明说、fetchedAt 钳未来、discovery 可取消。

当前 9.1 是「R3 账基本真还、新功能接线带新 P1」的分数：签名/分区/审计/收敛/E2E 的进步扎实，但 9.5 要求零假绿零 P1——跨家发 key 与私密堵恢复路径不修，分数封顶在此。
