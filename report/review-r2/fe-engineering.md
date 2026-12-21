# super-agent-mobile 前端工程席独立复评 R2（换人）

- 评审对象：`ac4820f`（`git rev-parse HEAD` 核实），仓 `~/workspace/projects/super-agent-mobile`
- 对照：R1 工程席 8.2，`report/review-r1/fe-engineering.md` M1–M16
- 方法：逐条对 M1–M16 核代码真伪（不看提交信息自述）、读 `src/app/*` 五件新装配模块与被改组件 diff、grep 审计共享层/重复/固定 id/热区、实跑全量测试。只读，未改代码（本报告除外）；E2E 会覆写 `report/integration-20261221` 截图，故未重跑，其 9 步结论不作为本席证据。

## 结论

**整体工程分：8.6 / 10（R1 8.2，+0.4），未达 9.5 线。16 组件无一达 9.5，最高 C01 9.3。**

这一轮真修了装配层三件大事：CSS 确定性（M2）、选择性更新（M3）、needYou 单口径（M6）都是真落地且有测试守门，不是糊弄。但离 9.5 还差两类账：

1. **M4 共享层只迁了壳**：app-shell 接了 primitives/states、toast/confirm/composer 在集成 App 里单份了，这是真进步；但其余组件的私造图标/el/segmented/field/keyframes 基本原样（见下计数），「共享层单份」远未成立。primitives/states/motion/tasks/message-bubble.js 等文件本轮零改动。
2. **新抓一个集成真 bug**：settings「清除全部本机数据」在集成 App 里被降级成只清对话（scope 参数被装配层丢弃，见 N1）。隐私向功能静默降级，按本仓「不假装」纪律这是 P0。

测试数字属实：`npm test` 实跑 **358/358 pass + smoke PASS**（src 42 files、css links 18、app.js 94 lines、dist 36 files），dist 与 src diff 为空。但 358 里前端 DOM 测试只有 9 条、真 mount 的组件只有 4 个（app-shell/composer/states/chat-stream，message-bubble 间接），其余 12 组件仍无 mount/update/destroy 冒烟。

## 分数表（工程席，R1 → R2）

