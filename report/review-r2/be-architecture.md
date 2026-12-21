# 后端架构与状态机席独立复评 R2（super-agent-mobile @ ac4820f）

评审席：架构/状态机（换人复评，双席合同 ≥9.5，本席独立打分）。
方法：读 R1 报告（`report/review-r1/be-architecture.md`，整体 8.8 @ e55c5e2）；
审 e55c5e2→ac4820f 的 src/tests/docs diff；实跑全量测试与 E2E；
自写对抗探针（/tmp，未改仓内代码）复跑 P0 五条并加变体（跨渠道佐证拼凑、
导入 version 毒化、Lamport 棘轮、秘书未 load 全写面枚举），P1 抽查。

## 结论先行

**整体 9.1 / 10（R1 8.8，+0.3），未达 9.5。**
P0 五条的原始剧本全部被切断：同源 dream 跨天不再自证、导入 evidence 钳 1、
sync 转正形状豁免删除、秘书未 load 先写显式拒绝、同步队列有出站触发且
入队改版本 diff 全覆盖。这批修复是真功夫，不是贴膏药。
压住 9.5 的是三件事：① 佐证「独立性」只数渠道种类，dream+llm-extract+
import/sync/test 三个全不可信渠道（甚至 test）拼满 3 种即可无 trusted
自动转正——渠道 ≠ 来源独立性，同一句原话/同一个模型幻觉经三条管道回来
仍是同一份证据；② R1 的 P1 清单大半未动（llm 动态兜底双真相源、secret
判据六份副本、connect 1524 行无转移表、recall 写放大、门面竞态），且契约
文档零更新，新语义（evidence_sources、undo-restore、秘书 M10）全在代码里
私自演进；③ 本轮新抓同族残差：导入 version 毒化未钳（sync 钳了、import
漏了）、drainNative 在 app 层从未被调用（原生捕获只进不出，与 R1 P0-5
同型）、sync 水合期入队竞态、秘书 syncNativeAlarms 未 load 可清原生闹钟。

## 测试数字（本席实跑，非引用）

| 项 | 结果 |
|---|---|
| `npm test` | **358 tests，pass 357，fail 1**：`tests/llm.test.mjs:298` idle 超时重试计数 3≠2；单跑 llm 全文件 29/29 绿——并行负载下时序 flaky。提交信息称 358/358，本席一跑即红一条，门禁稳定性本身扣分 |
| `npm run test:e2e` | **E2E PASS 9 步**，控制台零 error（mock 模型；截图副作用已还原） |
| 对抗用例入仓 | governance 同源跨 10 天/换名刷独立性、sync E1 全伪造、storage E2/E2a、secretary 未 load/损坏/flush/drain 两阶段、facade P0-5 两条——R1 P1-13 基本兑现；但 governance:450 把「dream+llm+import 三源转正」写成了期望行为（见 P0-1 残差） |

## P0 五条复跑（探针实测）

| # | R1 剧本 | R2 结果 |
|---|---|---|
| P0-1a | dream 同文跨 3 天自证转正 | ✅ 切断：candidate、evidence=1、sources=[dream]、days 只记首日；未知来源换名全折叠 unknown，不刷独立性 |
| **P0-1b 变体** | dream+llm-extract+import（跨 2 天）/ +sync / +test | ❌ **三组全自动转正 active conf=0.7，零 trusted 参与**。import/sync 是传输渠道、test 是测试渠道，都不是认识论独立来源；同一内容导出再导入、主机回声、分享捕获都能凑第三源 |
| P0-2 | 导入 dream evidence=999 → govern 转正 | ✅ 切断：evidence=1、sources=[dream]、days=[导入日]、candidate conf 钳 0.6；flags 入境重算，manual 冒充+secret 文本亦降级 |
| **P0-2 变体** | 导入 version=999,999,999 | ❌ **接受且 db.lamport 跳到 999,999,999**（storage.js sanitizeImportedItem version 无上限、importBackup lamport 取 max）。P1-8 只在 sync 侧钳了，导入侧同族漏网；此后本机全部新 version 在毒化区、队列 op_id 与裁决一并污染 |
| P0-3 | sync remote dream+verified/conf0.9、evidence 形状伪造 | ✅ 切断：candidate、verified=false、conf≤0.6、evidence=1、sources 只记自身、days≤1；import/unknown 同钳；absolute/secret 入境重算降级，verified 自报不豁免 |
| P0-3 边界 | remote manual/chat-rule/undo-restore 冒充 | ⚠️ 仍直达 active（manual 还带 verified=true）。这是 R1 认可的信任边界（保真靠 source 本身、主机被攻陷=失守），不算回归；但 undo-restore 是本轮新加的 trusted 枚举，远程可达面又宽了一格，契约未记录此边界 |
| P0-3b | Lamport version=999,999,999 | ✅ 拒绝（skipped=1，本地时钟不动）；⚠️ 但上限是「本地+1e6/轮」的相对窗：探针连送 3 轮贴上限条目，时钟被棘轮推到 3,000,000——单条毒化防住了，持续棘轮没有绝对上限或速率约束 |
| P0-4 | 秘书未 load 先写覆盖持久化 | ✅ 切断：createReminder/Task/captureText/enqueueConfirmation/setNotificationPrefs/ingestNotifications 全显式抛错，旧提醒完好；load 损坏后写抛 store-corrupt 且原文保留；tick 未 load 返回 warning 不执行 |
| **P0-4 变体** | syncNativeAlarms / tickTasks 未 load | ⚠️ 两者无 assertLoaded：syncNativeAlarms 未 load 时 plan=[] 直接下发原生 `scheduleReminders({reminders:[]})`，等于清掉已持久化提醒的全部原生闹钟（app 现调用点在用户操作后，窗口小但守卫缺口真实）；tickTasks 直接导出、未 load 静默空跑、且自身变更不 persist（靠 tick() 顺带 touch 才落盘） |
| P0-5 | syncNow app 层未接线、入队漏对手 | ✅ 闭环：app.js 连接成功/回前台/联网/启动四触发 flushMemorySync（connected 门 + 在途合并）；门面入队改版本快照 diff，approve 对手 superseded、govern 变更、prune 删除转 forget op 全覆盖，superseded-absorbed 无版本变化不入队；facade 两条对抗用例入仓 |
| **P0-5 同族** | secretary.drainNative 接线 | ❌ `src/` 内除模块本身零调用——分享/小组件/通知原生捕获在 app 层从未 drain，两阶段 ack 做得再好也是只进不出的死信箱（与 R1 的 sync 队列同型）。governNow 同样无 app 调用（启动预热 govern 在，周期 govern 无触发） |

