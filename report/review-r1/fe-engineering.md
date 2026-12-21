# super-agent-mobile 前端工程席独立评审 R1

- 评审对象：集成提交 `e55c5e2`（`git log` 核实为 HEAD），仓 `~/workspace/projects/super-agent-mobile`
- 合同：前端双席各 ≥9.5，本席只评工程；契约 `docs/frontend-components-contract.md`（冻结 v1）
- 方法：逐文件读 `src/components/*`（14 JS + 14 CSS）、`src/styles/*`、`src/app.js`、`src/index.html`、`src/style.css`、`scripts/build.mjs`/`smoke.mjs`；grep 审计硬编码色/主题分支/innerHTML/监听器/重复 helper；实跑测试核数字。只读，未改代码（本报告除外）。

## 结论

**整体工程分：8.2 / 10，未达 9.5 线。** 16 组件无一达 9.5，最高 C01 9.2。

地基是真的好：组件 CSS 零 hex、零 `body[data-theme]` 分支（grep 实测）、用户文本普遍 textContent/esc、destroy/AbortController 普遍齐全、双主题对比度有脚本守门。但三类系统性问题把分数压在 9.5 以下，且都不是单组件小修能解决的：

1. **装配层失守**：`app.js` 525 行（契约目标 <120），塞进了 connect/secretary 两整套业务 props 映射；CSS 靠运行时 fetch 探活 + 异步注入，顺序竞态 + 双份 token 层；
2. **共享层建了不用**：C14 primitives 只有 connect/states 引用，C12 states 只有 toast/confirm 被 app 动态接管，C13 motion 的 `m-*` 类在组件 JS 里基本零引用——结果是 4 套图标系统、3 套 toast/confirm、每组件私造按钮/field/segmented/el()/icon()；
3. **更新模型粗放**：app.js 把每次 store 变化广播给所有已装配组件（含隐藏屏），多数组件 update = 全量重渲染（home/secretary/connect/tasks/memory-panel），编辑态、图片、焦点靠事后补救。

测试数字属实但与前端关系弱：`node --test tests/*.test.mjs` **307/307 pass**（21.1s），`npm test` 同 307 + `smoke PASS 6 files`。其中前端相关只有 c01-c13 静态 CSS 审计 10 条 + connect/secretary 纯函数约 48 条；**没有任何 DOM 级组件测试**（mount/update/destroy/键盘/焦点全靠人工截图），307 这个数字不能为前端工程背书。

## 分数表（工程席）

