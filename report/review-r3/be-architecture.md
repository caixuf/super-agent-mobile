# 后端架构与状态机席独立复评 R3（super-agent-mobile @ 2658aa0）

评审席：架构/状态机（换人复评，双席合同 ≥9.5，本席独立打分）。
方法：读 R2 报告（整体 9.1 @ ac4820f）逐项对抗复跑自写探针（/tmp，未改仓内
代码）：佐证第二刀三组拼凑+变体、导入 version 毒化、undo-restore 复活墓碑、
drainNative 接线、秘书守卫全枚举、sync 水合竞态、Lamport 棘轮、connect
转移表非法转移、契约 v2 与实现同版核对、llm/extraction 兜底拆净、recall
写放大接线、门面代际/串行、判据收敛残余镜像；新变体：evidence_ledger
伪造（存量/导入/sync/换文继承）、expires_at 处理、clear 后状态机、govern
降级存量条目副作用。全量测试自跑连跑 3 次查 flaky。
产品口径：后端零特供、mobile 复用 Workbench API、通用缺口四项为提案——
契约 §9.10 与 connect 契约 §0.1 口径一致，未见 mobile 特供路径，认可。

## 结论先行

**整体 9.3 / 10（R2 9.1，+0.2），未达 9.5。**
R2 三条 P0 原始剧本全部切断且切得干净：不可信渠道任意拼凑跨天永不转正、
导入 version 毒化拒绝计数、drainNative/governNow 真接线。P1 大半兑现
（秘书守卫、sync 水合缓冲、llm/extraction 兜底拆净、recall 节流、connect
拆分+转移表、契约升 v2）。压住 9.5 的是本轮新抓一条同族 P0 与三组残差：
① **佐证背书绑 id 不绑文本**——sync 远端换文胜出继承本机 ledger，远端
dream 新文本借旧文本的 trusted 记账被 govern 自动转正（有机路径实锤，
见 P0-1）；② clear 后状态机有在途竞态（recall 期间 clear 仍返回已清
记忆、add 期间 clear 把清前文本写回并解除 cleared 态）；③ 入境
valid_until 不钳（state-fragment 远未来过期时间经 sync/import 入境后
govern 不回收，admit 侧却正确钳 +7d——同口径三入口不一致）；④ 契约 v2
已升版但 §9 仍留 10 处「实现中」与已落地实现矛盾（反向过期），模块头
注释仍标冻结 v1。存量 db 的 ledger/verified 自报在 govern normalize 仍
全采信（本机文件篡改面，R2 已记账、本轮只修了 evidence_sources 一半）。

## 测试数字（本席实跑，非引用）

| 项 | 结果 |
|---|---|
| `npm test` 连跑 3 次 | **424/424 ×3 全绿**（含 smoke PASS），R2 的 llm idle 时序 flaky 本轮未复现 |
| 对抗用例入仓 | R2 P0/P1 对抗用例基本入仓（佐证拼凑、导入毒化、undo 入境、水合缓冲、棘轮绝对顶、转移表）；本轮新抓的换文继承 ledger、clear 在途竞态、valid_until 入境三条均无用例覆盖 |

## R2 必须改逐项复跑（探针实测）

