# super-agent-mobile 前端工程席独立复评 R16（换人）

- 评审对象：`42eae2d`（R16 攻坚波集成收口），仓 `~/workspace/projects/super-agent-mobile`
- 对照：R15 工程席 9.5 守线，`report/review-r15/fe-engineering.md` 守线条件三条
- 方法：只读评审，未改代码。自跑全链 `npm test`（813 单测 + smoke + e2e-gate 15 步 + `verify-apk --require`）一遍、单测再跑一遍、build 双跑哈希、smoke/audit 单跑；自写对抗探针 `/tmp/r16-fe-eng/probe{,2,3,4,5,6}.mjs`（未入库）打 bindScrollFade 生命周期、home 计数一致性、抽屉焦点、热区审计逃逸面（含 /tmp 副本缩抽屉行高复测全量审计）。截图 `~/.cache/r16/shots/`（e2e 真渲染 37 张，首页 B 版目视核过）。真机未验，非本席背书面。

## 结论

**整体工程分：9.4 / 10（R15 9.5，守线失败，差 0.1），未达 9.5 线。**

本波四线代码面本身扎实：首页 B 版 home 415→304 真压缩、抽屉焦点陷阱/Esc/签名早退齐全、滚动条三件套全局+容器本地双钉、E4 verify 进默认链且 `--require` 不假绿、versionCode 提交数派生 fail-explicit、迁桥 transport 明说不冒充、813 测自跑属实、build 双跑字节一致。

压线两项，都是「宣称闭合面被证伪」类，按 R13–R15 定级口径（假绿一票否决针对日常重构形态与宣称闭合面）：

1. **P2 热区审计对抽屉新面全盲**：`isInteractiveClass` 只认 BEM 元素尾段全名（`tailOf` 取 `__` 后整段），`app-shell__drawer-row`/`__drawer-chip`/`__drawer-close` 尾段是 `drawer-row` 等，不在 INTERACTIVE_TAIL、也不以 btn 结尾 → checked=0。探针实证：/tmp 副本把 `.app-shell__drawer-row` min-height 3.9rem→1.9rem（≈30px），全量 `auditTapTargets` 仍 PASS、checked 259 不变。当前真值合规（row 62px、chip `var(--tap)`），且 e2e tap-render 量不到关闭态抽屉——即抽屉热区目前**零机器证据**，只靠人眼。盲区非本波新造（全仓同形态逃逸类名 50 个，含 prim-chip/sec-chip/settings__theme-opt 等存量），但本波把主导航新面放进了盲区、集成口径仍报「热区审计 PASS 259」，宣称面与证据面对不上。
2. **行数账未落（R15 守线条件 2 违反）**：docs §9.1 仍是「R15 收口集成终态」数字——primitives 账 684 vs 实测 743（+59 bindScrollFade）、settings-provider 484 vs 486、connect.css 1281 vs 1282；app-shell 462→682（+220，+48%）与 home 415→304、app-shell.css 323→448、home.css 555→422、base.css 186→236 均未入账，「组件细账」在 measure.md/README 只有名目无细账表。R15 条件 2 原文「再涨逐件落账」，本波最大单件涨幅（app-shell）恰未落。

其余新抓全 P3（见下）。无 P1。修掉 P2 + 补账即可回 9.5，不需要动功能代码。

## 分数表（工程席，R15 → R16）

| # | 组件 | R15 | R16 | 变化依据 |
|---|---|---|---|---|
| C01 | 主题 token + base | 9.3 | **9.4** | 滚动条三件套（scrollbar-width/-ms/webkit+width0 二道闸，html/body 单列）+ 六态边缘渐隐 mask，dom-r16a 静态闸逐容器对账；base 186→236 未落账扣在总账不重复扣件 |
| C02 | AppShell/路由/store + 装配 | 9.5 | **9.3** | 抽屉实现质量高（visibility 闭态不可达、Tab 陷阱、签名早退保焦点/滚动、切主题不关抽屉），但 462→682 未落账、抽屉三类名热区审计全盲（P2 主责面）、goto/快捷问/外部路由后焦点滞留 aria-hidden 抽屉（P3） |
| C03 | 首页 | 9.2 | **9.3** | B 版真压缩 415→304、css 555→422，计数差额明说、错误态不报数、焦点找回；needYou<分项和时总数与分项对不上（P3）；props 仍传已删 onAsk 死 prop（P3） |
| C04 | 聊天流 | 9.3 | **9.3** | 未动 838；chat 屏正确不绑渐隐 |
| C05 | 消息气泡 | 9.2 | **9.2** | 未动 244；流式 innerHTML 观察照旧 |
| C06 | 输入栏 | 9.2 | **9.2** | css 微调；键盘顶起增量闸+滞回+html --app-h 同步有 dom-r16a 静态闸 |
| C07 | 记忆面板 | 9.0 | **9.0** | 513→515（chips 绑渐隐+refresh），未落账 |
| C08 | 记忆条目 | 9.1 | **9.1** | 未动 364 |
| C09 | 记忆健康度 | 9.1 | **9.1** | 未动 139 |
| C10 | 日程/任务 | 9.1 | **9.1** | 911 未动（css 微调），接缝排期照旧 |
| C11 | 设置/BYOK | 9.5 | **9.5** | 守：家族 2515→2517（provider 484→486 绑 model-list 渐隐），settings.js 699 仍贴线；+2 未落账记总账 |
| C12 | 状态体系 | 9.2 | **9.2** | 未动 404 |
| C13 | 动画转场 | 9.2 | **9.2** | motion 352→373（转场方向/按压弹簧/reduced 补全有静态闸），未落账 |
| C14 | 基础件与图标 | 9.5 | **9.4** | bindScrollFade 状态机/被动监听/rAF 合并/MO 对账设计好，menu 图标进注册表；但摘除断开后重挂不重观察、重绑换轴被忽略（P3×2），primitives 684→743 未落账 |
| C15 | 连接中心 | 9.5 | **9.5** | 守：迁桥接线 transport 明说、队列超限 detail 映射 oversize、飞书 session 次选保留 fetch 并明说；connect 三件未涨，css 1281→1282 |
| C16 | 贴身秘书 | 9.2 | **9.2** | 未动 1062，仍最大单组件；§9 接缝/触发条件照旧 |

