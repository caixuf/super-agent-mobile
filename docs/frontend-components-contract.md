# super-agent-mobile 前端组件契约（冻结版 v2，2026-12-21 R2 修订）

> **v2 修订（评审 R2 后）**：新增 §8 三条工程口径——共享层单份、主题单
> 写权、uid id（固定 id 禁令）。三条均为目标口径，R2 实测均未达标，
> 条内标注「实现中」与证据计数；标注消失须以 grep 审计+DOM 测试为准，
> 不假称已落地。

> 组织方式：前端拆组件、后端拆模块，全速并行。本文件是前端并行派单的唯一契约：
> 组件边界、文件落点、props/事件、后端接口面、AB 截图验收、双席 9.5 评分维度。
> 目标：前端体验席 + 前端工程席各 ≥9.5。实现者不自评达标；放行 ≠ 达标。
> 设计稿：小桃粉白 `imagine_media/media-generation-app-ui-bot-0-994aba1b-*.webp`（默认主题）、
> 深空 Nova `imagine_media/media-generation-super-agent-app-ui-bot-0-ce86386b-*.webp`。

## 0. 现状与过渡态警告（协调者必读）

审计基线：本地提交 `9f2f00f`，Capacitor + 零依赖 Web，`src` 共 699 行
（index.html 91 / style.css 78 / app.js 212 / memory.js 137 / llm.js 64 / api.js 33 / embed.js 84）。

契约线在收到改组指令前已落地的改动（保留，不回滚）：

| 文件 | 改动 | 状态 |
|---|---|---|
| `src/index.html` | 全量重写：SVG 图标库、语义化/aria、五屏新结构（健康度、需要你、主题选择、表单标签、toast/dialog 挂载点、textarea 输入栏） | ⚠ 与旧 `style.css`/`app.js` **不匹配**：新 class/ID 旧 CSS 无样式、旧 JS 引用的部分 ID 已改名。AppShell 组件（C02）落地前页面不可用，这是已知的过渡态，不是回归事故 |
| `assets/xiaotao-card-crop.jpg`、`xiaotao-card.jpg` | 设计稿原图重裁 348×468（原 155×275） | 可用 |
| `assets/xiaotao-hero-crop.jpg`、`xiaotao-hero.jpg` | 设计稿原图重裁 350×320（原 198×457，含气泡文字污染） | 可用 |
| `assets/xiaotao-avatar.jpg` | 脸部重裁 380×380（原 161×188） | 可用 |
| `assets/nova-hero-crop.jpg`、`nova-hero.jpg` | Nova 主形象重裁 500×480（原 230×130） | 可用 |
| `assets/nova-avatar.jpg` | 新增，球体中心 228×228 | 可用 |

未动：`src/style.css`、`src/app.js`（仍为旧版）、后端四件（memory/llm/api/embed）、`android/`、`device-verify-20261221/`。未提交 git。

**派单顺序约束**：C01（token/主题）+ C02（AppShell）是地基，必须先于或与其它组件同波次最先合入；
其它组件可并行开发，但联调截图以 C01+C02 合入后的壳为准。

## 1. 全量审计缺陷账（组件拆分的依据）

### 1.1 设计稿还原
- 人物图分辨率不足：hero 裁图 155px 宽在 430 CSS px / DPR≥2 下必糊（已按 §0 重裁，C03/C11 验收复核清晰度与裁切）。
- 无 design token：颜色/圆角/间距散落硬编码；Nova 主题只覆盖约半数选择器（remind/date/who small/sub/task time/mem small/me-hero 等未刷），双主题不一致。
- emoji 当 UI 图标（🌙🎀📅🧠🎁🎙➤），塑料感来源之一；设计稿为线性图标 + 中央蝴蝶结/爱心钮。
- 问候语写死「下午好/晚上好」，与真实时间无关；日期 chip 带 ☀ 暗示天气，无真数据源。
- 假数据/假状态：待办种子三条（产品评审会/客户沟通/健身打卡）、亲密度 Lv.5、语音「已开启」、提醒开关不可点且无通知实现、天气/穿搭卡（设计稿有、无数据源）。
  **契约红线：无真数据源一律优雅缺席或明说未接入，禁止假卡、假开关、假进度。**

### 1.2 体验细节
- 无转场/微交互/骨架屏；切页硬切；流式输出无打字指示、无光标、无停止/重试、发送中可重复发送。
- 空/加载/错误/离线/未填 key 态不完整：记忆空态只有一行字；召回无 loading；模型错误拼进气泡无重试；离线仅 modeBar 一行小字。
- 记忆面板：纠正用 `prompt()`（移动端体验差）；忘掉无确认无撤销；候选只能确认不能拒绝（忘掉兼任但语义不清）；
  无搜索清空/结果数/高亮；无分页（全量 innerHTML 重渲染）；无健康度（stats 有数据未展示）；无来源溯源展示层级。
- 任务页：无删除/编辑/逾期态；无「需要你」聚合（候选记忆+逾期+主机待处理）；主机任务接口 `fetchHostTasks` 已存在但前端未接。
- 死按钮：`⋯`、composer 的 `＋`/`🎙` 无任何行为；卡片是 `<article>` 不可键盘聚焦。
- 聊天记录不持久化，杀进程即丢；气泡头像在主题切换后不更新；Enter 发送不处理中文输入法 composition；chips 用正则剥前缀会吃字。

### 1.3 适配与无障碍
- 触控目标普遍 <44px（header 按钮、chips、mem-ops、send 36px）；小字灰色（#b08a98 on 白）对比度约 2.6:1 不达标。
- 无 aria（tab/按钮/状态）、无 focus-visible、无 prefers-reduced-motion；字号 px 写死，大字体系统设置不跟随。
- 安全区只处理了底部；键盘顶起未处理（100dvh + footer 在键盘下行为未验）；横屏/小屏（360×640）hero 挤压未验。