补充探针：`sanitizeRemoteItem(raw, now, {local:true})` 是导出函数，local 模式
保留 active/verified/evidence=3——当前仅 buildEntry 本机入队使用、远端路径
不传，但把「免钳制开关」放在导出签名上是给未来调用方的脚枪，9.5 的模块
边界应把 local 净化拆成不导出的内部函数。

## 十模块逐件架构分（R1 → R2）

| # | 模块 | R1 | R2 | 判语 |
|---|---|---|---|---|
| M1 | storage.js (1117) | 9.0 | **9.2** | 导入钳制/flags 重算、bak 清痕、原生降级 fail-closed+明文回迁都是硬修复；扣导入 version/id/vec 长度无上限（毒化与存储 DoS 面）、整信封全量重写 |
| M2 | embedding.js (579) | 9.2 | **9.2** | 本轮零改动；主线程推理、单例可变状态照旧 |
| M3 | recall.js (311) | 9.3 | **9.3** | harmful-suspect 召回闸补上；浅拷贝共享引用照旧 |
| M4 | governance.js (1357) | 8.6 | **9.1** | evidence 改派生值（=独立渠道数）、同源重复零增益、undo-restore 独立枚举；扣渠道≠独立性（transport/test 计数）、存量 db 自报 evidence_sources/days 在 govern normalize 仍全采信（本机文件篡改面）、admit 全表 classify |
| M5 | extraction.js (443) | 8.9 | **9.0** | 祈使前缀规则/LLM 双层共用剥离；动态 import 兜底照旧 |
| M6 | llm.js (1033) | 8.7 | **8.9** | 私密模式 fail-closed（无本地端点拒绝发送、远程 key 不出门）、harmful 消息剔除；扣 ~170 行动态兜底双真相源未拆、时序用例并行 flaky |
| M7 | sync.js (1067) | 8.5 | **9.1** | 转正豁免删除、入境全钳、Lamport 相对上限、私密闸；扣 local:true 导出脚枪、水合期入队竞态（hydrate 重置 queue 后异步读回，期间 enqueue 的 persist 与读回互相覆盖，旧 op 可丢）、棘轮无绝对上限 |
| M8 | security.js (1077) | 9.0 | **9.2** | 私密单一真相源闸、清痕三本账 verified 口径诚实；扣 secret 判据仍未收敛为全仓单一真相源（本模块是源头却没人全引用） |
| M9 | connect.js (1524) | 9.1 | **9.1** | 私密闸+出站净化接入；1524 行上帝模块、setState 仍无转移表守卫（`state = next; emit()` 靠调用点自觉） |
| M10 | secretary.js (1190) | 8.4 | **9.0** | 水合守卫、flush reject 不假成功、drain 两阶段 ack、分享来源降级；扣 syncNativeAlarms/tickTasks 守卫缺口、schema v1 无迁移路径（不认识即隔离，升级即锁死）、整状态单 JSON |
| — | 门面组装（memory/api/secretary.js + app 接线） | 8.3 | **9.0** | 版本 diff 入队+syncNow 四触发是真闭环；扣 drainNative/governNow 未接线、add 私密 TOCTOU（检查在 await 嵌入前）、importBackup 与在途 add 持旧 store 互覆、recall 每次整信封 saveDb+串行重嵌阻塞（P1-6/7 未动） |
| — | **整体** | 8.8 | **9.1** | 未达 9.5 |

