# super-agent-mobile 前端工程席独立复评 R6（换人）

- 评审对象：`3d1683a`（`git log` 核实），仓 `~/workspace/projects/super-agent-mobile`
- 对照：R5 工程席 9.2，`report/review-r5/fe-engineering.md` 冲 9.5 条件六条
- 方法：逐条核代码、自跑 `npm test` 整链（含 smoke 前置 build + e2e-gate 真 Chromium）、自写探针（settings boundOrigin/在途取消+晚到结果/孤儿 key 保存与测试/私密同家点击/缓存指纹展示/测试连接 body 挂起、providers body 三路挂起、router force 生产形态、热区 15 类构造、/tmp 副本 NO_BUILD 陈旧/坏 import/子模块裸名）不采信自报。只读代码，只写本报告。

## 结论

**整体工程分：9.2 / 10（R5 9.2，持平），未达 9.5 线。16 组件无一达 9.5，最高 C01/C02/C04/C14 9.3。**

六条里两条真落地：key 三变体 UI 接线（boundOrigin 防抖捕获、base/key 编辑双取消、showCachedModels 传 typed key 验指纹，探针 A/B/G 全过）、providers body 超时/取消 + 缓存展示绑 keyFp（探针三路挂起全 settle）。但三条原地没动（假绿口径、热区、force——`scripts/` 与 `update-router.js`/`assembly.js` 本波零改动，探针逐项复现 R5 残差），一条倒退：settings 拆分没做，导出/导入 UI 又塞进同一文件，1397→**1957 行**反超 connect 成全仓最大，上帝组件合计 3927→4487 行。

持平而非升分的原因还有新抓：孤儿 key 保存被 llm 层拒绝时，settings 不 await 不 catch 照报「已保存」（用户面假绿，探针 H 实证 + unhandledRejection）；孤儿 key 点「测试连接」把已存 key 发往新填 origin（保存拒、测试发，口径自相矛盾）。9.5 要求零假绿，这账比 R5 还多了一笔。

## 分数表（工程席，R5 → R6）

| # | 组件 | R5 | R6 | 变化依据 |
|---|---|---|---|---|
| C01 | 主题 token + base | 9.3 | **9.3** | 未动。仍扣 `*` 藏滚动条、`:focus{outline:none}` 依赖 focus-visible |
| C02 | AppShell/路由/store + 装配 | 9.3 | **9.3** | memory 屏 writePause/privateMode 进 props 签名+ROUTE_DEPS（暂停横幅不刷新根因真修）、modeBar 长文案 is-long。扣：force 生产四处仍不传 relatedTarget/screenEl，探针生产形态同步 deliver=true，click 竞态只护构造形态（R5 条件 5 后半未做） |
| C03 | 首页 | 9.2 | **9.2** | 未动。扣问候时钟签名外跨小时陈旧 |
| C04 | 聊天流 | 9.3 | **9.3** | 未动。扣 777 行、逐 token 直挂 |
| C05 | 消息气泡 | 9.1 | **9.1** | 未动 |
| C06 | 输入栏 | 9.2 | **9.2** | 未动 |
| C07 | 记忆面板 | 9.0 | **9.0** | 未动。扣 update 全量查库 |
| C08 | 记忆条目 | 9.1 | **9.1** | 未动 |
| C09 | 记忆健康度 | 9.1 | **9.1** | recovery 进签名比对、暂停文案去重。工程面小修不升档 |
| C10 | 日程/任务 | 9.0 | **9.0** | 未动，893 行未拆 |
| C11 | 设置/BYOK | 9.0 | **9.0** | 升的：key 三变体 UI 接线全落地（探针 A/B/G）、导出/导入 UI 工程质量过关（20MB 帽/防重入/替换二次确认/预览校验/错误人话映射）。扣的：1957 行全仓最大、供应商区+备份区双未拆（抽取边界仍是注释）、孤儿保存假报「已保存」（P1）、孤儿测试连接外发已存 key（P2）、测试连接 body 挂起不 settle（P2）、私密同家点击仍发起发现调用（P2-10 原样）。升降相抵 |
| C12 | 状态体系 | 9.2 | **9.2** | 未动 |
| C13 | 动画转场 | 9.2 | **9.2** | 未动。组件 @keyframes 0 维持 |
| C14 | 基础件与图标 | 9.3 | **9.3** | 未动 |
| C15 | 连接中心 | 9.0 | **9.0** | 未动：1470 行、mountField 0 处、prim-field 手写 22 处 |
| C16 | 贴身秘书 | 9.1 | **9.1** | 未动。扣 1060 行、回调引用变化全量重建 |

