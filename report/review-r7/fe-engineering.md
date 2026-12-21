# super-agent-mobile 前端工程席独立复评 R7（换人）

- 评审对象：`695b914`（`git log`/`rev-parse` 核实），仓 `~/workspace/projects/super-agent-mobile`
- 对照：R6 工程席 9.2，`report/review-r6/fe-engineering.md` 冲 9.5 条件六条
- 方法：逐条对抗复验、自写探针（孤儿保存/测试外发、保存拒绝、保存期编辑、私密发现/测试、sync 孤儿 token、外部切私密、body 挂起、粘贴帽、预览竞态、force 生产形态、热区 22 类构造、import 图 11 类变体、/tmp 副本假绿六例）不采信自报；自跑 `npm test` 全链。只读代码，只写本报告，探针在 `/tmp/r7-fe-eng-695/`。

## 结论

**整体工程分：9.3 / 10（R6 9.2，+0.1），未达 9.5 线。16 组件无一达 9.5，最高 C02 9.4。**

六条里四条基本真落地（拆分、保存零假绿主干、热区扩审+真渲染、force 生产形态），两条留尾巴（假绿口径 registry 形态双绿、E2E 私密冷启动没做）。本波工程量是真的：settings 1957 行拆成 703+992+525、connect 手写 prim-field 22 处收敛到 mountField、全模块改名带整图指纹、热区审计 241→243 checked 且 R6 十类漏抓构造全抓、真渲染七屏量测进门禁。

没到 9.5 的原因也是真的，且多是同族残口：私密模式下点「测试连接」仍把已存 key/token 发往远程（发现拦了、测试没拦，与屏面「不发远程 API」口径冲突，探针实证）；sync 卡孤儿 token（有 token 无地址）填新主机测试/保存照样透传已存 token——llm 孤儿修了、sync 同构没修；REGISTRY 路径拼写错 build+smoke 双绿（import 边 138→137 静默减少），「坏 import 两处都红」的口径只覆盖字面量 import 形态；备份预览两次解析竞态时旧结果覆盖新预览，用户可能确认错备份。9.5 是零假绿+隐私口径全闭合，这些账不清不能放水。

## 分数表（工程席，R6 → R7）

| # | 组件 | R6 | R7 | 变化依据 |
|---|---|---|---|---|
| C01 | 主题 token + base | 9.3 | **9.3** | 未动 |
| C02 | AppShell/路由/store + 装配 | 9.3 | **9.4** | force 生产四处统一走 flushForce（deferFrame+screenEl+relatedTarget），探针生产形态同步 deliver=0、延帧后送达。扣：裸 `{force:true}` API 仍同步语义（靠注释纪律）、notify 路径延帧但无 click 竞态复查 |
| C03 | 首页 | 9.2 | **9.2** | 仅横屏 CSS。扣问候时钟签名外跨小时陈旧（未动） |
| C04 | 聊天流 | 9.3 | **9.3** | 未动。扣 777 行、逐 token 直挂 |
| C05 | 消息气泡 | 9.1 | **9.1** | 未动 |
| C06 | 输入栏 | 9.2 | **9.2** | 未动 |
| C07 | 记忆面板 | 9.0 | **9.0** | 未动。扣 update 全量查库 |
| C08 | 记忆条目 | 9.1 | **9.1** | 未动 |
| C09 | 记忆健康度 | 9.1 | **9.1** | 未动 |
| C10 | 日程/任务 | 9.0 | **9.0** | 未动，893 行未拆 |
| C11 | 设置/BYOK | 9.0 | **9.2** | 升：真拆三件（703/992/525）、孤儿保存/测试前置拦截（探针 saveCalls=0/fetches=0）、async 保存拒绝人话报错不假报、测试 body 挂起罩 timeout、私密发现本层拦截明说、粘贴 20MB 帽、预览走引擎 previewBackup 单源。扣：私密测试连接仍外发（P2）、sync 孤儿 token 透传（P2）、预览竞态旧覆盖新（P2）、保存期编辑被回填冲掉（P3）、provider 件 992 行塞 llm+sync 双状态机 |
| C12 | 状态体系 | 9.2 | **9.2** | 未动 |
| C13 | 动画转场 | 9.2 | **9.2** | 未动 |
| C14 | 基础件与图标 | 9.3 | **9.3** | mountField 被 connect 真复用是加分项，但 update(patch) 只更新 value/error/hint/disabled/placeholder，label/icon/required 变更静默不生效（规格半更新），不升档 |
| C15 | 连接中心 | 9.0 | **9.1** | mountField 四字段真接（pairCode/address/token/authToken，secret 变体掩码/去空格随共享层）、prim-field 手写 22→1 处（注释）。扣：仍 1468 行全仓最大组件、分区 HTML+syncFields 双轨、authToken spec 无 id 靠自动生成 |
| C16 | 贴身秘书 | 9.1 | **9.1** | 组件未动。扣 1060 行、回调引用变化全量重建 |