| # | R2 项 | R3 结果 |
|---|---|---|
| P0-1 | 佐证第二刀：传输/test 不计、须 trusted | ✅ 切断：dream 起步 + llm-extract+import / +sync / +test / import+sync+test / 五渠道全拼，跨 5 天 + govern，五组全 candidate conf=0.6 evidence=1；dream+llm 合计一类 untrusted、import/sync/test/unknown 记账不计类。正路 dream+manual 跨天吸收转正 active conf=0.95 正常 |
| P0-2 | 导入 version 上限 + id/vec 校验 | ✅ 切断：version=999,999,999 拒绝 rejected=1、lamport 不动；id 500 字符拒绝；vec 超长 d / dim 谎报整 vec 丢弃待懒重嵌；导入 ledger 伪造（manual admit 自报）重种子 via=import evidence=1 |
| P0-3 | drainNative 接线 + governNow 触发 | ✅ 闭环：secretaryReady 后 drain（src/secretary.js）、回前台 drain+tick（assembly.onForeground）、app 启动 drain、governNow 6h 周期（回前台 + 30min 定时器双触发）；drain 失败明说保留重试 |
| P1-4 | 秘书守卫 + schema migrate | ✅ 基本：未 load 全写面 16 个入口（createReminder/Task/captureText/确认/偏好/通知/syncNativeAlarms/tickTasks/drainNative/nativeAlarmPlan/snooze/complete/transition/decide/process/geofence）全显式抛错、原生闹钟零调用、旧数据完好、load 后旧提醒在；tick 未 load 返回 warning。migrateSecretaryState 预留：v0 升 v1，v99/字符串/负数隔离抛 store-corrupt。扣：未 load 抛错码是 `secretary/invalid-input`（语义误导，应为 not-loaded 类码）；flush 未 load 静默 OK（实测不覆盖旧数据，但口径应明说）；未来 schema 仍只有隔离无迁移（已明说） |
| P1-5 | sync 水合竞态 + local 脚枪 + Lamport 绝对顶 | ⚠️ 大半：水合期 enqueue 缓冲重放不丢（旧 op+新 op 全在持久化队列）、sanitizeRemoteItem 传 local:true 仍按远端钳（脚枪拆除）、棘轮贴窗推进到绝对顶 1e8 为止、超顶拒绝。残差：① 棘轮本身仍可 1e6/轮推进（导入/sync 同），100 轮到顶后 tick 饱和不回绕——但饱和后 item 与墓碑同 version 共存、版本 diff 入队失效，降级不显式明说；② 水合中二次 configureSync 时旧 hydrate 仍无条件覆盖 queue/cfgCache（探针：持久化 3 op、内存 queueLength=2，缓冲 op 滞留文件待下次 persist 被覆盖丢失）——装配层只 configure 一次，clear/重配路径才暴露，记 P2 |
| P1-6 | 门面串行/代际 | ⚠️ 部分：generation 代际 + add/correct await 后复检私密/cleared/重读 ensureDb，import 与在途写不互覆；admit 同步执行使并发 add 天然串行。但 clear 在途竞态未堵（见新抓 P1-2），无统一串行写队列的残差在此暴露 |
| P1-7 | recall 写放大 | ✅ 切断：hits 内存即时计数、落盘节流（5 连记 needsPersist=[true,false,false,false,false]）、flush 强制落盘、懒重嵌后台 Promise 不阻塞召回返回、失败逐条记账 |
| P1-9 | llm/extraction 兜底拆净 | ✅ 切断：两模块静态 import security/llm 单一真相源，FALLBACK_ERR/fallbackSecureStore（明文存 key）/fallbackRedact 全移除，dependencyFallback 恒 []；全仓动态 import 只剩 embedding 加载 ORT vendor |
| P1-10 | 判据收敛 | ⚠️ 部分：secret 判据 M8 单源（governance/storage/sync/extraction/recall 全引用）、cyrb53 收敛到 storage（governance/sync re-export）。残余镜像：ABSOLUTE/INJECTION/STATE 三正则在 governance、storage（IMPORT_*）、sync 各一份共三份；extraction SECRET_SUPPLEMENTS、secretary SECRET_PATTERNS 各持补充表；embedding/secretary 各持 cyrb53 变体。改一处判据仍要改三处，漂移面真实 |
| P1-11 | connect 拆分+转移表 | ✅ 基本：1524 行拆为工厂 812 行 + connect/ 九子模块；转移表导出、setState 守卫抛 `connect/bad-transition`、异步回写非法转移拒绝+计数。扣：36 组转移仅 3 组非法（unpaired→connected/auth-failed、auth-failed→connected），pairing→connected 表内合法与注释「成功经 connecting 探活」靠调用顺序保证、offline→connected 直达——表是防撒谎底线而非严格状态机，口径已在契约明说，可接受但不给满分 |
| P1-12 | secretary 持久化 | ✅ flush reject 已修（R2）+ migrate 入口（本轮）；整状态单 JSON 照旧 |
| P1-7(契约) | 契约升版同版 | ⚠️ 升了 v2 且 §9 总账齐全（佐证/undo/入境钳制/信任边界/M10/clear/私密闸/drain/M9/零特供），但 §9.1/9.2/9.3/9.5/9.6/9.7/9.8 共 10 处「实现中」标注与本轮探针实测的已落地状态矛盾（契约反向过期，维护者读契约会低估实现）；九个模块头注释仍标「冻结 v1」。契约纪律要求标注消失以代码+对抗测试为准——代码与测试都已入仓，标注没跟上 |
| P1-8 | llm flaky | ✅ 连跑 3 次 424 全绿 |