### 1.4 工程
- `app.js` 单文件混杂：主题/待办/记忆/聊天/配置全耦合，`onclick` 散绑，innerHTML 模板 + 事后 textContent 注入的脆弱模式。
- 已知 bug：hash 路由代码被误粘进 `llmSave`/`syncSave` 处理器内部（保存时才执行、且重复三份）；`fillCfg` 把 key 显示为 `••••••••` 后靠前缀判断回填，脆弱。
- 无错误边界：任一渲染异常整页白屏无提示；无 toast 体系，操作无反馈。
- 长列表无分页/虚拟化；滚动无节流；图片无尺寸预留（CLS）。

## 2. 总体架构约定（所有组件共同遵守）

### 2.1 技术约束
- **零依赖保持**：原生 ES Modules + CSS 自定义属性。引入任何运行时依赖须在组件 PR 说明中写明理由并经协调者批准（默认不批）。
- 不改后端导出签名（§4）。确需新接口：可选调用 + 降级（`typeof x === 'function'` 守卫），并在组件说明中声明。
- 构建不变：`scripts/build.mjs` 拷贝 `src→dist`、`assets→dist/assets`。新目录 `src/components/`、`src/styles/` 会被整树拷贝，无需改构建脚本（若后端线改了构建，以其契约为准）。
- smoke 不变：`npm test` 要求 dist 含 index.html/style.css/app.js/api.js 与两张图、index 含「小桃/今日待办/screen-chat/data-theme」标记——组件改造不得破坏（C02 负责守住）。

### 2.2 文件落点
```
src/
  index.html            # 仅壳：挂载点 + 图标 sprite + <link> 样式入口（C02 维护）
  app.js                # 仅装配：import 组件、建 store、挂载、路由（C02 维护，目标 <120 行）
  style.css             # 仅 @import 汇总（保持 smoke 标记文件存在）
  styles/
    tokens.css          # C01 双主题 token（唯一颜色/间距/圆角/字号来源）
    base.css            # C01 reset/排版/无障碍基线/工具类
    motion.css          # C13 转场与微交互关键帧（组件只引用类名）
  components/
    app-shell.js/.css       C02
    home.js/.css            C03
    chat-stream.js/.css     C04
    message-bubble.js/.css  C05
    composer.js/.css        C06
    memory-panel.js/.css    C07
    memory-item.js/.css     C08
    memory-health.js/.css   C09
    tasks.js/.css           C10
    settings.js/.css        C11
    states.js/.css          C12（empty/skeleton/error/toast/dialog/offline）
    primitives.js/.css      C14（button/field/badge/segmented/card/icon）
  memory.js llm.js api.js embed.js   # 后端线， 前端只读引用
```
- 每组件一对同名 js/css；CSS 类名前缀 = 组件名（如 `.mem-item__ops`），禁止跨组件改别人选择器；共享样式进 C14，共享变量进 C01。
- 组件 js 只 export 一个工厂函数（见 §2.3），不写顶层副作用（除 C02 装配）。

### 2.3 组件接口形态（vanilla 统一形态）
```js
// components/<name>.js
export function mount<Name>(el, props) {
  // el: 挂载点 HTMLElement；props: 见各组件契约（数据 + 回调）
  return {
    update(nextProps) {},   // 增量更新，禁止整页重挂载
    destroy() {},           // 解绑监听/定时器/观察者
  };
}
```
- 数据向下（props）、事件向上（props 回调 `onXxx`）；组件间不直接 import 彼此（C05 被 C04 组合、C08 被 C07 组合、C14/C12 被各组件引用除外）。
- 跨组件共享状态走 C02 的 store（§3 C02）：`store.get()/set(patch)/subscribe(fn)`，字段见 §2.4。组件不私藏与他人重复的真相源。
- 所有用户文本渲染必须走 `textContent` 或 C14 的 `esc()`，禁止把用户输入拼进 innerHTML。唯一富文本例外（R13 收口，R14 斜体边界，R15 富文本三处）：助理回复走 C14 `renderInlineMd` 单源（只认 `**bold**`/`*italic*`/`` `code` ``，先 `esc()` 全文再注入自造 strong/em/code 标签，code 段内不解析星号，未闭合标记原样）；斜体内文禁含分句标点与等号、首尾禁标点/空白、开/闭星号紧贴 ASCII 字母数字不配对（`3*4*5`、`2*3=6，4*5=20`、`*.log`、价格星号原样不吃，真 `*重点*` 照渲染，宁可少渲染不可改义）；粗体同款词边界（开/闭 `**` 紧贴 ASCII 字母数字不配对，`2**3**4`/`x**2**y` 原样不吃星，中文贴粗体 `价格**5**元` 照常渲染，英文词内粗体不渲染为明说代价）；代码围栏段整体隔离不解析（围栏字面原样留字、不冒充代码块样式，未闭合围栏隔离到文末）；`***粗斜***` 渲染粗+斜不残星、斜内嵌粗外层照常成形；用户文本与错误态文案仍 `textContent` 原样，组件禁止私造第二份 Markdown 渲染。
- 异步操作三态齐全：loading（骨架/禁用+指示）→ success（toast 或状态更新）/ error（显式文案+可重试），禁止静默失败、禁止假成功。