| # | 组件 | R1 | R2 | 变化依据 |
|---|---|---|---|---|
| C01 | 主题 token + base | 9.2 | **9.3** | 本体未改；双 token 层已删（style.css 只剩注释）、静态 link 顺序确定。仍扣：`*` 藏滚动条、`:focus{outline:none}` 依赖 focus-visible |
| C02 | AppShell/路由/store + 装配 | 7.8 | **8.6** | app.js 525→93 行、CSS 静态化、壳接 C12/C14 单份、二级屏 tab 可达+菜单方向键、store 冻结、选择性更新路由。扣：装配层总量 832 行（搬家多于瘦身）、清痕 scope 丢失（N1）、派生快照陈旧（N2） |
| C03 | 首页 | 8.3 | **8.6** | 路由签名去重后不再被无关变化全量重建、问候语第三份已删。仍：update 全量 render（含 hero 图重建）、私造 ICONS/el、greetingForHour 与 secretary 重复 |
| C04 | 聊天流 | 8.4 | **8.9** | 流式 rAF 合并 + aria-live 流式关/完成恢复（经装配层 deps 缝）、回调引用稳定不再恒脏、harmful-suspect 注入纵深过滤。仍：组件本体直挂时仍逐 token syncView、私造图标 |
| C05 | 消息气泡 | 8.8 | **8.8** | JS 本轮未改；流式合并间接受益但组件自身无变化 |
| C06 | 输入栏 | 8.9 | **9.1** | 壳兜底栏已删成唯一输入栏、隐藏期 autosize 裁草稿已修 + ResizeObserver 重算。仍：menu 无方向键、autosize 每 input 读 getComputedStyle、私造图标 |
| C07 | 记忆面板 | 8.2 | **8.5** | 集成态 toast 走 C12 单份、编辑态被 update-router 保护。仍：update 全量销毁重建条目、私造 segmented/toast 兜底/el/sprite 图标、固定 id、isDoc 与 C08 重复 |
| C08 | 记忆条目 | 8.6 | **8.7** | stripMemoryPrefix 成共享出口被 chat/panel 复用。仍：render 全量重建、私造 el |
| C09 | 记忆健康度 | 8.8 | **8.8** | 仅文案改动；update 全量重建、fmtBytes 与 settings 重复未动 |
| C10 | 日程/任务 | 8.4 | **8.5** | needYou 公式与装配层一致、编辑态受路由保护。本体零改动：computeCounts/LEGACY_SEEDS/dueAt 与 counts.js 双份实现、固定 id、主机超时 timer 不清理、update 全量 renderAll |
| C11 | 设置/BYOK | 8.0 | **8.3** | 私密模式走后端 setPrivateMode、sa_private_v1 直读直写已删、清痕经回调。仍：1136 行上帝组件、applyTheme 仍直写 body[data-theme]（M7 未修）、私造 field/icon/el、storageParts 直读他键长度 |
| C12 | 状态体系 | 8.7 | **9.0** | 本体未改但真接线了：toast/confirm 单份、empty/error/skeleton/errBar 被壳占位与错误边界使用。仍：offline banner 零调用、toast 队列无上限 |
| C13 | 动画转场 | 8.6 | **8.7** | app-shell 用上 m-pop/m-screen-enter。本体未改，组件自写 @keyframes 仍 21 个，m-* 在其余组件 JS 零引用 |
| C14 | 基础件与图标 | 8.5 | **8.6** | 消费者 2→3（+app-shell）。本体未改：字符串构建器无白名单（M14）、segmented update 全量重渲染丢焦点、图标回退 sprite 使双系统续命 |
| C15 | 连接中心 | 8.1 | **8.4** | 返回钮、扫码死路主 CTA 已降级置灰、编辑态受路由保护。仍：1438+1306 行全量 innerHTML 重渲染、EXTRA_ICONS 私造集、token 草稿常驻 ui、两处私造 confirm、与 settings 两套表单 |
| C16 | 贴身秘书 | 8.2 | **8.5** | 返回钮、本地待办合并修假零（props 层）。仍：update 全量重建、私造 ICONS/el/greetingForHour、固定 section id、快照陈旧风险（N2） |

整体 8.6 按契约六维：组件边界 8.3（装配拆分真、共享层仍被绕过）、状态管理 8.4（needYou 统一，但派生快照不进 deps、清痕 scope 丢失）、性能 8.5（选择性更新+流式合并真落地，组件内全量重渲染未动）、健壮性 8.9（仍是最强项，但 N1 拉低）、契约纪律 8.4（app.js/CSS/探针守约，主题写权/motion/primitives 引用仍破约）、可维护 8.3（DOM 测试从零到有但只覆盖 4 组件、重复规模未收敛、无 minify/类型检查）。

## M1–M16 逐条核真伪