补充复跑：undo-restore 入境复活墓碑 sync/import-merge/import-replace
三路全切断（candidate/跳过/墓碑保留）；sync manual 冒充仍直达 active 但
verified=false、ledger via=sync 不构成背书（契约 §9.4 已明说信任边界，
不算回归）；expires_at（配对 token）处理扎实：秒/毫秒/ISO 三形态归一、
已过期拒绝不落盘、形态非法明说拒绝、水合采纳过期 token 置 auth-failed
不撞 401、health 明说 token_expired。

## 新抓必须改（探针实锤）

### P0（不修不达标）

1. **佐证背书绑 id 不绑文本，sync 换文继承 ledger 转正**
   `src/modules/sync.js` mergeRemote 胜出合并（保留本地
   evidence_ledger/evidence_days）+ `src/modules/governance.js`
   autoPromoteEligible。有机路径实锤：dream candidate A → manual 条 B
   correct 成与 A 同文 → A 得 manual/correct 记账但仍 candidate
   （verified=true conf=0.95，状态机不一致本身也是病灶）→ 远端 dream
   同 id 高 version **换成完全不同文本**胜出，继承 A 的 ledger →
   govern 自动转正 active conf=0.7。远端不可信文本借旧文本的 trusted
   背书转正，正是第二刀要堵的放大器换形状：背书必须绑文本（ledger 记
   thash，文本变更即作废或降 via=sync 重种子），sync 胜出换文时不得
   继承转正资格。correct 精确合并后 candidate+verified+conf0.95 的
   中间态一并收口（要么转 active 要么不给 verified）。

### P1（9.5 前应修）

2. **clear 后状态机在途竞态** `src/memory.js` recall/add：recall 期间
   `_invalidateAfterClear` 后仍返回已清记忆文本（进聊天注入即假清）；
   add 嵌入 await 期间 clear，清前文本被写回且 cleared 态被解除
   （stats.cleared=false，清痕 verified 口径被在途写击穿）。代际校验
   只护了 hits 回写没护返回值与 add 落盘：recall 返回前查 gen、add
   落盘前查 gen（clear 后在途 add 应拒绝而非当首次真实写入）。
   装配层 clear 顺序（sync dropQueue 先行）本身正确，缺的是门面在途写闸。
3. **valid_until 入境不钳，三入口口径不一致** `src/modules/sync.js`
   sanitizeItem / `src/modules/storage.js` sanitizeImportedItem：
   state-fragment 文本带 valid_until=+365d 经 sync/import 入境后原样
   保留，govern 8 天后仍 candidate 不回收（admit 侧正确钳到 +7d）。
   另：导入已过期 manual 仍 active 入库（sync 侧入境即 expired，
   import 侧靠启动 govern 才修，list('active') 窗口期撒谎）；sync
   valid_until=0/负数/字符串归一为 null=永不过期（远端「已过期」被
   洗成永生）。入境统一：state 钳 created+7d、已过期即 expired、
   非法 vu 按已过期或拒绝明说，不洗成永生。
4. **存量 ledger/verified 自报全采信** `src/modules/governance.js`
   normalizeItem/sanitizeLedger/govern：db 内 dream candidate 自报
   ledger=[dream admit, manual admit] 跨 2 天，govern 直接 promoted
   active conf=0.7；dream active+verified=true+conf=0.9 自报，govern
   免降级免钳制（verified 豁免两道闸）；secret-like manual verified
   active 亦保留 active（recall 按 flag 挡，危害有限）。入境三路
   （import/sync/admit）都已重种子，剩本机文件篡改/旧版迁移面——
   R2 记账的「存量自报采信」只修了 evidence_sources，ledger 与
   verified 是同族残差。至少：verified 豁免须有 approve/correct
   记账佐证、ledger 与条目来源/创建时间自洽校验，或在契约明说
   本机文件为信任边界（与 §9.4 同级明说，不假装防住）。