| # | 组件 | 文件 | 分 | 一句话依据 |
|---|---|---|---|---|
| C01 | 主题 token + base | styles/tokens.css, base.css | **9.2** | token 完整、对比度实测入注释+测试守门、rem/4pt/tap 齐；扣：与 style.css 双份 token 并存（见 M2）、`*` 全局藏滚动条、` :focus{outline:none}` 依赖 focus-visible 支持 |
| C02 | AppShell/路由/store + 装配 | app-shell.js/.css, app.js, index.html, style.css | **7.8** | 壳本身扎实（hash 路由/错误边界/键盘顶起/角标），但 app.js 525 行业务逻辑、兜底 composer/toast/confirm 与 C06/C12 三重复、二级屏时 tablist 全 -1 键盘不可达 |
| C03 | 首页 | home.js/.css | **8.3** | normalize 防御好、真数据；update 全量重建（含 hero 图重建）、私造图标/el、与 app.js/secretary 三处问候语逻辑 |
| C04 | 聊天流 | chat-stream.js/.css | **8.4** | 持久化/贴底/重试/代际作废齐全；流式逐 token 同步渲染+读 scrollHeight 无 rAF 合并、role=log 逐 token 播报、update 因新闭包恒脏 |
| C05 | 消息气泡 | message-bubble.js/.css | **8.8** | 流式只改 textContent 守约、复制三级兜底；私造图标、meta 热区靠 ::after 需真机核 |
| C06 | 输入栏 | composer.js/.css | **8.9** | composition 守卫/自适应/弹层/AbortController 干净；menu 无方向键、autosize 每次 input 读 getComputedStyle、与壳兜底栏重复 |
| C07 | 记忆面板 | memory-panel.js/.css | **8.2** | 分页 20/搜索竞态 seq/撤销好；update 全量销毁重建条目（编辑态丢失）、私造 segmented+toast、固定 id、搜索全表扫描 |
| C08 | 记忆条目 | memory-item.js/.css | **8.6** | 高亮用文本节点安全、内联编辑/确认/焦点恢复；render 全量重建、私造 el/isDoc（与 C07 重复） |
| C09 | 记忆健康度 | memory-health.js/.css | **8.8** | 真数据不编造、职责单一；每次 update 全量重建、fmtBytes 与 settings 重复 |
| C10 | 日程/任务 | tasks.js/.css | **8.4** | CRUD/迁移/主机三态/撤销完整；update+分钟 tick 全量 renderAll、needYou 口径与 store 不一致（见 M6）、固定 id、主机超时 Promise.race 泄漏 timer |
| C11 | 设置/BYOK | settings.js/.css | **8.0** | 密钥不回显/显隐自动重掩/校验细；1091 行上帝组件、直写 body[data-theme] 越 C02 边界、跨键写 sa_private_v1/sa_chat_v1、私造 field 不用 C14 |
| C12 | 状态体系 | states.js/.css | **8.7** | toast 队列/去重/暂停、dialog 串行+焦点归还质量高；但 empty/skeleton/error/offline/errBar 在集成 App 里零调用，属未接线的死代码；toast 队列无上限 |
| C13 | 动画转场 | styles/motion.css | **8.6** | 只动 transform/opacity、reduced-motion 终态、测试守门；但组件自写 26 个 @keyframes，m-* 类基本无人引用，契约「组件只引用类名」落空 |
| C14 | 基础件与图标 | primitives.js/.css | **8.5** | esc/icon/button/field/segmented API 完整、热区 44；只有 2 个消费者、segmented 全量重渲染丢焦点、字符串构建器 class/type/size 未白名单、图标注册表与 sprite+私造集四重复 |
| C15 | 连接中心 | connect.js/.css | **8.1** | 纯校验函数可测、esc 纪律好（52 处）、焦点/光标恢复；1426+1273 行全量 innerHTML 重渲染、token 草稿常驻 ui 状态、与 settings 同类表单两套实现 |
| C16 | 贴身秘书 | secretary.js/.css | **8.2** | normalize/deriveBriefing 纯函数层好、busy 防重；update 全量重建、私造图标/el/问候语、固定 section id |

整体 8.2 不是平均数凑的：按契约 §6 工程席六维——组件边界 8.0（文件一对一守住，但共享层被绕过）、状态管理 8.0（store 单一真相源名义成立，needYou 双口径+组件私藏草稿/计数）、性能 7.9（分页/增量气泡好，广播全量重渲染+流式无合并拖累）、健壮性 8.8（错误边界/三态/XSS/composition 是全仓最强项）、契约纪律 7.8（app.js 行数、主题写权、键归属、motion/primitives 引用纪律多处破约）、可维护 7.9（注释质量高，但重复建设规模大、无 DOM 测试、无类型检查）。

## 实测证据

- 测试：`node --test tests/*.test.mjs` → tests 307 / pass 307 / fail 0；`npm test` → 同 307 + `smoke PASS 6 files`，exit 0。
- 硬编码色：`grep -E '#[0-9a-fA-F]{3,8}' src/components/*.css` → **零命中**；rgba 仅 app-shell.css 1 处。主题分支：组件 CSS 零 `data-theme` 选择器（仅注释）。这一项真达标。
- innerHTML：约 40 处，逐处核为静态图标串/esc 后模板/清空；用户文本走 textContent 或 esc，未发现未转义拼用户输入。connect.js 全量模板渲染靠 52 处 esc() 守，纪律成立但脆弱（漏一处即 XSS，无 lint 守门）。
- 体积：组件 JS 合计 361,200 B、组件+styles CSS 212,269 B、app.js 25,003 B，均未压缩未 tree-shake；dist 39M（vendor 15M + models 24M 为 embedding，非前端问题）；debug APK 25.3MB。构建是纯拷贝（`scripts/build.mjs` 22 行 cpSync），无 hash 指纹、无 minify、无 sourcemap；dist 与 src diff 为空（构建可复现，但也意味着任何 src 文件都原样进包，含 modules 440K）。
- 重复计数：`function el(` 出现在 7 个组件、`function icon(` 5 个、ICONS/ICON_* 私造图标集 8 处（home/secretary/settings/tasks/chat-stream/composer/message-bubble/connect EXTRA_ICONS），外加 index.html sprite 29 个 symbol + primitives PATHS 约 45 个——**4 套图标系统并存**；toast 实现 3 套（app-shell 兜底、states、memory-panel 内嵌），confirm 2 套（app-shell、states）；fmtBytes 2 处、isDoc 2 处、greetingForHour 2 处 + app.js greeting() 第 3 处。
- 监听器清理：addEventListener 共约 138 处，removeEventListener 仅 23 处——多数靠 AbortController signal 或节点销毁回收，composer/memory-panel/tasks/settings/memory-item 用 signal 是对的；chat-stream/message-bubble/home 靠 replaceChildren 丢弃节点，无 document 级监听泄漏实证，但 destroy 语义不统一、无测试守。

