# super-agent-mobile 前端工程席独立复评 R8（换人）

- 评审对象：`652a217`（`git log` 核实），仓 `~/workspace/projects/super-agent-mobile`
- 对照：R7 工程席 9.3，`report/review-r7/fe-engineering.md` 冲 9.5 条件六条
- 方法：逐条对抗复验、自写探针不采信自报（私密双卡手填/防抖期切私密、sync 孤儿手填/换端口/同 origin 换 path、预览取消/在途确认/replace armed 重置/来源矛盾、保存失败期编辑/保存期改非法 base/保存期切预设、外部切私密关后恢复、热区 24 类构造、/tmp 副本变异 14 例）；自跑 `npm test` 全链。只读代码，只写本报告，探针在 `/tmp/r8-fe-eng/`、副本 `/tmp/r8-copy/`。

## 结论

**整体工程分：9.4 / 10（R7 9.3，+0.1），未达 9.5 线。16 组件无一达 9.5，最高 C02 9.4。**

六条里四条半真落地：隐私口径全闭合（私密双卡测试零外发、sync 孤儿同构、外部切私密全路径）、registry/动态 import 假绿主干清零、预览竞态+来源口径+保存期编辑、热区 R7 清单全抓、E2E 私密冷启动真进门禁。本席全部对抗探针无一抓到 P2——R7 那种「llm 修了 sync 没修」的同族残口这一波没有复发，这是真进步。

没到 9.5 只剩一类账：**拆分收尾（条件 4）整条没动且倒退**。settings-provider 992→1071 行破千行线、settings 家族总量 2220→2370 继续涨、`createConfigState` 仍塞在 provider 件里名实不符、死再导出原样保留、connect 1469 行未拆。加上 mountField.update 半更新未修（条件 5 后半）、registry 互换双绿残口。9.5 要的是边界也干净，现在功能口径干净了、结构账还在涨，不能放水。

## 分数表（工程席，R7 → R8）

| # | 组件 | R7 | R8 | 变化依据 |
|---|---|---|---|---|
| C01 | 主题 token + base | 9.3 | **9.3** | 未动 |
| C02 | AppShell/路由/store + 装配 | 9.4 | **9.4** | registry 拼错/删行/裸名/query/大写全红（build 或 smoke 孤儿对账），动态拼接/变量/模板 build 红。扣：registry 两条互换（home↔me）build+smoke 双绿、靠 E2E 兜；裸 `{force:true}` 同步语义仍靠注释 |
| C03 | 首页 | 9.2 | **9.2** | 仅 CSS。扣问候时钟跨小时陈旧未动 |
| C04 | 聊天流 | 9.3 | **9.3** | 脚注成因文案（体验账），777→838 行，逐 token 直挂未动 |
| C05 | 消息气泡 | 9.1 | **9.1** | 未动 |
| C06 | 输入栏 | 9.2 | **9.2** | 未动 |
| C07 | 记忆面板 | 9.0 | **9.0** | 待确认成因展示（体验账），update 全量查库未动 |
| C08 | 记忆条目 | 9.1 | **9.1** | 同上，工程面未动 |
| C09 | 记忆健康度 | 9.1 | **9.1** | 未动 |
| C10 | 日程/任务 | 9.0 | **9.0** | 未动，893 行未拆 |
| C11 | 设置/BYOK | 9.2 | **9.4** | 升：私密双卡测试拦截零外发（含手填新 key/token）、sync 孤儿/换 origin 与 llm 同口径、预览代际守卫+确认绑当前预览、保存期编辑保留明说、外部切私密全处理——探针 A–Q 全过。扣：provider 件 1071 行破线、createConfigState 名实不符、家族总量 2370、解析在途无 busy/取消 |
| C12 | 状态体系 | 9.2 | **9.2** | 未动 |
| C13 | 动画转场 | 9.2 | **9.2** | 未动 |
| C14 | 基础件与图标 | 9.3 | **9.3** | primitives 本波零改动，mountField.update 仍只生效 value/error/hint/disabled/placeholder，label/icon/required 静默丢弃（R7 P3 原样） |
| C15 | 连接中心 | 9.1 | **9.1** | 1469 行基本未动（+1），本体未拆、syncFields 双轨未动 |
| C16 | 贴身秘书 | 9.1 | **9.1** | 未动，1060 行 |