## P1 抽查（R1 清单逐条）

| R1 项 | 状态 |
|---|---|
| P1-6 门面竞态 | ⚠️ 部分：correct 期间 forget 经 diff 入队只产生 forget op（不再 upsert 复活，属设计副产品）；add 私密 TOCTOU、import 与在途 add 互覆仍在，无串行写队列 |
| P1-7 recall 写放大 | ❌ 未动：hits 回写整信封 saveDb、懒重嵌 20 条串行 await 阻塞返回 |
| P1-8 Lamport 上限 | ⚠️ sync 侧完成（相对窗）；import 侧漏网（见 P0-2 变体）；棘轮无绝对顶 |
| P1-9 拆 llm/extraction 兜底 | ❌ 未动：FALLBACK_ERR/fallbackSecureStore（明文存 key 路径仍在生产代码）/fallbackRedact 全保留，契约 §5 依赖图与实现仍不一致 |
| P1-10 判据收敛 | ⚠️ storage 已引用 security；sync 反而扩写了自己的 SECRET_RE 副本，governance/extraction/recall/secretary 各一份，cyrb53 仍五处 |
| P1-11 connect 拆分+转移表 | ❌ 未动（1524 行，setState 无守卫） |
| P1-12 secretary 持久化 | ⚠️ flush reject 已修；schema 迁移路径仍无 |
| P1-13 对抗用例 | ✅ 基本兑现（见测试表）；app.js 同步触发本身无用例、drainNative 接线无用例（因为没接） |

契约纪律：`docs/backend-modules-contract.md` 本轮零 diff。evidence_sources
字段、undo-restore 来源、佐证渠道口径、秘书 M10 章节、sync 入境钳制新口径
全部只存在于代码注释——实现跑在契约前面，下一位维护者读契约会得到错误
模型。9.5 要求契约与实现同版，这条单独就压 0.1–0.2。

## 必须改清单（定位文件）

### P0（不修不达标）

1. **佐证独立性第二刀** `src/modules/governance.js`（evidenceSourceOf/
   autoPromoteEligible）：传输渠道（import/sync）与 test 不得计独立佐证；
   自动转正须含至少一次 trusted 佐证，或 ≥2 个认识论来源（dream/llm-extract
   二选其一 + trusted）。同步改 governance.test:450 的期望。否则同一幻觉
   经 dream 蒸馏、抽取、分享导入三条管道回来即转正，放大器只是换了形状。
2. **导入 version 上限** `src/modules/storage.js`（sanitizeImportedItem/
   sanitizeImportedTombstone/importBackup lamport）：与 sync 同口径相对窗
   （本地 lamport+1e6）或绝对上限，超限拒绝/钳制并计数明说；顺带 id 长度、
   vec.d 长度与 dim 一致性校验。
3. **drainNative 接线** `src/app.js`/`src/secretary.js`：secretaryReady 后 +
   回前台 drain 原生捕获并刷新计数；governNow 周期触发同理（或明说只靠
   启动预热并写入契约）。

### P1（9.5 前应修）

4. 秘书守卫补齐 `src/modules/secretary.js`：syncNativeAlarms/tickTasks 加
   assertLoaded（或 tickTasks 不导出、只经 tick）；schema 预留 migrate 函数。
5. sync 水合竞态 `src/modules/sync.js`：enqueue/flush 在 readyPromise
   完成前排队或显式拒绝，hydrate 不得覆盖期间入队；sanitizeRemoteItem 的
   local 模式拆内部函数不导出；Lamport 加绝对上限或棘轮速率约束。
6. R1 P1-6/7/9/10/11 原样保留：门面串行写队列（或代际校验）、recall
   hits 节流+重嵌后台化、llm/extraction 静态 import 拆兜底、secret 判据
   与 cyrb53 收敛、connect 转移表+拆分。
7. 契约升版 `docs/backend-modules-contract.md`：evidence_sources/渠道口径、
   undo-restore、sync/import 入境钳制、秘书 M10 章节、远程 trusted 冒充
   的信任边界明说。
8. llm idle 超时用例去 flaky（注入时钟/放宽重试计数断言），全量并行连跑
   3 次全绿再称门禁绿。

## 复评条件

P0-1~P0-3 修复 + 对抗用例入仓（跨渠道拼凑不转正、导入 version 毒化拒绝、
drain 接线真链路）后可复评；P1-4~P1-8 决定能否摸到 9.5。本轮分数上调
只认探针切断的剧本，不认「358 全绿」的提交信息——本席实跑 357/358。