## 必须改清单（按优先级，定位文件）

### P0 系统性（不改到不了 9.5）

- **M1 装配层瘦身** `src/app.js`（525 行）：connectProps（约 90 行）/secretaryProps（约 110 行）/taskCounts/greeting 是业务逻辑，契约 §2.2 要求 app.js 仅装配 <120 行。映射逻辑应下沉到 connect/secretary 的 adapter 或后端门面；taskCounts 与 tasks.computeCounts 双份计数逻辑合并为一处。
- **M2 CSS 加载竞态与双 token 层** `src/app.js:118-127,470-479` + `src/style.css`：`exists()` 先 fetch GET 全文件探活再 import/link，同文件下两遍；tokens/base/motion 与各组件 CSS 用 Promise.all 并行注入，`<link>` 追加顺序取决于 fetch 完成顺序，级联顺序不确定；style.css 里整段过渡 token（自注「C01 合入后可整段删除」）至今未删，与 tokens.css 同名变量靠注入顺序决胜负。改法：index.html 静态 `<link>` 按 tokens→base→motion→primitives→states 顺序写死，组件 CSS 静态汇总或构建期合并，删 style.css 过渡块与 exists 探活（文件已到齐，探活是过渡期遗产）。
- **M3 更新广播收敛** `src/app.js:498-511`：store 任意字段变化 → rAF 内对全部已装配 handle 调 update（含隐藏屏），且 propsFor 每次新建闭包，chat-stream 因此恒判 guideDirty 并对全部消息 syncView（`chat-stream.js:622-652`）。改法：按 changed 字段路由到相关组件、隐藏屏只标脏切入时再 update、props 回调引用稳定化；home/secretary/connect/tasks/memory-panel 的 update 加浅比较早退。连带修：memory-panel update 全量重建会销毁正在编辑的条目（`memory-panel.js:521-524` → refresh → renderList 销毁 itemMounts），tasks update 全量 renderAll 同理冲编辑输入。
- **M4 共享层接线或删除，二选一**：C14 只有 connect/states 引用，C12 的 empty/skeleton/error/offline/errBar 零调用，C13 m-* 零引用而组件自写 26 个 keyframes。9.5 要求要么各组件迁到 primitives/states/motion（删私造 button/field/segmented/toast/confirm/icon/el，约可删 1500+ 行重复），要么承认共享层失败并删掉死代码。现在是两份成本一份收益。
- **M5 前端 DOM 测试从零补起** `tests/`：307 条里没有一条 mount 过组件。至少补：每组件 mount/update/destroy 冒烟、composer composition Enter 不发送、chat 流式增量不重建、memory-panel 分页与编辑态不被 update 冲掉、tablist 键盘、dialog 焦点归还。无此门禁，M3/M4 的重构无安全网。

### P1 正确性/一致性