整体 9.4 按六维：组件边界 9.3（home 真瘦身正向，app-shell +48% 成新大件且无接缝说明）、状态管理 9.5、性能 9.2（气泡观察照旧；bindScrollFade 对每屏 subtree MO + rAF 读 scrollHeight，渲染期逐帧布局读，当前量级可接受记观察）、健壮性 9.4（无 P1，P2 为守卫盲区非运行时故障）、契约纪律 9.2（行数账整波未更新、热区宣称面大于证据面）、可维护 9.5（813 测+smoke+E2E+verify 全链自跑绿，build 可复现）。

## R15 守线条件逐项判定

| # | 条件 | 判定 | 证据 |
|---|---|---|---|
| 1 | P3 批顺手清（CSS 转义扩函数伪类名/属性名、计时负载口径、includes 落契约） | **全清**（ecd361c 已落地，本席复探） | dom-r15 转义整面回归在册；本席探针 `:\6eot(.is-hidden)`/`:\69s(.is-hidden,.other)` 小热区真抓；governance 计时改中位数+中位比值；契约 C14 已明说 `view.list.includes(本体)` 为 false |
| 2 | settings 699 贴线、connect.css、secretary/tasks 接缝，再涨逐件落账 | **违反** | §9.1 仍 R15 数字；app-shell +220、primitives +59、home −111、base +50、motion +21、provider +2、memory-panel +2、connect.css +1 均未入账（实测表见结论 2） |
| 3 | 真机/E4 两账仍悬（非本席面） | **E4 部分清** | verify 进 npm test 默认链 `--require`（缺 APK/无 apksigner 链红明说，本席全链自跑 PASS）；versionCode 提交数派生、git 不可用 fail-explicit 不回退 1；debuggable 显式、release 自用签名明说。残差见 P3 批。真机仍悬，不重复扣分 |

## 本波新抓清单

### P2（压线，必须改）

- **P2 热区审计 BEM 连字符元素盲区**：`scripts/audit-tap-targets.mjs` `isInteractiveClass`（84 行）尾段全名匹配，`__drawer-row/__drawer-chip/__drawer-close` 等 50 个类名逃逸（探针枚举：含 prim-chip、sec-chip、settings__theme-opt/thumb/check、tasks__need-row、connect__need-item 等存量真按钮类，其中部分靠伴随基类规则间接受审、部分与抽屉同为零证据）。/tmp 副本缩抽屉行至 1.9rem 全量审计仍 PASS（checked 259 不变）为证。修法：尾段再按 `-` 切末词入判（hasInteractiveTail 已有此口径，1009 行 kill 证据面在用——两面口径不一致正是病根），或元素名含交互词尾即入审；修后 checked 应涨、allowlist 需逐条复核新增误报（drawer-pill 等装饰件走 ALLOWLIST 注明）。同时 e2e tap-render 建议加开抽屉态量测一屏，静态+真渲染双证据。

### P3（不压线，顺手清）

