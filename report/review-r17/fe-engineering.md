# super-agent-mobile 前端工程席独立复评 R17（换人）

- 评审对象：`d7ebfb5`（R16 修复波集成收口），仓 `~/workspace/projects/super-agent-mobile`，833 测试
- 对照：R16 工程席 9.4 守线失败，`report/review-r16/fe-engineering.md` 必须改三条
- 方法：只读评审，未改代码。自跑全链 `npm test`（833 单测 + smoke + e2e-gate 15 步 + tap-render 七屏 + `verify-apk --require`）一遍全绿；build 双跑 dist 全树 sha256 一致（`aae...`）；smoke 单跑（tap-targets 311、154 import 边、53 模块全可达、整图指纹现算一致）；自写对抗探针 `/tmp/r17-fe-eng/{blind,probe-audit,probe2,probe3}.mjs`（未入库）：全仓 button 类名枚举对审计谓词、缩高复测、抽屉焦点陷阱逃逸、bindScrollFade 重挂变体。截图 `~/.cache/r17/shots/`（e2e 真渲染 12 张自跑 + 320 抽屉开态等 12 张在册，抽屉/秘书屏目视核过）。真机未验，非本席背书。

## 结论

**整体工程分：9.5 / 10（R16 9.4，回线达标）。**

R16 两压线项实质闭合：①抽屉 row/chip/close 进静态审计面，缩高探针必红，checked 259→311；②行数账 §9.1 逐件表与 `wc -l` 实测逐件对上，app-shell 按接缝抽 `app-shell-drawer.js`（742→572+201），容器保留状态/焦点救援、抽屉件回调上抛不直改 store，边界干净。P3 批大半真闭（bindScrollFade 重挂重观察/换轴、抽屉焦点救援三式、needYou 分项下限、onAsk 死 prop）。

但「热区审计盲区清零」宣称被本席证伪一角（P3，非压线）：全仓 button 类名枚举发现 3 个真按钮仍不在审计谓词内——`sec-stat`（尾词 stat）、`sec-capture__tile`（tile）、`settings__model-refresh`（refresh），无伴随基类，缩到 20px 静态审计 checked=0 不红。与 R16 抽屉的区别：三者当前尺寸合规（`--tap`/`6.5rem`/`--tap`）且 secretary/me 两屏在 e2e tap-render 真渲染量测面内（可见可点 16/43），不是零机器证据，故不重演 P2 压线；但病根未除——审计靠类名白名单猜可点性，新按钮起名不在词表就静默逃逸，本波「逐一处置 50 类名」仍漏 3 个就是证据。修法不是再加三个词，是加 markup 枚举守卫（见必须改 1）。

其余新抓全 P3：行数账叙述层多处旧数字未同步、settings/primitives 双破 700 无接缝触发、抽屉 aria-modal 焦点陷阱在焦点落抽屉外时可逃逸、bindScrollFade 重挂不重绑时观察器仍死、verify 仍不报 versionCode 差、checked 回归断言下限松（≥306 vs 实测 311）。

## 分数表（工程席，R16 → R17）