- **M6 needYou 双口径**：app.js counts.needYou = 候选+逾期+秘书队列+主机待处理（`app.js:52-57`），tasks.computeCounts.needYou = 候选+逾期（`tasks.js:324-332`），契约 §2.4 定义为后者。tab 角标与任务页「需要你」数字必然对不上，违反契约「角标/计数处处一致」。统一口径并写回契约。
- **M7 主题写权** `settings.js:416-420`：applyTheme 直写 `document.body.dataset.theme` 再通知壳，契约规定 C02 独占写主题；且不更新 meta theme-color 与 localStorage（靠 onThemeChange 回调补，fromUser=false 时两边状态靠巧合一致）。改为只抛回调。
- **M8 键归属越界** `settings.js:526,551,589-592`：直读直写 `sa_private_v1`（契约 §4 未登记的键）、删 `sa_chat_v1`（C04 的键）。私密模式应经后端门面，登记键归属。
- **M9 二级屏 tablist 键盘死区** `app-shell.js` render 路由段：route=secretary/connect 时 5 个 tab 全部 tabIndex=-1，键盘用户无法 Tab 进导航。至少保留一个 tab 可聚焦；菜单（app-shell/composer）补方向键导航，现只有 Esc/点外关闭。
- **M10 流式渲染合并** `chat-stream.js:505-515`：onDelta 每 token syncView（全文 textContent）+ maybeScroll 读 scrollHeight 强制布局。rAF 合并到帧级；`role="log"` 隐含 aria-live=polite，流式逐 token 会刷读屏，应在 streaming 期间 aria-live=off、完成时播报一次。
- **M11 生产探针** `app.js:488-489`：`window.__sa = {store, shell, handles}` 常驻暴露全部句柄，验收后应加开关或删除。

### P2 局部打磨

- **M12** 固定 id 碰撞：memory-panel `mem-panel-query/new`、tasks `tasks-new/tasks-*-h`、secretary `sec-*`、app-shell `shellComposerInput/shellDlgTitle`——同组件双挂载即重复 id、label 串绑。统一 uid 前缀（connect/settings/composer 已做对）。
- **M13** 触控热区未全达 44：app-shell mode-seg min-height 32/36px、toast 按钮 32px（app-shell.css:107,130,296）；primitives.css 多数用 `var(--tap,44px)` 而 home/chat/composer/settings/states 的 CSS 零引用 --tap，热区靠手写 px 无审计。补一条静态测试扫可点元素 min-height。
- **M14** primitives 字符串构建器加白名单：button 的 variant/className/type、icon/spinner 的 size/strokeWidth 直接拼属性（esc 只防引号逃逸，class 可注入任意类名、size 可注入属性尾巴）。内部调用暂无用户输入，但这是全仓 XSS 守卫的根，应收紧。
- **M15** 构建与体积：build.mjs 纯拷贝无指纹/minify，smoke 只查 6 文件+4 标记（`scripts/smoke.mjs`），组件文件缺失/改名 smoke 不报。至少 smoke 扩到全部组件 js/css 存在性 + index 引用完整性；上线前做 minify 与 CSS 合并（现 573KB 未压缩 JS+CSS 在 WebView 冷启动全量解析，懒装配只省了 import 时机，CSS 注入仍逐文件请求）。
- **M16** 小项：tasks 主机超时 Promise.race 的 setTimeout 不清理（tasks.js:693）；states toast 队列无上限（states.js toastQueue）；segmented update 全量重渲染丢焦点（primitives.js:268-320）；composer autosize 每 input 读 getComputedStyle（composer.js:114-121）；app-shell visualViewport scroll 事件无节流写 style（app-shell.js applyViewport）；store.get() 返回可变引用、set 浅合并，counts 对象可被外部篡改（app-shell.js:39-55）；dev.mjs 路径穿越未防（`join('dist', p)`，仅本地 dev，低危）。

## 值得保留的（别在重构里弄丢）

- 零硬编码色/零主题分支的 CSS 纪律 + 对比度脚本守门（C01 是全仓标杆）。
- 异步三态与「不假装」文案纪律：离线/未填 key/主机错误/私密暂停全显式，connect 未接入能力明说抛错而非假成功。
- 密钥处理：settings 已保存 key 不回显、显隐 10s 自动重掩、切后台重掩；connect token 草稿不落 localStorage。
- 竞态防护意识：memory-panel searchSeq、tasks hostSeq、chat generation、connect 焦点恢复，都是真功夫。

## 复评门槛建议

M1–M5 全落地 + M6–M10 修完，可申请复评冲 9.0+；9.5 还需 DOM 测试覆盖核心链路（记住→面板→召回、候选审批、BYOK 保存）且重复代码量（图标/toast/confirm/button 四类）收敛到单实现。当前 8.2 是「组件各自认真、集成层欠账」的分数，不是组件质量差——欠账清单如上，逐项可核。