### 2.4 全局 store 字段（C02 定义，其它组件只读/经回调写）
```js
{
  route: 'home'|'chat'|'memory'|'tasks'|'me',
  theme: 'xiaotao'|'nova',
  online: boolean,
  llmConfigured: boolean, modelName: string|null,
  embed: { ready: boolean, error: string|null },
  syncConfigured: boolean,
  counts: { memoryActive, memoryCandidate, tasksOpen, tasksOverdue, needYou },
  chatBusy: boolean,
}
```
`needYou = memoryCandidate + tasksOverdue`（主机待处理接入后再加，须标注来源）。

### 2.5 双主题 token（C01 冻结，其它组件只引用变量）
设计稿色板为锚：小桃 `#FF6B9D/#FFB3C6/#FFD6E0/#FFF5F7/#3D2C35`；Nova 深空 `#070D22`、靛蓝 `#1A214E`、星云紫 `#6C5CE7`、星光 `#7DD8FF`、月尘 `#E6E9FF`。
token 至少含：`--bg --surface --surface-2 --text --muted --accent --accent-2 --on-accent --border --danger --ok --warn --shadow --radius-s/m/l/xl --space-1..6 --fs-xs/s/m/l/xl/2xl --tap(44px) --safe-t/b`。
- 小字（≤13px）颜色对比度 ≥4.5:1（旧 `--muted:#b08a98` 不合格，须加深，如小桃 `#7C4A5E` 量级、Nova `#AAB4E8` 量级，C01 实测标注比值）。
- 字号用 rem（跟随系统大字体）；间距 4pt 网格；圆角阶梯与设计稿一致（卡 20–24、气泡 18、pill 99）。
- 主题切换：`body[data-theme]` + token 重定义，组件 CSS **禁止**出现 `body[data-theme=...]` 分支（图片/文案差异由 props 传入）。

## 3. 组件清单与契约