| # | 判定 | 证据 |
|---|---|---|
| M1 装配瘦身 | **部分** | app.js 93 行属实（smoke 守 <120）；但 `src/app/` 五件合计 739 行，装配层总量 832 > 原 525，是拆分不是瘦身。connect/secretary props 映射仍在装配层（props.js 283 行），未下沉到组件 adapter/门面；counts.js 与 tasks.js 的 LEGACY_SEEDS/dueAt/overdue/computeCounts 仍双份实现，公式一致但改一处漏一处。拆分本身有价值（单责、可测），给部分分 |
| M2 CSS 确定性 | **真修** | index.html 18 条静态 link 固定顺序 tokens→base→motion→primitives→states→app-shell→组件→style.css；style.css 只剩注释零规则；app.js 无 exists/injectCss；smoke 守顺序与引用完整。代价：18 个 CSS 文件冷启动全量加载（合计约 208KB 未压缩），无合并/minify（归 M15） |
| M3 选择性更新 | **真修，有洞** | update-router：按 ROUTE_DEPS 标脏、隐藏屏只标脏切入 flush、编辑中延后失焦补、props 数据签名去重、回调引用稳定（props.js 工厂内建一次），均有单测。洞见 N2/N3；且组件 update 本体仍全量重渲染（home/secretary/connect/tasks/panel 未加浅比较早退，靠路由签名挡） |
| M4 共享层单份 | **部分，未达** | 真的：壳图标走 primitives、占位/errBar 走 states、toast/confirm/composer 集成态单份。没的：primitives 消费者仅 app-shell/states/connect 3/14；私造图标集仍 8 处（home/secretary/settings/tasks ICONS、chat/composer/bubble ICON_*、connect EXTRA_ICONS）+ index sprite 29 symbol（memory-panel 仍引用）；`function el(` 仍 7 个组件；组件 @keyframes 仍 21 个；m-* 仅 app-shell 两处；panel 内嵌 toast 兜底、connect 两处私造 confirm、panel 私造 segmented、settings 私造 field 都在 |
| M5 DOM 测试 | **部分** | 新增 dom-components 9 条 + app-assembly 10 条，真 mount app-shell/composer/states/chat-stream，覆盖 composition、tab 键盘、菜单方向键、dialog 焦点归还、流式合并。缺：home/panel/item/health/tasks/settings/connect/secretary/primitives 无 mount 冒烟；记住→面板→召回、候选审批、BYOK 保存无 DOM 级链路测；dom-shim 是自研最小 DOM（401 行），布局/真浏览器行为仍靠未进 npm test 的 E2E |
| M6 needYou 口径 | **真修** | counts.js 唯一公式候选+逾期，与 tasks/home 一致；tab 双角标拆分（日程只数逾期、候选只挂记忆）有 DOM 测试。残留：实现双份（见 M1） |
| M7 主题写权 | **未修** | settings.js:424 `document.body.dataset.theme = theme` 仍直写。app.js applyTheme 确实补了 meta+持久化+store，fromUser 路径结果一致；但 update 路径 applyTheme(next,false) 直写 body 不更新 meta/storage，写权仍双头。app-assembly 测试只验 props 注入了回调，不验 settings 行为——假绿 |
| M8 键归属 | **基本真修** | sa_private_v1 字面已删、私密走 llm.setPrivateMode、清痕经 onClearTraces 回调。但回调把 scope 丢了（N1）；settings storageParts 仍直读 sa_mem_v1/sa_chat_v1 等键长度（只读长度，低危） |
| M9 键盘死区 | **真修（壳）** | 二级屏保留 lastTabRoute tabIndex=0、tablist 左右/Home/End、顶栏菜单上下/Home/End/Esc 归还，均有 DOM 测试。composer 的 menu 仍无方向键 |
| M10 流式合并 | **真修** | stream-coalesce rAF 合帧、残余 flush、错误原样抛、三参签名保留，单测 + chat DOM 测试（50 delta 合一帧）；assembly 流式期 aria-live=off、完成恢复 polite。注：合并在装配层，chat 组件直挂（harness）仍逐 token |
| M11 生产探针 | **真修** | `window.__sa` 已删，smoke 守；只剩布尔 `__saBooted` 看门狗信号 |
| M12 固定 id | **未修** | memory-panel `mem-panel-query/new`、tasks `tasks-new/tasks-*-h`、secretary `sec-*` 原样。双挂载仍撞 id |
| M13 热区 | **部分** | mode-seg/toast 按钮达 --tap(44px)，--tap 已被全部组件 CSS 引用。但静态审计只查 mode-seg 一条规则，不是全可点元素扫描 |
| M14 primitives 白名单 | **未修** | primitives.js 本轮零改动：icon size/strokeWidth、button variant/type/className、spinner size 仍直接拼属性。esc 挡引号逃逸，故非现行 XSS，但 class 可注入任意类、size 可拼属性尾巴，根守卫未收紧 |
| M15 构建体积 | **部分** | smoke 扩到全部组件 js/css + link 顺序 + app.js 行数 + 探针；build 预检 index 引用；dev.mjs 路径穿越已防。仍纯拷贝无 minify/hash/sourcemap，组件 JS 约 365KB + CSS 约 208KB 未压缩全量进包 |
| M16 小项 | **部分** | 已修：store 冻结（get 引用改不动，有测试）、visualViewport rAF 合并、dev 穿越。未修：tasks 主机超时 setTimeout 不清理（tasks.js:693）、states toast 队列无上限、segmented update 丢焦点、composer autosize 每 input getComputedStyle |