| # | 组件 | R16 | R17 | 变化依据 |
|---|---|---|---|---|
| C01 | 主题 token + base | 9.4 | **9.4** | 未动面；motion.css 373→384 增量叙述未入账（表内 384 实测对） |
| C02 | AppShell/路由/store + 装配 | 9.3 | **9.4** | 抽屉抽件 572+201、焦点救援三式实证、抽屉三件进审计；aria-modal 陷阱焦点在抽屉外可 Tab 逃逸（P3）、家族合计 773 overhead 已明说 |
| C03 | 首页 | 9.3 | **9.4** | needYou 分项下限真闭、onAsk 死 prop 清；316 行 |
| C04 | 聊天流 | 9.3 | **9.3** | 未动 838 |
| C05 | 消息气泡 | 9.2 | **9.2** | 未动 244；流式 innerHTML 观察照旧 |
| C06 | 输入栏 | 9.2 | **9.2** | 未动 288 |
| C07 | 记忆面板 | 9.0 | **9.0** | 515 未动 |
| C08 | 记忆条目 | 9.1 | **9.1** | 未动 364 |
| C09 | 记忆健康度 | 9.1 | **9.1** | 未动 139 |
| C10 | 日程/任务 | 9.1 | **9.1** | 911 未动，接缝排期照旧 |
| C11 | 设置/BYOK | 9.5 | **9.4** | settings.js 699→706 破 700 仅注「并行线在改」无接缝/触发；model-refresh 审计盲区；家族 2538 |
| C12 | 状态体系 | 9.2 | **9.2** | 未动 404 |
| C13 | 动画转场 | 9.2 | **9.2** | motion 384，按压弹簧/reduced 有静态闸 |
| C14 | 基础件与图标 | 9.4 | **9.4** | bindScrollFade 重挂（重绑路径）/换轴真闭；重挂不重绑观察器仍死（P3）；primitives 771 破 700「再涨先评估」无触发线 |
| C15 | 连接中心 | 9.5 | **9.5** | 守：656+642+162、css 1282 同账登记 |
| C16 | 贴身秘书 | 9.2 | **9.2** | 1068；sec-stat/capture-tile 静态审计盲区（e2e 真渲染兜底，P3） |

整体 9.5 按六维：组件边界 9.4（抽屉抽件正向，settings/primitives 破线无接缝）、状态管理 9.5、性能 9.2（观察照旧）、健壮性 9.5（无 P1/P2，压线项闭合）、契约纪律 9.4（行数表准、叙述层旧数未同步、盲区宣称过头）、可维护 9.5（833 全链自跑绿、build 可复现）。

## R16 必须改逐项判定

| # | 条件 | 判定 | 证据 |
|---|---|---|---|
| 1 | 热区审计尾段口径统一，抽屉三件进审计面，checked 涨幅+allowlist 入账 | **闭合（残差 P3）** | `isInteractiveClass` 末词入判、尺寸/kill 两面共用谓词；探针缩 drawer-row/chip/close 至 20px 必红；checked 311 自跑属实，allowlist 逐条注明。残差：sec-stat/tile/model-refresh 三真按钮仍盲（见新抓 P3-1），checked 断言 ≥306 松于实测 311 |
| 2 | §9.1 行数账更新逐件实测，app-shell 给接缝/上限 | **闭合（残差 P3）** | 逐件表与 wc -l 全对（app-shell 572+drawer 201、primitives 771、home 316、base 236、motion 384 等）；§9.2 接缝+§9.3 红线在册。残差：叙述层旧数（§9.3.4「现 742」、checked「309」、motion 373/home.css 422/provider 486/config 666 与表内终态差额未说明）、settings 706/primitives 771 破 700 无接缝触发 |
| 3 | P3 批顺手清或明说下限 | **大半闭** | bindScrollFade 重挂重观察（moObs/roObs 1→2 探针实证）+换轴生效；抽屉 goto/快捷问/外部路由焦点救援给抽屉钮、切主题不误伤；needYou=max(needYou,分项和)；onAsk 死 prop 清、壳抽屉 onAsk 保留。未闭：verify 不报 versionCode 差（HEAD 提交数 24、包 23，verify 输出无此项；rebase/浅克隆口径 docs 已明说） |

## 本波新抓清单（全 P3，无 P1/P2）