整体 9.4 按六维：组件边界 9.0（R7 9.1，provider 破千行+家族涨 150 行，connect/tasks/secretary 三座大山原样）、状态管理 9.4、性能 9.2、健壮性 9.5（隐私/竞态/保存期探针全过、无 P2）、契约纪律 9.4（假绿主干清零，互换残口）、可维护 9.4（611 测+E2E 15 步+真渲染门禁）。

## R7 冲 9.5 条件六条逐项判定

| # | 条件 | 判定 | 证据 |
|---|---|---|---|
| 1 | 隐私闭合：私密测试拦截、sync 孤儿同口径、外部切私密取消发现 | **真做** | 探针 A 私密+手填新 key/token 双卡测试 fetch=0；C 私密填 key 防抖 1.4s 发现=0；D 防抖在途外部切私密发现=0；L 外部切私密拦截→关后恢复真发（0→1）；M sync 测试在途外部切私密 signal aborted；E sync 孤儿手填新 token 测试只发新 token（旧 token 不在 header）、保存绑新 token；F 换端口留空 save/fetch=0/0；G 同 origin 换 path 放行绑原 token（口径正确）；B 私密保存本地照常落盘 |
| 2 | 假绿残口：registry 拼错 build 红、动态非字面量拒绝、边数减少要报 | **基本真做** | /tmp 副本变异 14 例：registry 拼错 build=1；拼接/变量/模板 import build=1；assembly 形态模板挪到 settings build=1；动态字面量目标不存在 build=1；删 registry 行/裸文件名拼错/带 query/大写 .JS 均 smoke=1（孤儿对账）；字面量带 options、注释路径样正常绿。残口：home↔me 互换双绿（P3）；文案路径样字符串 `docs/guide.js` 误报 build 红（口径代价，明说在案） |
| 3 | 预览竞态代际丢弃；来源同口径；保存期编辑不冲 | **真做** | 探针 N 新解析在途旧预览 hidden（确认不可达）、新解析报错旧预览不复活；O replace armed 后新预览重置回 merge；P 来源 5 条 vs 总数 3 条明说「含无效条目对不上」；I 保存失败+保存期编辑草稿保留报「保存没成功」；J 保存期改非法 base 恢复+明说未保存+再保存被拦（saveCalls 仍 1）；K 保存期点预设 base/protocol 恢复、明说未保存、旧 key 不透传新 origin |
| 4 | 拆分收尾：createConfigState 剥离、删死再导出、connect 拆、总量止涨 | **未做且倒退** | settings-provider 992→**1071**（破 R6 定的千行线）、settings 703→722、backup 525→577，家族 2220→**2370**；createConfigState 仍在 provider 件后半（llm+sync 双状态机，settings 外部直改 `llmState.store=`/`inflight.abort()`）；settings.js:51-52 三符号再导出仓内仍零消费者；connect 1468→1469 |
| 5 | 热区补 clip/scale-var/嵌套/max-block 或渲染扩；mountField.update 全生效 | **热区真做，mountField 未做** | 探针 24 类：R7 清单全抓（clip inset 裁到 20px、polygon 不可证、scale(var/calc)、zoom:var、嵌套/& 组合、max-block-size、flex-basis、var 作用域泄漏、祖先 var 不可证），tap checked 243→245；primitives 零改动，update 半更新原样 |
| 6 | E2E 私密冷启动进 settings 步 | **真做** | integration-e2e 14→15 步：私密开→清账本→Page.reload 真冷启动→进 settings 明说暂停→填 sync 目标→刷新发现+双测试连接→等 2s mock 账本为零才过。自跑全链该步 PASS 且截图产出 |

## 拆分边界再审（条件 4 深挖）

本波修复全是往现有文件里加守卫，没有一刀拆分：provider 件吃下私密拦截+sync 孤儿+保存期编辑三波逻辑涨 79 行破千行，backup 吃下竞态+条数句涨 52 行。守卫本身写得干净（代际序号、draftAtSave 比对都是单点收口），但结构账的趋势是反的：