5. **契约同版收口** `docs/backend-modules-contract.md` §9：10 处
   「实现中」按已落地实测逐条销账（或注明哪条仍真未通），模块头
   注释冻结 v1→v2。契约写目标口径的纪律是对的，标注过期同样是
   契约与实现不同版。
6. **判据镜像收敛**：ABSOLUTE/INJECTION/STATE 三正则三份
   （governance/storage/sync）收敛到 security 或 governance 单源导出；
   extraction/secretary 的 secret 补充表并入 M8 形态表或明说差异理由。

### P2（记账）

7. sync 二次 configure 水合竞态（旧 hydrate 覆盖新状态、缓冲 op
   内存/文件不一致）；Lamport 饱和降级显式明说（stats/health 暴露
   saturated，饱和后墓碑与 item 同 version 的裁决口径写契约）；
   秘书未 load 错误码语义（invalid-input→not-loaded）；connect
   转移表 pairing→connected 与注释口径对齐（表内禁或注释改明说）。

## 十模块逐件架构分（R2 → R3）

| # | 模块 | R2 | R3 | 判语 |
|---|---|---|---|---|
| M1 | storage.js (1262) | 9.2 | **9.4** | version 相对窗+绝对顶、id/vec 校验、ledger 入境重种子、undo 入境降级全落地；扣 valid_until 入境不钳/已过期不 expired、棘轮可推进至饱和、整信封全量重写 |
| M2 | embedding.js (579) | 9.2 | **9.2** | 本轮零改动；主线程推理、自持 cyrb53 变体照旧 |
| M3 | recall.js (389) | 9.3 | **9.4** | hits 节流落盘+懒重嵌后台化切断写放大；secret 判据引用 M8 |
| M4 | governance.js (1441) | 9.1 | **9.3** | 第二刀认识论类别+ledger 派生是真架构进步，拼凑五组全切断、govern 幂等实测；扣存量 ledger/verified 自报全采信、correct 合并 candidate+verified 中间态、admit 全表 classify |
| M5 | extraction.js (437) | 9.0 | **9.3** | 动态兜底拆净、静态单源；扣 SECRET_SUPPLEMENTS 补充表镜像 |
| M6 | llm.js (1031) | 8.9 | **9.3** | ~170 行兜底双真相源拆净（明文存 key 路径移出生产代码）、flaky 连跑未复现；模块仍偏大 |
| M7 | sync.js (1167) | 9.1 | **9.2** | 水合缓冲重放、local 脚枪拆除、绝对顶、undo 入境降级；扣换文继承 ledger 转正（P0-1 本体）、valid_until 不钳、二次 configure 竞态、三正则镜像 |
| M8 | security.js (1164) | 9.2 | **9.3** | secret 单源被全仓引用、clear 三本账+装配真接线；扣判据镜像未全收敛（源头在 M8 却仍有三份正则在外） |
| M9 | connect.js (812+九子模块) | 9.1 | **9.4** | 拆分+转移表+守卫+expires_at 三形态处理扎实；扣转移表仅 3/36 非法、pairing→connected 靠调用顺序 |
| M10 | secretary.js (1272) | 9.0 | **9.3** | 守卫全枚举切断、migrate 入口、drain 两阶段+真接线；扣未 load 错误码语义、未来 schema 只有隔离、整状态单 JSON |
| — | 门面组装（memory/api/secretary.js + app 接线） | 9.0 | **9.2** | drain/govern 双触发、代际校验、recall 节流接线、clear 装配顺序正确；扣 clear 在途竞态（recall 返回已清文本、add 写回解除 cleared）、无串行写队列 |
| — | **整体** | 9.1 | **9.3** | 未达 9.5 |

## 复评条件

P0-1（ledger 绑文本 + sync 换文不继承转正资格 + correct 合并中间态
收口）修复且对抗用例入仓后可复评；P1-2~P1-6 决定能否摸到 9.5。
本轮上调只认探针切断的剧本：R2 三 P0 全切断是真功夫，但背书绑 id
不绑文本说明佐证模型还差最后一公里——转正资格是对「这段文本」的
背书，不是对「这个 id」的。
