# super-agent-mobile 前端工程席独立复评 R3（换人）

- 评审对象：`2658aa0`（`git log` 核实），仓 `~/workspace/projects/super-agent-mobile`
- 对照：R2 工程席 8.6，`report/review-r2/fe-engineering.md` M1–M16 + N1–N4
- 方法：逐条核代码真伪、自跑 `npm test` + `npm run build`、自写探针（update-router/primitives/settings/双挂载/浅比较/destroy/toast/热区审计）不采信自报。只读代码，只写本报告。E2E 未重跑（覆写截图且不在 npm test 内），其结论不作本席证据。

## 结论

**整体工程分：9.0 / 10（R2 8.6，+0.4），未达 9.5 线。16 组件无一达 9.5，最高 C01 9.3。**

这一轮是真收敛不是糊弄：N1 清痕 P0 真接线、M4 图标/el/segmented/field/toast/confirm 大面积收敛到单实现、M5 全 14 组件 mount 测试 + 三条核心链路 DOM 测、M12 uid、M14 白名单基本落地。但 9.5 还差三类账：

1. **浅比较有一处假绿**：secretary 的 update 签名因 `Date.toJSON` 先于 replacer 执行，`now` 恒为毫秒字符串，签名永远不同——每次 update 全量重建（探针实证）。声称的「浅比较早退」对秘书屏不成立。
2. **审计/守门仍有假阴性**：热区审计对我构造的 7 类违规只抓 1 类；CSS bundle 无 hash、JS 仍未压缩且 build 日志把 JS 体积少报一半以上。
3. **上帝组件与重复尾巴未清**：connect 1459 行 / secretary 1073 / settings 1019；组件内 @keyframes 仍 19 个（spin/shimmer/rise 多份同义）；greetingForHour/dayLabel/fmtWhen/fmtTime 仍双份；motion m-* 仍只有 app-shell 用。

无新的静默降级 P0（N1 已根治）；新抓最重的是 secretary 签名假绿（P1，性能/焦点）与 settings 无回调时主题 UI 与 body 静默不一致（P2，集成态有回调不触发）。

## 分数表（工程席，R2 → R3）