整体 9.3 按六维：组件边界 9.1（R6 8.9，拆分真做但 connect 1468/tasks 893/secretary 1060 三座大山未动、settings 家族总量反涨）、状态管理 9.3、性能 9.2、健壮性 9.3（body/孤儿/私密发现收口，私密测试+sync 孤儿新入账）、契约纪律 9.3（假绿主干清零，registry 形态残口）、可维护 9.4（566 测+真渲染门禁+import 图单口径）。

## R6 冲 9.5 条件六条逐项判定

| # | 条件 | 判定 | 证据 |
|---|---|---|---|
| 1 | settings 供应商区+备份区拆独立模块（回落千行内）、connect mountField | **基本真做** | settings 1957→703，settings-provider 992、settings-backup 525，三件均 <1000；无循环 import（provider/backup 不回引 settings，backup 只引 primitives+动态 import 引擎）；connect mountField 4 字段、prim-field 手写 22→1。但见下方「拆分真伪」：总量 2220>1957、provider 件名实不符（llm+sync 双状态机）、settings 再导出三符号仓内零消费者 |
| 2 | 保存零假绿：await+catch、孤儿前置拦截保存/测试同口径、测试 body 罩 timeout、私密明说不发起发现 | **主干真修，残两口** | 探针 A：孤儿保存 saveCalls=0 不假报、测试 fetches=0，占位明说「重新填这家的 key」；探针 B：非孤儿 async 保存拒绝（落盘失败）报「保存没成功」保留填写；探针 H：body 永挂 200ms timeout 后 settle 报超时不恒 busy；探针 F2/F3：私密同家点击+填 key 防抖 discoverCalls=0 且明说暂停。残口：私密点测试连接真发（P2）、sync 孤儿 token 透传（P2）——同族口径没闭合 |
| 3 | 假绿清零：子模块带版本、NO_BUILD 删/诚实、smoke 对账 import 目标 | **主干真做，registry 残口** | /tmp 副本复跑：子模块改动整图指纹 07712ae0→595fb7fd 全模块 URL 变、裸名副本删除；坏静态 import build exit 1+smoke exit 1；`SA_SMOKE_NO_BUILD=1` 直接红明说；src 改未 build 时 smoke 先 build 指纹现算。但 REGISTRY 路径拼错（`components/settigns.js`）build+smoke 双绿、边数 138→137 无人报（P2）；动态拼接 import 同样双绿 |
| 4 | 热区再扩（scale/zoom/matrix/min/clamp/pt/vh/:where/@layer/后代属性）+修 `--tap*` 前缀+allowlist 跨行对账；或真渲染兜底 | **真做** | 探针 R6 十类构造全抓（scale/zoom/--tap-small/calc(var(--tap)-24px)/:where/通配/@layer/后代属性/min/clamp/pt/vh）；allowlist JS 注释 companion 不算、跨行整段判定、模板 button/role=button 抓；tap-render-check 七屏真渲染量测进 e2e-gate（自跑 22/15/15/12/43/16/21 可见可点均 ≥44）。新构造残漏见 P3 |
| 5 | force 生产形态护 click | **真做（按 R6 开的方子）** | assembly 四处异步 force（主机/权限/drain/清痕全屏）统一 flushForce 传 deferFrame+screenEl+relatedTarget；探针生产形态同步 updates=0、延一帧后=1。残：延一帧只护「帧内落 click」，长按跨帧仍可能被换节点（R6 方子本身的下限）；裸 force API 同步语义靠注释 |
| 6 | E2E 私密冷启动进 settings 步；粘贴帽；预览单源 | **两真一未做** | 粘贴 >20M 字符探针：previewCalls=0 前置拒绝；预览校验/计数走引擎 previewBackup、UI 不手抄（来源分布仅展示统计）。但 integration-e2e.mjs 本波零改动、仍 14 步，私密是会话内点开关，无「私密落盘→冷启动→进 settings」步 |