- **P3 bindScrollFade 摘除后重挂观察器死亡**：update 在 wasConnected 后摘除即 disconnect MO/RO，但 WeakMap 条目保留；节点重挂后 bindScrollFade 只 refresh 一次、不重 observe（探针计数 moObs/roObs 停在 1）。仓内现用法（屏容器/抽屉/chips/model-list）均为常驻节点、chips 重建走新节点，故未爆；修法：disconnect 时删 WeakMap 条目，或 rebind 时检测已断开重建观察。
- **P3 bindScrollFade 重绑换轴被忽略**：已绑节点 `bindScrollFade(n,'y')` 后 dataset.scrollFade 仍 'x'（探针实证），注释只说「重复 bind 只刷新」未明说轴不可变；契约明说或支持换轴二选一。
- **P3 抽屉关闭焦点滞留**：goto 行/快捷问点击与外部路由变更均 `setDrawer(false,{focus:false})`，焦点留在 aria-hidden+visibility:hidden 的抽屉内（探针三式全中；装配层 sendText/navigate 无焦点落点接力）。键盘/读屏用户 Tab 起点在不可见区。修法：非主题动作关闭时焦点给抽屉钮或目标屏首个可聚焦件。
- **P3 home needYou 小于分项和时账对不上**：counts needYou=1、candidate=3、overdue=2 时屏面「需要你 1 件事 / 3 条记忆等你确认 · 2 条待办已逾期」（探针实证），rest 负数未处理。store 口径正常时不发生，但契约红线是「总数与分项必须对得上」，normalize 应 `needYou=max(needYou, candidate+overdue)` 或差额负数明说。垃圾计数（NaN/Infinity/负数/字符串）屏面干净，探针通过。
- **P3 home 死 prop**：props.js:252 仍传 onAsk，B 版 home 已删该 prop（契约已更新），装配层未同步清理，无害但契约面不一致。
- **P3 E4 残差明说项**（集成口径已大半明说，补两点）：①仓内 APK versionCode 22、HEAD 提交数 23——包由集成前一提交打出，verify 只验现存包证书不验新鲜度（verify-apk.mjs 注释已明说），但 npm test 链绿易被读成「当前代码已验签」，建议 verify 顺带报 APK versionCode vs HEAD 提交数差。②versionCode 提交数派生在 rebase/squash/浅克隆下单调性不保、SA_VERSION_CODE 非数字靠 gradle 抛错（fail-explicit 可接受），docs 明说一句即可。
- **P3 观察 bindScrollFade 性能面**：每屏 subtree MutationObserver + rAF 内读 scrollHeight/clientHeight，列表屏高频渲染时逐帧强制布局；当前数据量级无感，长列表（记忆千条）真机帧率账未验，与 measure.md 真机残差同账。
- **P3 观察 summary 断行**：430 宽截图总结句「喜欢…」跨行拆词（{br} 语义断行未罩住该变体），体验席面，仅登记。

## 构建/测试工程面

- **自跑全链绿**：`npm test` = 813/813 单测（0 skipped，单测另跑一遍同数）+ smoke PASS（tap-targets 259、import 149 边、52 模块全可达、整图指纹现算一致）+ e2e-gate 15 步 PASS（七屏真渲染热区 ≥44px，抽屉不在量测面见 P2）+ verify-apk `--require` PASS（证书 1089c560…）。813 构成账 770+10+16+6+9+2 与 README 一致，声称属实。
- **构建可复现**：build 双跑 dist 全树 sha256 一致（7616c756…），registryMountErrors 静态对账在删 dist 前判定，REGISTRY 七屏 mounts 与新 home 契约无冲突。
- **测试判别力**：新套件 dom-home-b 9 例真 DOM 行为断言（抽屉动作接线/Esc/焦点/细提示四态）非纯正则；dom-r16a 逐容器三件套对账是真守卫（新容器漏本地规则会红）；dom-e4 含口令包裹往返+错钥/篡改必红。弱面：dom-r16a 接线例为源码正则（bindScrollFade 调用点），行为面靠状态机单测+量测记录；抽屉热区无任何一层证据（P2）。
- **假绿面总评**：连续四波无日常形态运行时假绿；本波 P2 是守卫覆盖面假绿（审计 PASS 的宣称范围大于实际检查范围），且与行数账未更新同属「集成收口账面纪律」松动——代码没退步，账退步了。

## 必须改清单（回 9.5 条件）

1. 热区审计尾段口径统一（末词入判），checked 涨幅与 allowlist 复核入账；抽屉行/chip/关闭钮进入静态审计面（或 e2e 开抽屉真渲染量测，二选一至少一层，推荐两层）。
2. §9.1 行数账更新到 R16 终态逐件实测（app-shell 682 须给接缝/上限说明：抽屉已占约 220 行，下次再涨先抽 drawer 件或明说豁免；primitives 743、home 304、base 236、motion 373 一并落账）。
3. P3 批顺手清或逐项明说下限（bindScrollFade 重挂/换轴、抽屉焦点落点、needYou 下限、onAsk 死 prop、verify 报 versionCode 差）。

当前 9.4 是「四线代码面过审、813 全链自跑绿、build 可复现，但热区审计对抽屉新面全盲（P2）+ 行数账整波未落（守线条件 2 违反）」的分数。两项都是账面/守卫面修复、不动功能，修完复探即可回 9.5；真机账仍悬，非本席面不重复扣分。