| # | 组件 | R2 | R3 | 变化依据 |
|---|---|---|---|---|
| C01 | 主题 token + base | 9.3 | **9.3** | 本体基本未改；硬编码色零命中、组件 CSS 零 data-theme 分支保持。仍扣 `*` 藏滚动条、`:focus{outline:none}` 依赖 focus-visible |
| C02 | AppShell/路由/store + 装配 | 8.6 | **9.0** | N1 清痕真接线、N2 切入签名比对、N3 relatedTarget 延帧、counts 单源。扣：装配层 832→988 行（清痕编排长在 assembly）、N3 三个残洞（见下）、shell destroy 留 DOM |
| C03 | 首页 | 8.6 | **9.0** | 图标/el 走 primitives、浅比较探针通过（稳定回调+克隆 counts 均早退）。扣：无回调时默认 noop 每 normalize 新建致恒脏、greetingForHour 与 secretary 双份、问候语跨小时不刷新（N2 残） |
| C04 | 聊天流 | 8.9 | **9.1** | 图标走注册表、停止生成/离线有 DOM 测。扣：组件直挂仍逐 token（合并在装配层）、679 行 |
| C05 | 消息气泡 | 8.8 | **9.0** | 图标收编、mount/destroy 有测。扣：长按/复制真机行为 shim 测不出 |
| C06 | 输入栏 | 9.1 | **9.2** | 菜单方向键补齐、autosize 缓存 lineHeight、uid 随机后缀双挂载不撞。扣：destroy 后行为无全链路测、ResizeObserver shim 缺席未覆盖 |
| C07 | 记忆面板 | 8.5 | **8.9** | segmented/field/toast 全走共享、uid 前缀、update 不全量重建（探针 seg 按钮 identity 保持）、记住→面板→召回+候选审批 DOM 测。扣：update 仍 refresh 全量查库、456 行内含健康卡装配 |
| C08 | 记忆条目 | 8.7 | **9.0** | el/confirm 走共享、isDoc 单源（isDocItem 导出复用）、冒烟测。扣：render 全量重建 |
| C09 | 记忆健康度 | 8.8 | **9.0** | fmtBytes 单源、el 共享、冒烟测。扣：update 全量重建 |
| C10 | 日程/任务 | 8.5 | **8.9** | counts/dueAt/假种子改引 counts.js 单源、timer 全清理（feedback/host/undo destroy 都 clear）、浅比较探针通过、uid 测。扣：893 行、dayLabel/fmtWhen 与 secretary 双份 |
| C11 | 设置/BYOK | 8.3 | **8.7** | 主题单写权（集成态）、field/confirm/fmtBytes 共享、BYOK 保存 DOM 测、uid。扣：1019 行上帝组件、无 onThemeChange 时点主题只改本屏 UI 文案说「当前：深空」而 body 不变（探针实证，静默不一致）、storageParts 仍直读 sa_mem_v1/sa_chat_v1 长度 |
| C12 | 状态体系 | 9.0 | **9.1** | offline banner 死代码已删、inlineConfirm 单份被 panel/item/settings 复用、toast 上限。扣：toast 队列满静默丢弃（探针：连发 8 条只留 6 条，2 条无声消失，error 也可能被丢）、destroy 语义弱（全局单例无 teardown） |
| C13 | 动画转场 | 8.7 | **8.8** | 无实质变化。组件 @keyframes 40→38（motion 19 + 组件 19），spin 有 composer/prim/tasks/m 四份同义、rise home/sec/tasks 三份逐字相同、shimmer 多份；m-* JS 引用仍仅 app-shell 两处 |
| C14 | 基础件与图标 | 8.6 | **9.1** | 注册表成唯一图标真源（sprite 30 symbol 全删）、el/iconEl/fmtBytes/mountField/mountSegmented 单实现、消费者 3→13/14、白名单落地、segmented update 保焦点。扣：className 仍可注入任意合法类名（探针 `is-hidden prim-btn--danger` 原样进 class）、chip dataValue/button id 含 `:` 被静默丢弃（功能性数据丢失无警告） |
| C15 | 连接中心 | 8.4 | **8.7** | EXTRA_ICONS 收编、uid、浅比较（同数据早退）、mount 测。扣：1459 行全仓最大、任一数据变化（如 latencyMs 10→11）全量 innerHTML 重建（探针按钮 identity 丢失，靠 focus-key 恢复兜底）、与 settings 仍两套表单（connect 手写 prim-field markup 不用 mountField） |
| C16 | 贴身秘书 | 8.5 | **8.8** | 图标/el 共享、uid、N4 updatedAt 取真源、假零修。扣：**浅比较签名假绿**（now 恒脏，每次 update 全量重建，探针+签名复刻双证）、1073 行、greetingForHour/dayLabel/fmtTime 双份 |

整体 9.0 按六维：组件边界 8.8（共享层真收敛，上帝组件未拆）、状态管理 9.0（needYou/counts 单源、清痕真接线；home 时钟陈旧）、性能 8.7（路由签名+多数组件早退，secretary 假绿+connect 全量重建拉低）、健壮性 9.1（最强项保持，无新 P0）、契约纪律 9.0（主题/图标/uid 守约，motion/keyframes 仍破）、可维护 8.8（全组件 DOM 测网建成，shim 保真度与 E2E 不进门禁封顶）。

## M1–M16 + N1–N4 逐条判定