整体 9.2 按六维：组件边界 8.9（settings 反涨 560 行，边界维不升反降）、状态管理 9.3（memory 签名补全）、性能 9.2、健壮性 9.2（body/绑定变体清，保存假绿+测试外发新入账）、契约纪律 9.2（假绿口径三件套原样 + 保存假报）、可维护 9.3（524 测+E2E 14 步；坏 import 不设防封顶）。

## R5 冲 9.5 条件六条逐项判定

| # | 条件 | 判定 | 证据 |
|---|---|---|---|
| 1 | settings 供应商区拆独立模块、connect mountField | **未做且倒退** | settings 1397→1957 行（导出/导入 UI ~560 行同文件新增），供应商区仍只有 374 行「抽取边界标记」注释；connect 1470 行未动、mountField 0 处、prim-field 手写 22 处。上帝组件 settings/connect/secretary 合计 4487 行 |
| 2 | key 绑定补变体（typed 绑 origin/编辑取消在途/孤儿拒换绑/私密明说） | **基本真修，残两口** | 探针 A：填 key 后改 base 到 evil origin，防抖发现带 `boundOrigin=https://api.deepseek.com` 交 llm 层零出站拒绝；探针 B：base/key 编辑 cancelCalls +2、在途 signal 真 abort、晚到 stale 结果不渲染不覆写模型名。孤儿 key llm 保存层拒换绑真修，但 UI 层新洞：保存假报成功（P1）、测试连接仍外发（P2）。私密同家点击仍发起 discoverModels 调用靠下层拒（探针 E，R5 P2-10 原样） |
| 3 | 假绿口径清零（子模块版本/NO_BUILD 诚实/import 对账） | **未做** | `scripts/` 本波零改动。/tmp 副本探针三件套全复现：子模块改动只换入口名（app.d322ce60→app.87ef5a3b），`components/settings.js` 等子模块裸名 URL 不变，缓存可配旧子模块；src 改了未 build，`SA_SMOKE_NO_BUILD=1` smoke PASS，与注释「陈旧/被改产物照样红」矛盾；坏 import（`./does-not-exist.js`）build exit 0 + smoke exit 0 |
| 4 | 热区再扩 + 修 `--tap*` 前缀误判 | **未做** | `audit-tap-targets.mjs` 零改动。探针 15 类构造：scale 独立属性/zoom/scaleY/matrix/`--tap-small`/`calc(var(--tap)-24px)`/`:where(button)`/`*`/`@layer`/后代属性选择器 10 类全漏；min/clamp/pt/vh 仅被 padding 兜底误抓，换 cursor:pointer+padding 构造即漏（4/4）。checked 239→241 是新按钮入账，不是审计扩面 |
| 5 | force flush 生产形态护 click | **未做** | `update-router.js`/`assembly.js` 零改动。生产四处 force（assembly:121/135/267/290）仍只传 `{force:true}`，探针生产形态同步 deliver=true。异步刷新撞正点按钮仍可吞 click |
| 6 | providers 收尾（body 超时/缓存展示绑指纹/E2E 私密冷启动） | **基本真修** | 探针：json 永挂 timeout 300ms→kind=timeout（303ms settle）、reader 永挂外部 abort→aborted（151ms）、错误体永挂→timeout（302ms），另有 1MiB body 上限 too-large 明说。缓存展示：showCachedModels 传 typed key、llm 层指纹不一致返回 null、面板清旧列表（探针 G：换账号 key 后旧模型按钮不残留）。残：E2E 仍无私密冷启动进 settings 步（integration-e2e 未改，14 步同 R5） |

## 本波新抓