- **P3-1 热区审计仍漏 3 真按钮，「盲区清零」宣称过头**：`sec-stat`/`sec-capture__tile`/`settings__model-refresh` 尾词 stat/tile/refresh 不在 INTERACTIVE_TAIL、无伴随类；探针：三类 20px 规则 checked=0 零违规，真实 secretary.css/settings.css 缩 `.sec-stat`/`.settings__model-refresh` min-height 至 20px 全量审计仍 PASS。当前合规且 e2e tap-render 覆盖 secretary/me 可见面，故 P3。病根是白名单猜名：本席枚举法（JS 中 `el('button',…)` 类名 × 谓词 × allowlist）一次抓全，仓内无此守卫。修法：三词入表 + 把枚举对账做成测试（新 button 类名不在谓词/allowlist 即红），否则下个新按钮重演。
- **P3-2 行数账叙述层旧数未同步**：§9.3.4「现 742」应为 572（红线已解除未更新）；§9.1 正文 checked 停在 309（实测 311，mode-toggle 等并行增量未追记）；motion 373→384、home.css 422→429、settings-provider 486→495、settings-config 666→671、app-shell.css 449→497 的差额正文未逐件说明（表内终态准）。账的表对了、话没跟上，下波读者按正文对账会误判。
- **P3-3 settings/primitives 双破 700 无接缝触发**：settings.js 706（表注「并行线在改，集成时说明」但集成终态仍 706、无接缝）、primitives 771（「再涨先评估抽件或豁免」无触发条件）。app-shell 刚立的「破线当波抽或明说豁免」口径没套到这两件。给接缝+触发或明说豁免理由，二选一落字。
- **P3-4 抽屉 aria-modal 焦点陷阱可逃逸**：Tab 陷阱 handler 只挂 drawer 元素；焦点落在抽屉外（点抽屉非按钮区→body、或程序移焦到抽屉钮）时 Tab 不被拦（探针两式 prevented=false），键盘焦点可进 scrim 后被遮屏，与 aria-modal 宣称不符。修法：陷阱挂 document（抽屉开时）或焦点落外时拉回首件。
- **P3-5 bindScrollFade 重挂不重绑观察器仍死**：摘除断开后同节点重挂但不调 bindScrollFade，MO/RO 不重观察（探针 moObs/roObs 停 1），仅 scroll/manual refresh 能对账，内容/尺寸变化不再触发渐隐更新。仓内现用法重挂均伴随 render 重绑，未爆；契约明说「重挂必须重绑」或 refresh 时检测 observing=false 自愈。
- **P3-6 verify 不报 versionCode 差**（R16 P3 残差）：verify-apk 只验现存包证书，npm test 绿易被读成当前代码已验签；HEAD 提交数 24 vs 包 versionCode 23 无机器提示。verify 顺带打印两者差即可。
- **P3-7 checked 回归断言松**：dom-r16b 断言 `checked >= 306`，实测 311，审计面悄悄丢 5 条仍绿。钉到 ≥311（或精确值+增量说明）。

## 构建/测试工程面

- **自跑全链绿**：`npm test` exit 0 = 833 单测 + smoke PASS（tap-targets 311、import 154 边、53 模块全可达、指纹现算一致）+ e2e-gate 15 步 PASS（tap-render 七屏可见可点 13/15/15/12/43/16/21 均 ≥44px）+ verify-apk `--require` PASS（证书 1089c560…）。
- **构建可复现**：build 双跑 dist 全树 sha256 一致。
- **测试判别力**：dom-r16b 缩高/焦点/needYou 均为真行为断言非正则；弱面是 checked 下限松（P3-7）与无 markup 类名枚举守卫（P3-1），审计覆盖面仍靠人记词表。
- **假绿面总评**：连续五波无日常形态运行时假绿；本波残差是宣称面（盲区清零）大于证据面一角，已有 e2e 兜底，定级 P3 不压线，但枚举守卫不补，下波同类宣称仍不可信。

## 必须改清单（守 9.5 / 冲 9.6 条件）

1. 热区审计补 stat/tile/refresh 三词 + markup button 类名枚举守卫入测试（新类名不在谓词/allowlist 即红）；checked 断言钉 ≥311；「盲区清零」类宣称以枚举守卫绿为据。
2. §9 叙述层同步终态（§9.3.4 现值、checked 311、motion/home.css/provider/config/app-shell.css 差额逐件一句）；settings 706/primitives 771 给接缝+触发或明说豁免。
3. P3 批：抽屉陷阱 document 级、bindScrollFade 重挂自愈或契约明说、verify 报 versionCode 差。

当前 9.5 是「R16 两压线项真闭合、抽屉抽件边界干净、833 全链自跑绿、build 可复现，残差为三真按钮静态盲区（有 e2e 兜底）+ 账面叙述旧数 + 焦点陷阱逃逸等 P3」的分数。真机账仍悬，非本席面不重复扣分。