| # | 判定 | 证据（自查/探针） |
|---|---|---|
| M1 装配瘦身 | **部分** | app.js 101 行守 <120；但装配层总量 988 行 > R2 的 832（assembly 363 行含清痕编排）。counts 公式已单源（tasks 改引 counts.js，LEGACY_SEEDS/dueAt 双份消除）是真进步；props 映射仍在装配层 285 行。拆分有价值，瘦身未发生 |
| M2 CSS 确定性 | **真修保持** | 18 条静态 link 顺序不变，smoke 守序。dist 改 bundle 单文件（见 M15） |
| M3 选择性更新 | **真修，有洞** | 路由签名/标脏/编辑延后保持。洞：secretary 组件内浅比较假绿（新抓 P1-1）；home 问候语时钟不在 props 签名内跨小时陈旧；force flush 绕过编辑保护（探针：editing=true 时 flushRoute force 直接 deliver，refreshHost/refreshSecretaryPerms/drain 都走 force，用户在秘书/连接屏编辑时可能被冲） |
| M4 共享层单份 | **基本真修** | 量化见下节。残：keyframes 19 个组件内、greeting/dayLabel/fmtWhen/fmtTime 双份、connect 手写 field markup、home/secretary/tasks 各留 ICON_ALIAS+icon 包装（薄包装可接受）、motion m-* 仅壳用 |
| M5 DOM 测试 | **基本真修** | dom 三文件 31 条 + app-assembly 16 条；14/14 组件有 mount（R2 仅 4 个），记住→面板→召回/候选审批/BYOK 保存三链路 DOM 级真走。残：E2E 仍不进 npm test（smoke 明说运行条件，诚实但门禁缺真渲染）；dom-shim 保真度封顶（见新抓） |
| M6 needYou 口径 | **真修** | counts.js 唯一公式且 tasks 侧改引用，双份实现消除 |
| M7 主题写权 | **真修（集成态）** | settings.js 内 `dataset.theme` 写已清零（全仓组件层 0 处，唯一写在 app.js applyTheme）；探针：有回调时点击只抛 onThemeChange('nova')、update 回填不回声。残：无回调直挂时 UI 自称已切深空而 body 不变——契约应明说 onThemeChange 必填或无回调时禁用主题钮，不许静默不一致 |
| M8 键归属 | **基本真修** | 私密/清痕全经回调+后端。残：settings storageParts 直读他键长度（低危，R2 已记） |
| M9 键盘死区 | **真修** | 壳 tab/菜单 + composer 菜单方向键补齐，均有测 |
| M10 流式合并 | **真修保持** | rAF 合帧+aria-live 切换保持。组件直挂逐 token 仍在（harness 场景） |
| M11 生产探针 | **真修保持** | `__sa` 已删 smoke 守，仅 `__saBooted` 布尔 |
| M12 固定 id | **真修** | 探针双挂载 panel/secretary/settings/connect/composer 均零重复 id（uid 序号/随机后缀）；组件内固定 id 赋值 6→0。app-shell tab id 仍固定 `tab-<route>`，双壳挂载会撞（单壳产品形态可接受，记残差） |
| M13 热区 | **部分，审计假阴性** | 审计扩到全组件基类扫描、smoke 守门、40 个可点基类 checked。但探针构造 7 类违规（后代覆盖缩小、修饰类缩小、width 20px、未知尾缀 button 类、padding 12px+小字号、min-height 达标但 height 20px、@media 内缩小）审计只抓 0 类（另抓了对照的 cursor:pointer 无高度类）。只审单类基类选择器、不审 width/后代/修饰/media，40 checked 不是「全部可点元素 ≥44」 |
| M14 白名单 | **基本真修** | 探针：size/stroke 数值钳制、variant/type/tone 枚举回退、id/data-action 字符集、class 引号逃逸堵死、未注册图标返回空串。残：className 任意合法类名可注入（非 XSS，是样式越权）；含 `:` 的 dataValue/id 静默丢弃无警告；mountField autocomplete/placeholder 靠 esc（真浏览器安全，shim 序列化不转义故探针里看着像注入，实为 shim 保真问题） |
| M15 构建体积 | **部分** | CSS：18 文件 209,629B → bundle.css 159,264B（-24% 字节口径；build 日志报字符口径 200,226→158,569 -21%），gzip 25,747B；顺序探针：组件标记在 bundle 内单调递增、braces/keyframes/media/calc 计数与源一致，minify 未见语义破坏；无 url() 引用故相对路径风险不存在。残：bundle.css 无内容 hash（WebView/浏览器缓存下发版可能吃旧 CSS，index 也无版本参数）；JS 仍零压缩，且 build 日志只报 components+app+顶层 438,537B，漏报 src/modules 约 511KB——全仓 JS 实为 949,225B，日志口径误导；dist/styles 空目录残留；smoke dist 只查 19 项不查 modules/connect 子模块（靠 cpSync 全量拷贝，探针确认 9 个子模块都在 dist） |
| M16 小项 | **真修** | tasks 三 timer 全清理、toast 上限 3 队列+3 可见、segmented update 保焦点、composer autosize 缓存 lineHeight。残：toast 满队列静默丢（见 C12） |
| N1 清痕 scope | **真修** | props 透传探针级测试在仓内（seen 断言 deepEqual）；assembly scope=all 先失效 chat/connect/sync/memory/llm/secretary/secureStore 内存态→后端全清→flush 复扫，写回检出 verified=false 有对抗测；session/all 无 confirm/非法 scope 均不降级。装配探针链完整，P0 关闭 |
| N2 切入签名 | **基本真修** | flushRoute 不再以 dirty 为门，切入即签名比对，派生快照变化可达。残：home greeting/dateLabel 由组件内时钟算、props 签名不变时跨小时/跨天切入不刷新（探针：同签名 flush 零 update）；secretary 同理靠 now 进签名但其组件签名假绿反而恒刷新（歪打正着，代价是全量重建） |
| N3 focusout 竞态 | **部分** | relatedTarget 在屏内延一帧，仓内有测。探针三残洞：①延帧后用户已重新聚焦输入框，raf 仍无条件 deliver 冲编辑态（deliver 前不复查 isEditing）；②relatedTarget=null（iOS Safari 点按钮不聚焦的常态）时 flushRoute 同步 deliver，assembly 侧 rAF 包裹后仍可能在 mouseup/click 前重渲染；③force flush 完全绕过编辑保护 |
| N4 恒脏签名 | **真修** | notifications.updatedAt 取 sum.updatedAt 真源，有仓内测。但 secretary 组件内签名另有 now 恒脏（新抓 P1-1），路由层去重被组件层全量重建抵消一半 |