## 本轮新抓（R1 未列）

- **N1（P0）清痕 scope 丢失**：settings 确认「清除全部本机数据」后调 `onClearTraces({scope:'all',confirm:true})`，但 props.js:35 `onClearTraces: () => clearTraces()` 丢弃参数，assembly.js:161 的 clearTraces 只清 sa_chat_v1。集成 App 里全清永远不发生，状态文案报「已清除 N 条对话记录，记忆库未动」——用户以为在销毁全部数据，记忆/API Key/token 全留着。settings 本体默认走 security.clearTraces 是对的，是装配注入顶掉了真实现。修法：回调透传参数、scope=all 走 security 门面、session 走 chat clear，并补一条装配级测试断言 scope 透传。
- **N2（P1）派生快照陈旧**：secretary/connect/home 的 props 是后端派生快照，但 ROUTE_DEPS 只声明 store 字段。秘书数据变化而 counts 不变时（如原生提醒状态、通知摘要变化），refreshAll 不触发 store 变化、切入屏 flushRoute 因未标脏不 update，看到的是旧快照；home 问候语/日期同理跨小时陈旧。force flush 只给了 connect 主机与 secretary 权限两条路。修法：切入屏无条件签名比对（deliver 本就签名去重，成本是 propsFor 一次），或给派生源加版本号进 store。
- **N3（P2）focusout flush 与 click 竞态**：编辑中被延后的 update 在 focusout 后 rAF flush；用户从输入框点「保存」时 focusout 先触发，rAF 可能在 mouseup/click 前重渲染销毁按钮，click 丢失。触发需编辑期间恰有 store 变化标脏，概率低但真实。修法：flush 延到 click 后（如 setTimeout 0 + 检查 relatedTarget 是否屏内按钮），或 relatedTarget 在屏内时不 flush。
- **N4（P2）secretary 签名恒脏**：secretaryProps 的 notifications.updatedAt = Date.now()，真机 nativeBridge 时每次 propsFor 签名都不同，路由去重对秘书屏失效（每次标脏必全量重建）。updatedAt 应取数据真源时间而非构造时间。

## 实测证据

- `npm test`：358/358 pass，smoke PASS（src 42 files / css links 18 / app.js 94 lines / dist 36 files），exit 0；dist 与 src `diff -rq` 为空。
- 硬编码色：`grep -E '#[0-9a-fA-F]{3,8}' src/components/*.css` 零命中；组件 CSS 零 data-theme 选择器（仅注释）。纪律保持。
- 重复计数：`function el(` 7 组件、`function icon(` 5 组件（app-shell 的是 primitives 包装）、私造图标集 8 处 + sprite 29 symbol + primitives PATHS；fmtBytes 2 处、isDoc 2 处、greetingForHour 2 处（app.js 第三份已删）。
- 体积：组件 JS 365,120 B、组件+styles CSS 208,024 B、app.js+app/ 37,920 B，均未压缩。
- 监听器：addEventListener 约 123 处、removeEventListener 约 21 处，余靠 AbortController/节点销毁，destroy 语义仍无全组件测试守。

## 复评门槛（冲 9.5 还差什么）

1. N1 先修（隐私功能静默降级，一票否决项）；N2 切入屏签名比对。
2. M4 真收敛：图标/el/segmented/field/toast/confirm/keyframes 收敛到单实现，或明确删共享层死代码（offline banner、sprite）；重复代码量是 9.5 的硬指标，现在基本没降。
3. M5 补齐：12 个未测组件 mount/update/destroy 冒烟 + 记住→面板→召回/候选审批/BYOK 保存三条核心链路 DOM 测；E2E 进常规门禁或说明其运行条件。
4. M7/M12/M14 三个未修项落地（主题单写权、uid 前缀、白名单），M13 审计扩到全部可点元素。
5. 组件 update 浅比较早退或增量渲染（home/secretary/connect/tasks/panel），不只靠路由签名挡。

当前 8.6 是「装配层真进步、组件层原地踏步」的分数：M2/M3/M6/M9/M10/M11 六项真修值得肯定，但 9.5 要求的是共享层单份 + 全组件测试网 + 无静默降级，这三样都还没到。