- **P1 孤儿 key 保存假报「已保存」**：已存 cfg 有 key 无 base 时填新 origin+模型、key 留空点保存，settings validate 因 `snapshot.base` 为空不拦，组装参数透传已存 key 调 `store.save()`；真 llm.save 是 async 且拒换绑抛 gov/rejected，settings 保存 handler 不 await 不 catch，继续 `fillFromStore` + 状态卡报「已保存：m-new @ …」。探针 H（async save 语义）实证 UI 假报 + unhandledRejection。用户以为配好了，实际没落盘，重启即丢。且不限孤儿态：任何 llm.save 拒绝（落盘失败等）同路假报。修法：save handler 改 async await + catch 人话报错，validate 补孤儿态前置拦截。
- **P2 孤儿 key 测试连接外发已存 key**：同孤儿态点「测试连接」，探针 D 实证向新填 origin 发请求且带已存 key 的 Authorization 头。保存路径明说拒绝换绑、测试路径却真发，绑定不变量自相矛盾；用户自填地址有自担成分，但占位文案「已保存，留空不改」在孤儿态下是误导。修法与 P1 同处：validate 孤儿态（hasSecret && !snapshot.base && base 非空）要求重填 key，保存/测试同拦。
- **P2 测试连接 body 挂起不 settle**：settings 测试路径 `await res.json()` 裸等，timeout 只 abort fetch signal、不罩 body 读取。探针 F：timeoutMs=200、json 永挂，700ms 后仍「正在测试连接…」无超时文案，按钮/状态恒 busy。providers 发现路径本波已修同类，测试路径漏网。修法：body 读取 race abort，与 providers 同口径。
- **P2 私密同家点击仍发起发现调用**（R5 P2-10 原样）：探针 E 私密+已存 MiniMax 点 MiniMax 钮，settings 以已存 key+远程 base 调 store.discoverModels，靠 llm 层拒绝兜底。生产不外发，但 settings 层不设防、用户看到报错而非「私密暂停」明说。
- **P3 粘贴导入无大小帽**：文件导入有 20MB 帽，粘贴文本 stageImport 无长度上限即 JSON.parse+预览全量遍历。粘贴源是用户自己，风险低，但与文件路径口径不一致，顺手对齐。
- **P3 备份预览解析与引擎双份**：settings parseBackupPreview 自行复刻 kind/schema/checksum/items 校验（checksum 函数是 import 共用，结构校验是手抄）。引擎 schema 升版时预览口径会漂移，预览说能导、引擎拒（或反之）。拆分时应收敛到引擎 parseBackup 单份。

## 实测证据

- `npm test` 自跑整链 exit 0：**524/524 pass（单测复跑确认）、smoke PASS（src 42 files / css links 18 / tap-targets 241 checked / dist 49 files，整图指纹现算一致）、build 入口 app.d322ce60.js 整图指纹 9043a7e7、E2E PASS 14 步真 Chromium**（含日程/设置/私密文案/横屏/控制台零 error）。整链后 git status 无 dist churn。
- 自写探针（/tmp，未入库）：settings 八例（A boundOrigin 捕获、B 编辑双取消+晚到不渲染、C 同步抛错无人接、D 孤儿测试外发、E 私密同家发起、F 测试 body 挂起、G 缓存指纹展示、H async 保存假报）；providers body 三路挂起；router force 生产形态同步 deliver；热区 15+4 类构造；/tmp 副本假绿三例（NO_BUILD 陈旧绿、坏 import 双绿、子模块裸名）。
- 量化：settings/connect/secretary 1957/1470/1060 行（合计 4487，R5 3927）；connect mountField 0 处、prim-field 22 处；组件 @keyframes 0；`scripts/`、`update-router.js`、`assembly.js`、`connect.js` 本波零改动（git diff 核实）。

## 冲 9.5 条件

1. 拆分真做且止血：settings 供应商区按已有边界标记拆独立模块、备份区拆独立模块（文件回落千行内）、connect 表单改 mountField；再往 settings 塞功能前先拆，边界维已 8.9。
2. 保存路径零假绿：save handler await+catch 人话报错、validate 孤儿态前置拦截（保存/测试同口径）、测试连接 body 读取罩 timeout/abort、私密态 settings 层明说不发起发现。
3. 假绿口径清零：子模块 import 带版本（hash 改名或 `?v=`）、SA_SMOKE_NO_BUILD 删或注释改诚实、smoke 对账 dist import 目标存在性。
4. 热区再扩：scale/zoom/scaleY/matrix/min/clamp/pt/vh/:where/@layer/后代属性选择器，修 `--tap*` 前缀误判，allowlist 对账跨行+注释不算 companion；或口径文案再收窄并真渲染量测兜底入 E2E。
5. force flush 生产形态护 click：assembly force 调用传 relatedTarget/screenEl，或 router 对 force 默认延一帧；仓内测补生产形态断言。
6. E2E 补私密冷启动进 settings 步；粘贴导入补大小帽、备份预览解析收敛引擎单份。

当前 9.2 是「key 变体与 body/指纹真收口、但拆分倒退+假绿三件套原样+保存假报新入账」的分数：两条条件落地扎实，9.5 的零假绿还差上面六条，第 1、2、3 条是结构账不是补丁账。