## M4 共享收敛量化（ac4820f → 2658aa0，自计）

| 指标 | R2 | R3 |
|---|---|---|
| `function el(` 定义 | 7 文件 | 1 文件（primitives，2 处含导出） |
| `function icon(` 定义 | 6 文件 | 3 文件（primitives 本体 + home/secretary 薄包装） |
| SVG path 数据出现 | 378 处 / 9 文件 | 192 处 / 1 文件（primitives 注册表） |
| index sprite symbol | 30 | 0 |
| primitives 消费者 | 3/14 | 13/14 |
| states 消费者 | 1 | 4（+assembly） |
| 私造 ICONS/EXTRA_ICONS 集 | 8 处 | 0（剩 ICON_ALIAS 别名表 3 处 + ICON_* 常量引用注册表） |
| 组件 @keyframes | 21（CSS 总 40） | 19（CSS 总 38，motion 19） |
| fmtBytes/isDoc 定义 | 各 2 | 各 1 |
| greetingForHour/dayLabel/fmtWhen/fmtTime | 各 2 | 各 2（未动） |
| 组件 JS 总字节 | 365,120 | 368,519（收敛省的被新功能吃掉，净增） |
| addEventListener / removeEventListener | 123 / 21 | 112 / 24（余靠 AbortController/节点销毁） |

结论：图标/el/segmented/field/toast/confirm 五线真收敛，keyframes 与日期/问候工具函数两线未动。

## 本轮新抓