### C01 主题系统与 token — `styles/tokens.css` + `styles/base.css`
- 职责：双主题 token、reset、排版基线、focus-visible、reduced-motion 基线、sr-only、滚动条隐藏。
- props/事件：无（纯 CSS）；主题状态由 C02 写 `body[data-theme]` 与 `<meta name=theme-color>`。
- 后端接口：无。
- 验收：双主题 token 对照表（含对比度实测值）；任意组件截图中无硬编码颜色（grep 审计：components/*.css 出现 hex 即打回，白名单仅 C01）。

### C02 AppShell / 导航 / 路由 / store — `components/app-shell.js/.css` + `index.html` + `app.js`
- 职责：顶栏（抽屉钮+主题钮；首页只留这两钮，其它屏带头像/名字/在线态）、左侧抽屉 308px（次要信息唯一入口：头部身份、状态组=模型状态/本地语义记忆/连接主机/我的记忆条数+待确认角标、功能组=贴身秘书/模型与同步设置/切换主题/关于本地记忆/清空对话记录、快捷提问、隐私脚注；Esc/遮罩关闭、Tab 陷阱、焦点归还）、底部 tabbar（中央记忆钮+角标）、五屏路由（hash 同步、返回行为）、异常细提示条 modeBar（只报离线/模型未配置或未生效/私密暂停/语义降级，正常态整条 hidden 零占屏；正常状态进抽屉状态组）、错误边界（window.onerror → C12 errBar + 可恢复）、键盘顶起（visualViewport → `--app-h`）、安全区、store 实现与装配各组件。原「···」菜单删除，其动作并入抽屉功能组。
- props：`{ store, routes }`；事件：`onRouteChange(route)`、`onThemeToggle()`、菜单动作回调 `onMenuAction(action)`、抽屉快捷提问 `onAsk(text)`（发送完整文案）。
- 守约：修复旧 hash 代码误粘 bug；死按钮清零（抽屉每行须有真实动作：跳转/设置/关于/清空对话/切主题/快捷提问）；tab 用 `role=tablist/tab + aria-selected`；触控 ≥44px（抽屉 row/chip/close 三件进静态热区审计面，BEM 连字符元素末词入判口径见审计脚本头注，R16 P2）；抽屉滚动容器与屏容器同口径滚动条三件套+边缘渐隐。抽屉关闭焦点救援（R16 P3）：goto 行/快捷问/外部路由变更关闭时焦点若滞留抽屉内（aria-hidden 区）无条件给抽屉钮，`focus:false` 只表示焦点在抽屉外时不抢；切主题不关抽屉、焦点原地不动。
- 后端接口：读 `llm.configured/cfg.model`、`sync.configured`、`embedState`、`memory.stats()` 填充 store/抽屉状态组/异常细提示（只读）。
- 验收：五屏切换截图（双主题）；小屏 360×640 tabbar 不挤压；键盘弹起 composer 不被遮（真机项标注未验）；角标数字与真数据一致；正常态 modeBar 零占屏、异常态细提示可见。

### C03 首页 — `components/home.js/.css`
- 职责（B 版压缩，2026-12-21 拍板）：hero（助理形象+按真实时段问候：早/午/晚/夜、真实日期、无天气暗示、一句助理口吻今日总结）、人物图裁切、「今天」一张面两行（需要你：总数+分项、今日待办：剩余件数+逾期）。首屏其余只有壳的抽屉钮+主题钮与输入栏+tabbar；模型状态/记忆条数/连接/功能入口/快捷提问在 C02 抽屉，猜你想问删除。
- props：`{ theme, greeting, dateLabel, counts, onGoto(route), onRetry() }`（状态类 props 不再进首页，异常由 C02 细提示明说；`onAsk` 只归 C02 抽屉快捷提问，装配层不给 home 传死 prop，R16 P3）。
- 红线：天气/穿搭/音乐等无数据源卡不出现；数字必须来自 store 真计数，需要你总数与分项必须对得上（正差额明说其它待确认；传入总数小于分项和时候选+逾期取下限，不报负差额账，R16 P3）；总结句只报事不报状态，不与细提示/抽屉重复。
- 验收：与 B 版原型并排（`report/home-density-ab/`，落地截图 `landed-shots/`）；双主题；空数据（0 记忆 0 待办）与有数据两态；overflowX=0。

### C04 聊天流 — `components/chat-stream.js/.css`
- 职责：消息列表渲染与持久化（localStorage `sa_chat_v1`，上限 100 条，含时间戳）、自动滚底策略（用户上翻时不抢滚 + 「回到底部」钮）、空状态（C12）、未填 key / 离线时的内联引导卡（CTA 去设置）、发送编排（本地指令→规则抽取落盘→召回注入→流式→模型抽取进候选）。
- props：`{ theme, avatarSrc, llmConfigured, online, onNeedSettings(), onCountsChange() }`；方法：`send(text)`、`clear()`。
- 后端接口：`extractByRules(text)`、`memory.add/list/recall`、`chatStream(messages,onDelta)`、`extractByLLM(user,assistant)`；系统提示注入召回 top5（保持现行为）。
- 守约：发送中 `chatBusy=true` 禁重复发送；错误气泡带重试（重发上一条）；新学到候选数以脚注 chip 明示并可跳记忆面板。
- 验收：真链路截图——「记住我喜欢喝冰美式」→ 回执 → 记忆面板可见 → 「我喜欢喝什么？」召回命中；流式中途帧；错误态（断网/坏 key 模拟）；空态；长对话滚动。

### C05 消息气泡 — `components/message-bubble.js/.css`
- 职责：单条消息渲染（我/助理、头像随主题、时间、流式光标、打字三点、错误态+重试钮、复制钮、记忆脚注 chip）、入场动画（C13 类名）。
- props：`{ role:'user'|'assistant', text, at, status:'done'|'streaming'|'typing'|'error', footnote?, onRetry?, onCopy? }`；`update({text,status})` 供流式增量（只改文本内容，不重建 DOM）。助理非 error 态经 C14 `renderInlineMd` 单源渲染行内富文本（R13 收口修模拟器目视 `**冰美式**` 原样显示、基线包模拟器复测真粗体+斜体边界实证；R14 斜体边界防算式/通配星号被吃，R15 粗体词边界/围栏隔离/三重星收口，口径见 §2.3），用户/error 态 `textContent` 原样。
- 后端接口：无（纯展示）。
- 验收：双主题气泡 AB（圆角不对称、渐变、对比度）；长文本/换行/纯英文长词不溢出；流式光标帧。

### C06 输入栏 — `components/composer.js/.css`
- 职责：textarea 自适应高度（1–4 行）、Enter 发送/Shift+Enter 换行、中文输入法 composition 守卫、发送钮忙碌/插话态（busy 无字 spinner、busy 有字变插话钮可发，submit 走 steering/排队，见 tool-layer.md §9）、快捷指令弹层（`＋` 真实动作，替代死按钮，busy 时禁）、字数上限 2000、placeholder 随主题（busy 时「生成中…插话一句，下一轮就听」）、键盘安全区。
- props：`{ theme, busy, onSend(text, {busy}) }`；方法：`focus()`、`setValue(text)`、`clear()`。
- 后端接口：无。
- 验收：多行输入截图；忙碌态；小屏不溢出；触控目标 ≥44px。语音钮：无真实现则不出现（禁止假 🎙）。

### C07 记忆面板（列表/搜索） — `components/memory-panel.js/.css`
- 职责：筛选 segmented（已记住/待确认+角标）、搜索（召回、清空钮、结果数、关键词高亮、loading 骨架）、手动添加（校验+反馈）、分页（每页 20，「加载更多」，禁止全量渲染）、空态分型（无记忆/无搜索结果/无候选）。
- props：`{ onCountsChange() }`；内部组合 C08、C09。
- 后端接口：`memory.list(status?)`、`memory.recall(q,limit)`、`memory.add(text,{source:'手动'})`、`memory.stats()`。
- 验收：空/有数据/搜索命中/搜索无果/候选五态截图（双主题）；50+ 条时分页与滚动性能（长列表帧率或渲染耗时记录）；真数据链路与 C04 联验。

### C08 记忆条目（详情/审批/纠正/忘掉） — `components/memory-item.js/.css`
- 职责：单条展示（正文、来源、时间、命中数、相关度）、候选审批（确认记住/拒绝）、内联纠正编辑（替代 `prompt()`，保存/取消）、忘掉（确认或撤销 toast 二选一，须可恢复）、高亮渲染。
- props：`{ item, mode:'active'|'candidate', highlight?, onApprove(id), onReject(id), onCorrect(id,text), onForget(id) }`。
  `item` 字段以 memory.js 现结构为准：`{id,text,kind,source,status,created,updated,hits,score?}`。
- 后端接口：经 C07 回调落到 `memory.approve/forget/correct`；撤销忘掉 = `memory.add(原文本,{source:'撤销恢复'})` 并明示新 id（墓碑语义不破坏）。
- 验收：编辑态/候选态/撤销 toast 截图；操作后列表与角标即时一致。

### C09 记忆健康度 — `components/memory-health.js/.css`
- 职责：真数据健康卡：已记住/候选/墓碑数、占用字节、语义模型状态（就绪/加载中/关键词兜底，明说不假装）、最近更新时间（由 list 推导，无则缺席）。
- props：`{ stats, embed }`（`stats=memory.stats()` 返回 `{active,candidate,tombstones,bytes}`；`embed=embedState {ready,error}`）。
- 红线：不编造健康分/百分比；无数据的指标不显示。
- 验收：双主题；语义未就绪态文案截图。

### C10 日程 / 任务 / 需要你 — `components/tasks.js/.css`
- 职责：今日进度（真完成率）、本地待办 CRUD（添加解析 `HH:MM 标题`、勾选、编辑、删除、逾期高亮）、「需要你」聚合区（候选记忆入口+逾期任务，计数与角标一致）、主机任务区（仅 sync 已配置时出现：loading/错误可重试/来源标注）、本地保存说明（通知未接入明说，禁止假开关）。
- props：`{ counts, syncConfigured, onGoto(route), onCountsChange() }`。
- 数据：本地待办存 localStorage `sa_tasks_v1`（前端自有，非后端模块）；**新装默认空**，旧版三条假种子若与种子完全一致则一次性清除并在说明中声明（迁移逻辑归 C10）。
- 后端接口：可选 `fetchHostTasks()`（api.js 已导出）；返回结构防御式解析（数组或 `{tasks:[...]}`，字段 `title/name/status` 容错），失败显式报错不吞。
- 验收：空态/有待办/逾期/需要你非空/主机未配置（区缺席）/主机错误六态截图；进度数字与勾选一致。

### C11 设置 / BYOK / 主题选择 — `components/settings.js/.css`
- 职责：me-hero（双主题图/文案）、主题 radio 选择（小桃粉白/深空 Nova）、模型 API 表单（标签、URL/必填校验、key 显隐、保存反馈、测试连接）、主机同步表单（同上）、菜单（记忆管理/日程/本地数据占用真数字）、晚安 CTA。
- props：`{ theme, onThemeChange(key), onGoto(route), onConfigChange() }`。
- 后端接口：`llm.cfg/configured/save(cfg)`、`sync.cfg/configured/save(cfg)`；测试连接 = 前端直连 `GET {base}/models`（带 key、超时 8s、结果明说），不新增后端接口；key 回填禁止 `••••` 前缀 hack——已保存 key 输入框留空 + placeholder「已保存，留空不改」。
- 红线：删除假亲密度/假语音「已开启」；PRO 角标保留仅作设计稿视觉元素时须在 AB 表中标注为装饰。
- 验收：未配置/已配置/校验错误/测试失败四态截图（双主题）；保存后抽屉状态组与异常细提示即时更新。

### C12 状态体系 — `components/states.js/.css`
- 职责：empty（图/文案/CTA）、skeleton（列表/卡片骨架，shimmer）、error 块（文案+重试）、offline 横幅、toast（成功/失败/带撤销动作，队列不叠爆）、confirm dialog（原生 `<dialog>` 封装）、errBar。
- API：`toast(msg,{actionLabel,onAction,timeout})`、`confirmDialog({title,body,okLabel})→Promise<boolean>`、`renderEmpty(el,props)`、`renderSkeleton(el,{rows})`、`renderError(el,{msg,onRetry})`。
- 验收：各态截图集（双主题）；toast 不遮挡 tabbar/composer；dialog 焦点陷阱与 Esc。

### C13 动画转场 — `styles/motion.css`（+ 各组件引用类名）
- 职责：页面转场（淡入+轻位移）、气泡入场、卡片按压反馈、tab 切换指示、中央钮呼吸/浮动（克制，不塑料）、骨架 shimmer、打字三点、主题切换过渡。
- 约束：只动 `transform/opacity`；时长 160–320ms，缓动统一 token；`prefers-reduced-motion` 全关；禁止无限循环装饰动画抢注意力（中央钮呼吸除外且幅度 ≤2px）。
- 验收：转场中途帧截图或录屏帧；reduced-motion 下静态截图；无布局抖动（CLS 记录）。

### C14 基础件与图标 — `components/primitives.js/.css`
- 职责：button（primary/ghost/pill/icon）、field（输入框+图标+清除钮）、badge、segmented、card、chip、SVG 图标引用助手 `icon(name)`（sprite 在 index.html，C02 维护符号表）、`esc()`、行内富文本单源 `renderInlineMd`（§2.3 例外口径，含 R14 斜体边界+R15 粗体边界/围栏隔离/三重星）；只读视图共享件 `read-only-view.js`（R14 自 C15 容器抽出，无 DOM/CSS，smoke SUBMODULES 登记父件 connect；只读视图语义明说：视图内集合元素是包装件，`view.list.includes(本体元素)` 为 false、恒等比较须用视图内取出的元素，深冻结对象原样返回时恒等成立）。
- 约束：触控目标 ≥44px（视觉可小、热区须够）；focus-visible 统一；所有组件复用，禁止各组件私造按钮样式。`bindScrollFade(node, axis)` 边缘渐隐单份（R16）：重复 bind 同轴只刷新、换轴改 `data-scroll-fade` 并按新轴重算、节点摘除后观察器断开且同节点重挂再 bind 时重观察（R16 P3，不许观察器死亡/换轴静默忽略）。
- 验收：基础件陈列截图（双主题 × 默认/按压/禁用/聚焦）。

## 4. 与后端模块的接口面（冻结，前端只读引用）

现签名（`src/memory.js` / `llm.js` / `api.js` / `embed.js`，后端拆模块时须保持或提供兼容层）：

```js
// memory.js
memory.add(text, {kind?, source?, status?}) -> Promise<item|null>
memory.list(status='active') -> item[]            // 按 updated 倒序
memory.recall(query, limit=5) -> Promise<item[]&{score}>
memory.forget(id) -> boolean                      // 写墓碑
memory.correct(id, text) -> Promise<boolean>
memory.approve(id) -> boolean                     // candidate -> active
memory.stats() -> {active, candidate, tombstones, bytes}
extractByRules(text) -> string[]
embedState: {ready: boolean, error: string|null} // 经 memory.js 再导出
// llm.js
llm.cfg / llm.configured / llm.save(cfg) / llm.clear()
chatStream(messages, onDelta) -> Promise<string>  // 失败 throw Error(文案含状态码)
extractByLLM(userText, assistantText) -> Promise<string[]>  // 失败返回 []
// api.js
sync.cfg / sync.configured / sync.save(cfg) / sync.clear()
fetchHostTasks() -> Promise<any>                  // 失败 throw
fetchHostRecall(q) -> Promise<any>
// embed.js
warmupEmbed()                                     // app.js 装配时调用一次
```
- 前端期望（后端可选增强，缺失必须降级、不得阻塞）：`chatStream` 支持 AbortSignal 取消；`memory.list` 分页参数；`fetchHostPending()`（需要你主机侧）。**未落地前前端不得假装已支持**（如停止生成按钮）。
- localStorage 键归属：`sa_mem_v1`（后端）、`sa_llm_v1`/`sa_sync_v1`（后端）、`sa_theme`/`sa_tasks_v1`/`sa_chat_v1`（前端）。互不越界写。

## 5. AB 截图验收标准（每组件独立）

- 工具：无头 Chromium 真渲染（非模拟图），产物 `report/polish-fe/<component>/`，命名 `<theme>-<state>-<WxH>.png`。
- 尺寸矩阵：主尺寸 430×932（必）+ 小屏 360×640（每组件至少首页态一张）；横屏 932×430 仅 C02/C04/C06 各一张。
- 主题矩阵：双主题全覆盖主要状态；状态矩阵按各组件「验收」条目（空/加载/错误/离线/未填 key/有数据）。
- AB 对照：每组件附与设计稿对应区域的并排图 + 逐项差距表（布局层级/间距/圆角/字号/色彩/图标/图片裁切），差距分「已修/残留+原因」。
- 真数据：截图数据必须经真链路产生（UI 操作或真 store 注入并声明），禁止改 DOM 造假数；聊天/记忆联验链路见 C04。
- 门禁：`npm run build && npm test` 通过；控制台零 error（warning 须解释）；截图与代码同批交付。

## 6. 双席 9.5 评分维度（评审用，实现者不自评）

### 体验席（权重内分项，任一硬伤可一票压到 9.5 以下）
| 维度 | 9.5 线 |
|---|---|
| 设计稿还原 | 双主题布局/间距/圆角/字号/token 与设计稿逐项对齐，AB 差距表无未解释项 |
| 灵动不塑料 | 转场/微交互/打字/骨架自然克制，无 emoji 图标、无假卡假开关假数据 |
| 状态完整 | 空/加载/错误/离线/未填 key/忙碌全有设计且文案说人话、可恢复 |
| 核心链路 | 记住→面板→召回、待办 CRUD、候选审批、BYOK 保存/测试 真机或真渲染全通 |
| 适配 | 360×640 不破版、大字体不截断、安全区/键盘正确、横屏可用 |
| 无障碍 | aria 齐、对比度 ≥4.5（小字）、触控 ≥44px、focus 可见、reduced-motion |

### 工程席
| 维度 | 9.5 线 |
|---|---|
| 组件边界 | 一组件一对文件、props/事件守约、无跨组件选择器污染、无硬编码颜色 |
| 状态管理 | store 单一真相源、角标/计数处处一致、无重复私藏状态 |
| 性能 | 长列表分页、流式增量更新不重建 DOM、图片尺寸预留、动画只动 transform/opacity |
| 健壮性 | 错误边界、异步三态、输入校验、XSS 守卫（textContent/esc）、composition 守卫 |
| 契约纪律 | 后端签名未动、可选接口降级、localStorage 键不越界、smoke/build 绿 |
| 可维护 | 零依赖保持、命名/注释说清为什么、缺陷账与残差诚实登记 |

## 7. 并行派单建议（协调者参考）

- 波次 0（地基，先行）：C01 + C14 + C02（含把过渡态 index.html 与新壳对齐、app.js 装配骨架）。
- 波次 1（并行）：C03 / C04+C05+C06（聊天三件套同人或紧耦合派单）/ C07+C08+C09（记忆三件套）/ C10 / C11 / C12 / C13。
- 每线交付：代码 + 本组件 AB 截图集 + 差距表 + 残差清单；评审双席独立打分，<9.5 回炉，协调者统一提交 git。
- 文件冲突面：`index.html`/`app.js`/`style.css` 仅 C02 动；`styles/tokens.css` 仅 C01 动；其余组件文件互不重叠，可真并行。

## 8. R2 修订口径（v2 新增，目标口径；「实现中」= 尚未达标）

### 8.1 共享层单份（C12 states / C14 primitives / C13 motion）

- 图标、`el()` 构建器、segmented、field、toast、confirm、keyframes
  **全仓单实现**：图标只走 C14 `icon()`（或 index sprite，二选一删另一套，
  不许双系统续命）；DOM 构建只走共享 `el()`；segmented/field 只走 C14；
  toast/confirm 只走 C12（组件内私造兜底删除，harness 直挂场景也走单份）；
  动画只引用 C13 `m-*` 类名，组件 CSS 不自写 `@keyframes`（确需新动画
  进 motion.css 再引用）。
- 验收口径（grep 审计，数字入报告）：组件私造图标集 = 0、`function el(`
  定义 = 1（共享层）、组件 `@keyframes` = 0、primitives/states 消费者
  覆盖全部组件；共享层死代码（如未被调用的 offline banner、双份 sprite）
  要么接线要么删除，不留假共享。
- 状态：**实现中**。R2 工程席实测：壳层已接单份（toast/confirm/composer
  集成态单份为真进步），但 primitives 消费者仅 3/14、私造图标集仍 8 处、
  `function el(` 仍 7 个组件、组件 `@keyframes` 仍 21 个。收敛完成前
  不得宣称「共享层单份」已成立。

### 8.2 主题单写权

- `body[data-theme]`、`<meta name=theme-color>`、主题持久化、store.theme
  **只有一个写者**：装配层 `applyTheme`（C02）。settings 等组件只经
  `onThemeChange(key)` 回调请求切换，**禁止直写** `document.body.dataset.theme`
  或自存主题键；update 路径与用户操作路径走同一写入口（meta/storage/store
  三处永远一致，不许一条路径只写 body）。
- 验收口径：grep `dataset.theme` 写点 = 1（装配层）；DOM 测试验 settings
  切换后 body/meta/storage/store 四处一致（只验 props 注入回调不算数）。
- 状态：**实现中**。R2 实测 settings 仍直写 body、update 路径不更新
  meta/storage，写权双头。

### 8.3 uid id（固定 id 禁令）

- 组件渲染的 DOM id **禁止固定字符串**：一律经共享 `uid(prefix)` 生成
  实例唯一 id（`aria-labelledby`/`for`/label 关联同步用同一 uid），
  双挂载/同屏多实例不撞 id。确需稳定锚点（如路由跳转目标）用
  `data-*` 属性或 class，不占用 id 命名空间。
- 验收口径：grep 组件内固定 `id=`/`id:` 字符串 = 0（白名单须逐条声明
  理由）；DOM 测试双挂载同一组件断言 id 全集无重复、label 关联正确。
- 状态：**实现中**。R2 实测 memory-panel `mem-panel-query/new`、tasks
  `tasks-new/tasks-*-h`、secretary `sec-*` 等固定 id 原样，双挂载仍撞。

## 9. R10 上帝组件接缝与排期（secretary / tasks 明说，不无声微涨）

R9 条件 1 后半句、R10 工程席复抓：connect 已真拆
（connect.js 656 + connect-sections.js 640 + read-only-view.js
162，R14 收口集成终态：connect.js 687→773 为 ctx.ui/p/config
只读 Proxy 视图补齐（preventExtensions/descriptor 陷阱、非
普通对象拒绝进视图、集合读面不漏本体，R12 工程 P3+R12-2④
已落地、R13 复评实证），773→792 为 R13-1/3 只读视图收口
（constructor.prototype 原型污染口、冻结嵌套 invariant、数组
迭代器，R14 复评实证真闭），R14 深冻结记忆增量使容器破
800 行门禁，按架构席记账把 `readOnlyUiView` 抽为独立共享件
`read-only-view.js`（162 行，深冻结 WeakSet 记忆+迭代遍历；
connect 只 import+再导出保旧口径，容器降至 656 行，sections
未动 640；分区纯度 ui/p/config 三面均强制、不再靠约定），
但 secretary / tasks 仍未拆且此前无接缝/排期明说。本节把
现状、预定接缝与触发条件钉死；**本波不真拆**——本波以稳定
收工与真机内测为先，拆分须带 AB 截图 + 真渲染回归，不与
冻结波次混跑。

### 9.1 现状（R16 修复波集成收口终态实测行数）

R15 守线条件 2 违反的账在此补齐：R16 攻坚波 app-shell
462→682（+220 抽屉）、home 415→304（B 版压缩）、primitives
684→743（+59 bindScrollFade）、base.css 186→236（滚动条
三件套+渐隐）、motion.css 352→373、app-shell.css 323→448、
home.css 555→422、memory-panel 513→515、settings-provider
484→486、connect.css 1281→1282 此前均未入账。R16 修复波
工程守卫线再增：app-shell 682→690（+8 抽屉焦点救援）、
primitives 743→767（+24 bindScrollFade 重挂/换轴）、home
304→310（+6 needYou 下限）、app-shell.css 448→449（抽屉
关闭钮热区自证注释）、props.js 299→300（删 home 死 prop
onAsk 注明）。热区审计 checked 259→306（+47，BEM 连字符
元素末词入判、盲区 50 类名逐一处置：真按钮入判、容器/徽标/
文案进 ALLOWLIST 明说，抽屉 row/chip/close 在审；并行体验
线新增 mode-seg 叠加态规则后 checked 309，mode-summary/
mode-more 按钮内文案 span 已 allowlist 明说）。

逐件实测（`wc -l`，JS/CSS 分列；下表为 R16 修复波集成
收口逐件复测终态，含抽屉件抽出后数字）：

| 件 | JS | CSS | 同账 |
|---|---|---|---|
| C01 token/base/motion | — | tokens 279 + base 236 + motion 384 | base/motion R16 增量见上 |
| C02 app-shell | 572 + drawer 201 | 497 | 修复波三线叠加曾达 742 破 700 上限，集成收口已按 9.2 抽 `app-shell-drawer.js`（201 行：装配/renderDrawer/QUICK_ASKS/Tab 焦点陷阱；容器保留 drawerOpen/setDrawer 焦点救援+回调注入），容器降至 572，家族合计 773（overhead=契约注释+ctx 构造+import/export 面）；css 480→497 为修复波并行线增量（modeBar 叠加态/抽屉热区） |
| C03 home | 316 | 429 | B 版压缩后 304，工程守卫线 +6 needYou 下限，其余并行线增量集成时说明 |
| C04 chat-stream | 838 | 238 | R16 未动 |
| C05 message-bubble | 244 | 264 | R16 未动 |
| C06 composer | 288 | 252 | R16 未动（css 微调已含在 252） |
| C07 memory-panel | 515 | 87 | +2 chips 绑渐隐 |
| C08 memory-item | 364 | 133 | R16 未动 |
| C09 memory-health | 139 | 72 | R16 未动 |
| C10 tasks | 911 | 498 | R16 未动；接缝/触发见 9.2/9.3 |
| C11 settings 家族 | settings 706 + config 671 + provider 495 + backup 666 = 2538 | 539 | R15 账 2515（699+666+484+666）；provider +2 绑 model-list 渐隐，settings.js 已破 700（并行线在改，集成时逐件复测说明） |
| C12 states | 404 | 462 | R16 未动 |
| C14 primitives | 771 | 429 | 684→743 bindScrollFade→767 重挂/换轴（并行线再 +4）；已破 700，再涨先评估抽 scroll-fade/时间格式共享件或明说豁免 |
| C15 connect 家族 | connect 656 + sections 642 + read-only-view 162 | 1282 | connect.css +1；拆 JS 未拆 CSS 同账登记，随 connect 下次改动评估按分区拆 CSS 或明说不拆理由 |
| C16 secretary | 1068 | 485 | 最大单组件，R16 攻坚波未动、修复波并行线 +6；接缝/触发见 9.2/9.3 |
| 装配层 | app.js 103 + assembly 427 + props 303 + counts 108 + stream-coalesce 36 + update-router 117 | — | props 删 home 死 prop onAsk |

secretary 结构：纯数据层约 338 行（50–388：PERMISSION_CATALOG /
norm* / normalizeSecretaryProps / deriveBriefing / relTime，零
DOM）+ mountSecretary 本体约 674 行（389 起分区渲染 + 事件
委托）。tasks 结构：纯数据层约 122 行（31–152）+ mountTasks
本体约 751 行（153 起）。connect 演进账：687+640（R11）→
773+640（R12 只读 Proxy 视图）→ 792+640（R13 收口）→
656+640+162（R14 抽 read-only-view，容器只 import+再导出）。

### 9.2 预定接缝（按什么边界拆，照 connect-sections 先例）

- **app-shell（R16 集成收口已抽）**：上限 700 行。修复波叠加
  达 742 破线后已按本接缝抽 `app-shell-drawer.js`（201 行：
  抽屉 DOM 装配 / renderDrawer 分区渲染 / QUICK_ASKS / Tab
  焦点陷阱），容器 572 行；容器保留 drawerOpen 状态、
  setDrawer 焦点救援口径与 navigate/onAsk/onMenuAction/
  onThemeToggle 回调注入，抽屉件只读 store 快照渲染、动作
  经回调上抛，不直改路由/store；已进 smoke SUBMODULES 豁免
  表（共享 app-shell.css、父件真 import 对账），833 测试+
  smoke+E2E 全绿。容器再涨先评估抽 modeBar 件或明说豁免。
- **secretary**：两步。① 先抽纯数据层为
  `secretary-model.js`（目录/归一化/简报推导/时间标签，零
  DOM、零事件），secretary.js 再导出
  normalizeSecretaryProps / deriveBriefing / relTime /
  PERMISSION_CATALOG 保旧口径——此步约减 338 行，本体降至
  约 720 行。② 若本体仍 >800 或分区继续长，再抽
  `secretary-sections.js` 纯渲染分区（hero/needYou/items/
  notifications/permissions/timeline 只读 ctx 渲染，事件仍由
  容器委托，data-act 标记不变；ctx 照 connect 已落地口径
  给 ui/p/config 只读 Proxy 视图，拆时一并收窄）。
- **tasks**：抽 `tasks-sections.js` 纯渲染分区
  （renderHead/Progress/Need/List/Host + taskRow/editRow 只读
  ctx 渲染），容器保留状态、persist、refreshHost、undo 与
  事件委托；纯数据层（parseAddInput/normalize*）随分区件或
  单独 `tasks-model.js`，拆时按哪边行数更均衡定。目标两件
  各 <700 行、mount 本体 <600 行。
- **拆分验收口径**（与 connect 同）：子模块进 smoke
  SUBMODULES 豁免表（共享父 CSS、父 JS 真 import 对账）；
  分区件纯度 grep（零 addEventListener、零
  document/window/localStorage/fetch/定时器、零 ctx 赋值）；
  家族总行数增量逐件说明（overhead 只许契约注释 + ctx 构造
  + import/export 面）；AB 截图 + 真渲染热区量测 + 全测试绿
  后才算拆完，不许只报单件行数。

### 9.3 排期触发条件（任一触发即排入当波，不再无声微涨）

1. **下波功能改动触及** secretary.js / tasks.js 任一文件：
   先按 9.2 接缝拆、后做功能改动，不许在山上继续堆。
2. **真机内测证据回收后第一波**：当前包真机验收通过后的
   首个开发波次，secretary ① 步（model 层）与 tasks 分区
   拆分排入该波（冻结解除即还账）。
3. **行数红线**：secretary >1100 行或 tasks >950 行（任一
   净增触发），当波必须拆或由评审席明说豁免理由，不许只
   报「仅 +N 行」。
4. **app-shell 红线（R16）**：app-shell.js >700 行即触发
   （现 742，R16 修复波并行线已破线）；集成收口当波先按
   9.2 抽抽屉件或明说豁免，不许带破线数字报终态。触发后
   只许缺陷真修复级小改并在交付报告报行数变化。

触发前两件只许缺陷真修复级小改（且在交付报告里报行数
变化）；新功能/新分区一律等拆分或触发条件 1 先拆后加。