- **provider 件名实问题加重**：1071 行里供应商区与 llm/sync 双配置状态机继续混居，下一个功能再塞必破 1100。R7 开的方子（createConfigState 独立成件或回 settings）一字未动。
- **死表面积保留**：settings.js 再导出 mountProviderSection/createConfigState/mountBackupSection，grep 仓内 src/tests 零消费者，删它是一行事，留了两波。
- **connect/tasks/secretary** 1469/893/1060 三座大山两波未动；connect 的 mountField 复用是真收敛，但本体分区渲染+配对+派单+管理仍是上帝组件。
- 公平说：settings 家族三件之间无循环 import、backup deps 干净的真边界还在；问题是总量与单件上限，不是耦合失控。

## 本波新抓

- **P3 registry 条目互换双绿**：副本把 home/me 两条 file 互换，build=0 smoke=0（两模块都可达、路径都存在），运行时进 home 屏找 mountHome 才爆。E2E 七屏装配实际兜得住（mount 缺失即红），所以只是 smoke 口径下限：registry 的 mounts 声明没被静态对账。修法：build 期核 mounts 符号在目标模块 export 表内，或明说靠 E2E。
- **P3 路径样字符串误报**：组件代码里写普通字符串 `'docs/guide.js'` 即 build 红（bad-registry）。口径在 import-graph 头注明说了，是防拼错的代价；但用户面文案将来引用路径样文本会踩。修法：白名单机制或文案侧约定，明说即可。
- **P3 备份解析在途无 busy/取消**：stageImport 在途时旧预览被清、状态卡无「解析中」、取消钮随预览区 hidden 不可达（探针 H 证实取消只能在预览上屏后点，代际 bump 防晚到复活的路径实际走不到在途态）。大文件解析慢时用户面对静默。修法：解析中状态明说+取消可达（bump stageSeq 的逻辑已现成）。
- **P3 热区残漏新构造**：探针 24 类中 `all:unset`（清掉 height）、`pointer-events:none`、`content-visibility:hidden`、`transform:translateY(-30px)`、负 margin 重叠均不抓。前三者让元素不可点但 rect 仍 44px，真渲染量测也看不见；后两者是位移非缩小。当前仓内无此用法，属审计下限，明说即可。
- **P3 mountField.update 半更新（R7 遗留）**：label/icon/required 变更静默丢弃，connect syncFields 靠分区重建兜底。规格契约应明说或补齐，两波未动。

无 P2。本席探针覆盖的隐私/竞态/保存/假绿面全部守住。

## 实测证据

- `npm test` 自跑全链 exit 0（约 47s）：**611/611 pass（声称属实）、smoke PASS（src 44 files / tap-targets 245 checked / dist 56 files / import 138 边 / 49 模块全可达）、E2E PASS 15 步真 Chromium（含私密冷启动步）、tap-render 七屏 PASS**。全链后 git status 无源码 churn（仅既有未跟踪目录与 review-r8 报告目录）。
- 自写探针（/tmp/r8-fe-eng/，未入库）：settings 探针 A–M（私密手填/保存/防抖/防抖期切、sync 孤儿手填/换端口/同 origin、预览取消、保存失败期/非法 base/切预设、外部切恢复、sync 在途 abort）+ N–Q（预览在途确认不可达、armed 重置、来源矛盾标注、导入完成清预览）；热区 24 类构造；/tmp 副本（src+scripts+tests+assets，node_modules 软链）变异 14 例逐例 build+smoke，恢复后基线双绿。
- 量化：settings/provider/backup/connect/secretary/tasks/chat-stream = 722/1071/577/1469/1060/893/838 行；settings 家族 2370（R7 2220、R6 单文件 1957）；再导出 3 符号零消费者；primitives/connect 本波改动 0/+1 行。

## 冲 9.5 条件

1. 拆分真收尾：createConfigState 从 provider 件剥离独立（provider 回落供应商域且 <1000）、删死再导出、connect 本体至少派单/管理分区独立；settings 家族总量止涨并回落。
2. mountField.update 规格全生效（label/icon/required）或契约明说半更新+connect 不靠重建兜底。
3. registry mounts 静态对账（互换也红）或明说 E2E 兜底口径；路径样字符串误报给白名单/约定。
4. 备份解析在途 busy 明说+取消可达；热区 all:unset/pointer-events/content-visibility 抓或明说下限。

当前 9.4 是「功能口径全闭合、探针无 P2，但结构账倒退」的分数。离 9.5 差的不是再修一波守卫，而是把条件 4 这笔拖了两波的拆分账真还了——再往 provider 件里塞一波修复，它就 1150 行了。