- **P1-1 secretary 浅比较假绿**：`secretarySig` 的 replacer 里 `v instanceof Date` 永假（JSON.stringify 先调 toJSON 把 Date 变字符串），now 按毫秒进签名。探针：同 props spread 后 update 仍全量重建；签名复刻定位到 now 字段。仓内测试未抓到（无 secretary 浅比较 identity 断言）。修法：签名里显式 `now: Math.floor(p.now/60000)` 或 replacer 判 key==='now' 时解析字符串。
- **P2-1 settings 无回调主题静默不一致**：直挂无 onThemeChange 时点「深空」，aria-checked=true、文案「当前：深空」，body[data-theme] 仍 xiaotao。集成态有回调不触发，但组件契约未声明必填。
- **P2-2 热区审计假阴性**：见 M13，7 类构造违规漏 7 类。审计给的是下限保证，报告/注释里「全部可点基类」口径应收窄或扩审（后代/修饰/media/width）。
- **P2-3 build 体积日志误导**：JS 报 438,537B 实为 949,225B（漏 modules）；CSS 报字符数非字节数。体积账要可信先把口径修对。
- **P2-4 bundle 无 hash 缓存风险**：dist/index.html 引 `bundle.css`/`app.js` 均无版本指纹，Web 部署/ WebView 缓存下新 HTML 配旧 CSS/JS 可能错位。Capacitor 本地包风险低，dev/网页形态真实存在。
- **P2-5 shell destroy 留 DOM**：destroy 后 topbar/tabbar 子节点仍在（探针 children 各 1），监听已摘（点击不导航、store 退订生效）。语义应明说「只摘监听不拆 DOM」或补拆。
- **P2-6 toast 静默丢弃**：连发 8 条只保留 6 条（3 可见+3 队列），被挤掉的含 error 时用户无感知。与「不假装」纪律相悖，至少 error 不应被 info 挤掉或丢弃要计数上报。
- **P2-7 dom-shim 保真度封顶**：serialize 不转义属性值（innerHTML 读回与真浏览器不同，esc 类断言在 shim 里不可靠）；focus 不触发旧元素 focusout、无 relatedTarget、click 无 mousedown/up 序列（N3 竞态测不出真时序）；layout 全零、getComputedStyle 固定 24px、matchMedia 恒 false、ResizeObserver/visualViewport 缺席、cancelAnimationFrame 是 noop。31 条 DOM 测的价值在逻辑链路，不在渲染/时序——E2E 不进门禁时这条封顶 9.5。
- **P2-8 connect 全量重建**：latencyMs 变化即整屏 innerHTML 重建（探针 identity 丢失）。有 focus-key 恢复，但滚动/选区/IME 组合态仍靠兜底；1459 行组件值得增量渲染或分区签名。

## 实测证据

- `npm test` 自跑：**424/424 pass**，smoke PASS（src 42 files / css links 18 / app.js 102 lines / tap-targets 40 checked / dist 19 files），exit 0。R2 为 358，+66。
- `npm run build` 自跑：css bundle 18 文件 → bundle.css 159,264B（gzip 25,747B）；dist 60 文件 40.5MB（含 24MB 模型+vendor），去模型/vendor 后 1.43MB / 55 文件；modules/connect 9 子模块确认进 dist。
- 自写探针 3 份（/tmp，未入库）：primitives 注入 5 项、segmented 引号 value、update-router N3 三变体+签名、settings 主题双路径、双挂载 id 五组件、浅比较六组件 identity、shell destroy、toast 8 连发、热区审计构造 CSS、secretary 签名复刻。结果已逐条写入上表。
- 硬编码色：组件 CSS 零命中（仅注释）；data-theme 选择器仅注释。

## 复评门槛（冲 9.5 还差什么）

1. 修 secretary 签名假绿并补 identity 断言测（同 props update 节点不变）；connect 分区签名/增量渲染，latency 类高频字段不触发整屏重建。
2. N3 残洞收口：延帧 deliver 前复查 isEditing、relatedTarget=null 时也延到 click 后、force flush 尊重编辑态（或明说 force 语义并只给非编辑屏）。
3. 热区审计扩审后代/修饰/@media/width，或把口径改诚实；toast error 不被静默丢。
4. keyframes 收敛到 motion 单份（spin/shimmer/rise 去重）、greeting/dayLabel/fmtWhen/fmtTime 收共享、connect 表单改 mountField；上帝组件至少 connect/settings/secretary 拆一刀。
5. 构建：JS 压缩或明说不压缩的体积账（日志口径修正含 modules）、bundle/app.js 内容 hash、smoke 扩查 dist modules。
6. E2E 进常规门禁（或 CI 条件明说并真跑），补 shim 测不出的时序/布局验收；settings onThemeChange 契约必填化。

当前 9.0 是「共享层与测试网真建成、性能与审计仍有假绿」的分数：N1/M4/M5/M12/M14 的进步扎实，但 9.5 要求零假绿——secretary 签名、热区审计、build 体积日志三处口径问题不修，分数封顶在此。