## 拆分真伪（条件 1 深挖）

真边界部分：backup 件最干净（525 行，只引 primitives，deps 6 个回调，引擎动态 import，handle 只有 `{box}`）；provider 区状态（pendingProtocol/discoverySeq/keyTypedForProvider）全收进 provider 件，settings 只传字段句柄+回调；无循环 import。

搬家/耦合部分：

- **总量反涨**：settings 家族 703+992+525=2220 行 > R6 单文件 1957。拆分止血了单文件，但功能总量没降，provider 件 992 行贴着千行线，下一个功能塞进去就破。
- **名实不符**：`settings-provider.js` 后半是 `createConfigState`——llm 与 sync 两张配置卡共用状态机（sync 与供应商无关），deps 袋约 20 个字段（pillLlm/pillSync/syncSummary/providerSection/两卡 UI/两组按钮/两组字段…），state 对象被 settings 外部直接改（`llmState.store=`、`llmState.inflight?.abort()`）。这是「按行数切」不是「按域切」：配置卡状态机应独立成件或回 settings，provider 件只留供应商区。
- **再导出滥用（轻）**：settings.js:51-52 再导出 mountProviderSection/createConfigState/mountBackupSection，仓内 src/tests 零消费者（grep 核实）。死表面积，删。
- **connect 只换字段层**：1468 行（R6 1470）基本没瘦，mountField 是真复用但组件本体（分区渲染/配对/派单/管理）仍是上帝组件；syncFields 每 render 全量 querySelectorAll+update 规格，与分区签名渲染双轨并行。

## 本波新抓

- **P2 私密模式测试连接仍外发已存 key/token**：探针 D/D2 实证私密开着点 llm「测试连接」fetch 1 次且 Authorization 带已存 key；sync 测试同样带 token 发主机。发现路径本层拦截明说、测试路径不设防，而屏面文案是「私密模式开着：不发远程 API」。用户当场点击有自担成分，但与发现口径自相矛盾、与隐私承诺冲突。修法：test handler 私密态前置拦截明说（或明说「测试会真发一次」二次确认），llm/sync 同口径。
- **P2 sync 孤儿 token 透传新主机**：探针 E 实证已存 cfg 有 token 无 base 时填新主机地址，测试连接把已存 token 发往新主机、保存把 token 绑到新主机（saveCalls token 原样保留）。llm 孤儿态修了占位+validate 双拦，sync 卡 validate 只拦 isLlm，占位仍是「已保存，留空不改」误导。修法：validate 孤儿/换 origin 拦截扩到 sync（token 只绑已存 origin）。
- **P2 registry 形态坏路径双绿**：/tmp 副本把 assembly REGISTRY 的 `components/settings.js` 拼成 `settigns.js`，build exit 0、smoke PASS，import 边 138→137 静默减少——extractSpecifiers 只认 knownPaths 内的路径字符串，拼错的字符串不在表内就当普通字符串放行，运行时点进该屏才爆。动态拼接 import（`import('./does-'+'not-exist.js')`）同双绿。E2E 七屏装配能兜住现有七条 registry，但 smoke 口径文案「坏 import 两处都红」不成立。修法：registry 形态字符串（`components/*.js` 等路径样）不在 knownPaths 即报错；边数与上版对账或动态 import 非字面量明说拒绝。
- **P2 备份预览竞态旧覆盖新**：探针 J 实证两次 stageImport（粘贴连点/文件+粘贴），先发起的 previewBackup 后 resolve 时 pendingImport 被旧备份覆盖，预览摘要从 222 条变回 111 条。用户按新预览的印象点确认（尤其 replace 二次确认）可能导入错备份。修法：stageImport 代际序号，旧结果丢弃。
- **P3 保存期编辑被回填冲掉**：探针 C 实证 save 在途时改模型名，resolve 后 fillFromStore 把编辑冲回已保存值且报「已保存」，编辑静默丢失。修法：保存期禁用字段或 resolve 后比对草稿。
- **P3 外部 update 切私密不取消在途发现**：探针 G 实证 props update privateMode=true 时不调 cancelDiscovery（开关点击路径调了），在途发现晚到结果照常渲染上屏；llm pill 也不 refresh。修法：update 私密变化与开关路径同处理。
- **P3 热区新构造残漏**：探针 22 类中 R6 清单全抓，但 clip-path:inset(12px)（44px 盒裁成 20px 热区，渲染量测 rect 也看不见）、transform:scale(var(--s))/scale(calc(.5))/zoom:var(--z)、CSS 嵌套规则 `.wrap{.x-btn{height:20px}}`（checked=0）、自定义属性作用域泄漏（`.other{--h:100px}` 覆盖 `.x-btn{--h:20px}` 的求值）、max-block-size、flex:0 0 20px 均漏。真渲染兜底覆盖 flex/嵌套的最终尺寸（冷启动可见面），clip-path 与展开态不在兜底内。allowlist 的 `<a class=...>` 模板与 classList.add 后补类也不对账（口径下限已明说后者）。
- **P3 预览来源分布与总数可自相矛盾**：探针 I 引擎 counts.items=3、payload 5 条时摘要「共 3 条…来源：手动记的 5 条」。来源统计含无效条目、counts 不含，真实备份有无效条目时就会出现。修法：来源分布按 counts 口径过滤或标注含无效。
- **P3 mountField.update 半更新**：connect syncFields 每 render 传全规格，但 update 只生效 value/error/hint/disabled/placeholder，label/icon/required 变化静默丢弃（如 tier 切 cloud 后 token 必填星号不更新，靠分区重建才对）。规格契约应明说或补齐。

## 实测证据

- `npm test` 自跑全链 exit 0（43s）：**566/566 pass（声称属实）、smoke PASS（src 44 files / css links 18 / tap-targets 243 checked / dist 56 files / import 138 边对账、整图指纹 07712ae0）、E2E PASS 14 步真 Chromium、tap-render 七屏 PASS**。全链后 git status 无源码 churn（仅既有未跟踪目录）。
- 自写探针（/tmp/r7-fe-eng-695/，未入库）：settings 十例（A 孤儿保存/测试、B 保存拒绝、C 保存期编辑、D/D2 私密测试外发、E sync 孤儿、F2/F3 私密发现、G 外部切私密、H body 挂起、I 粘贴帽+来源矛盾、J 预览竞态）；force 生产形态/裸 force/notify 三形态；热区 22 类+allowlist 6 例；import 图 11 类变体；/tmp 副本假绿六例（子模块改名、坏静态 import、registry 拼错、动态拼接、NO_BUILD、陈旧 src）。
- 量化：settings/provider/backup/connect/secretary/tasks/chat-stream = 703/992/525/1468/1060/893/777 行；connect mountField 4 字段、prim-field 手写 1 处；settings 再导出 3 符号零消费者；integration-e2e 零改动仍 14 步。

## 冲 9.5 条件

1. 隐私口径闭合：私密态测试连接（llm+sync）拦截明说或二次确认明说真发；sync 孤儿/换 origin token 与 llm 同口径前置拦截；外部 update 切私密取消在途发现。
2. 假绿残口清零：registry 形态路径字符串不在 knownPaths 即 build 红、动态 import 非字面量拒绝或明说、import 边数异常减少要报。
3. 备份预览竞态代际丢弃；来源分布与 counts 同口径；保存期编辑不被回填冲掉。
4. 拆分收尾：createConfigState 从 provider 件剥离（provider 回落供应商域）、删死再导出、connect 本体拆分或至少派单/管理分区独立；settings 家族总量止涨。
5. 热区补 clip-path/scale-var/嵌套/max-block-size，或渲染量测扩到展开态+clip 判定；mountField.update 规格全生效或契约明说。
6. E2E 补私密冷启动进 settings 步（私密落盘→reload→进设置屏文案+零发现）。

当前 9.3 是「六条四条真落地、工程量扎实，但隐私同族残口+registry 假绿+预览竞态各留一笔」的分数。离 9.5 差的不是再拆一刀，而是把已修口径的同构变体一次清完——这正是 R6→R7 又出现的新账模式（llm 修了 sync 没修、发现拦了测试没拦、字面量 import 红了 registry 没红）。
