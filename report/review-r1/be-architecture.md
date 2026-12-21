# 后端架构与状态机席独立评审 R1（super-agent-mobile @ e55c5e2）

评审席：架构/状态机（双席合同 ≥9.5，本席独立打分，不看实现者自评）。
方法：读 `docs/backend-modules-contract.md`、`docs/connect-contract.md`、`docs/capability-roadmap-muse-benchmark.md`；
审 `src/modules/*` 十模块 + `src/memory.js`/`api.js`/`llm.js`/`embed.js`/`secretary.js` 门面组装与 `src/app.js` 接线；
实跑全量测试；自写对抗探针（/tmp，未改仓内代码）抽查 dream 放大器、墓碑、配对/连接、降级、同步伪造、秘书水合。

## 结论先行

**整体 8.8 / 10，未达 9.5。** 模块拆分与依赖方向大体干净、状态机守卫普遍存在、错误显式，
但有三类硬伤压分：① 治理「佐证」不验独立性，dream 同源重复 3 天即可自证转正，放大器只是被减速不是被切断；
② 同步/导入的 evidence 与 verified 是可伪造的形状检查，契约「remote dream 钳 candidate/conf≤0.6」被实现自行豁免；
③ 门面组装不完整——同步引擎在 app 层从未被调用（队列只进不出）、变更入队漏 superseded 对手、
秘书未 load 先写会覆盖已持久化数据。这些不是风格问题，是状态机/组装正确性问题，修完才有资格谈 9.5。

## 测试数字（本席实跑，非引用）

| 项 | 结果 |
|---|---|
| `npm test`（node --test tests/*.test.mjs + smoke） | **307 tests / 11 suites，pass 307，fail 0，skipped 0**，约 19.3s；smoke PASS 6 files |
| `npm run test:e2e`（tests/integration-e2e.mjs） | **E2E PASS 9 步**，控制台零 error（浏览器渲染链路，mock 模型） |
| 用例分布（test() 计数） | governance 41 / extraction 33 / recall 33 / sync 32 / storage 28 / llm 28 / security 28 / secretary 25 / connect 23 / embedding 18 / facade 11 / c01-c13 10 |

注：307 全绿但下文 P0 探针全部在绿灯下复现——现有用例覆盖「契约内剧本」很好，
缺的是对抗剧本（同源自证、伪造转正形状、未水合先写、门面竞态）。测试证据维度因此不给满分。

## 十模块逐件架构分

| # | 模块 | 分 | 一句话判语 |
|---|---|---|---|
| M1 | storage.js (983) | **9.0** | 双槽轮换+checksum+迁移幂等+损坏隔离是真功夫；扣在导入清洗不钳 evidence、整信封全量重写、prune hook 全局可变单例 |
| M2 | embedding.js (579) | **9.2** | 缓存/在途合并/定格降级状态机干净，诚实降级不冒充；扣在主线程推理无 Worker、单例可变 embedState、configure 测试钩子进生产面 |
| M3 | recall.js (308) | **9.3** | 纯函数零 IO、簇上限/相关性闸门/懒重嵌防降级覆盖都对；扣在返回浅拷贝（嵌套 vec/flags 与库内共享引用）、secret 拦截完全依赖上游 flag 正确性 |
| M4 | governance.js (1325) | **8.6** | 状态机最丰满的一块（吸收/冲突/过期/悬空边/非法态修复）；扣在佐证不验来源独立性（P0-1）、import evidence 直通（P0-2）、就地变异无事务回滚、admit 全表 classify O(n) |
| M5 | extraction.js (433) | **8.9** | 质量闸门+串行链+dropped 计数可观测；扣在注入未配置时动态 import 兜底（组装顺序隐性耦合）、串行链无界排队无背压说明 |
| M6 | llm.js (1013) | **8.7** | 流式分类/重试/partial 设计好；扣在 ~170 行动态 import 兜底复制（FALLBACK_ERR/fallbackSecureStore/fallbackRedact 与 errors/security 双真相源，契约 §5 依赖图写的是静态依赖，实现是运行时探测） |
| M7 | sync.js (1017) | **8.5** | 合并裁决确定性、墓碑防复活、影子冲突、401 停队都扎实；扣在伪造转正形状豁免契约钳制（P0-3）、Lamport 无上限可被远端毒化、且 app 层从未调用（P0-5） |
| M8 | security.js (954) | **9.0** | 安全区桥/redact/端点校验/私密模式/清痕面完整；扣在 SaError 子类再定义、secret 模式在 6 个模块各写一份（漂移风险已成事实，见下） |
| M9 | connect.js (1500) | **9.1** | 六态状态机+代际守卫+配对顺序+auth 快速失败是全仓状态机范本；扣在 1500 行上帝模块（配对/派单/诊断/引导/归一化全挤一文件）、setState 无转移表守卫（靠调用点自觉） |
| M10 | secretary.js (1067) | **8.4** | 任务转移表显式、提醒 missed 策略/确认队列设计好；扣在未 load 先写覆盖持久化（P0-4）、persist 火忘只记 lastError、schema v1 无迁移路径、整状态单 JSON |
| — | 门面组装（memory/api/secretary.js + app 接线） | **8.3** | 签名兼容守住了；扣在入队漏对手、syncNow 未接线、correct/import 竞态、recall 写放大+串行重嵌阻塞 |
| — | **整体** | **8.8** | 未达 9.5；P0 清单修完并补对抗用例后可复评 |

依赖图核查：静态 import 无环（connect→security/errors；storage→errors；governance/recall/embedding→errors；
secretary→errors；门面单向组装）。但 llm.js/extraction.js 用动态 import + 兜底复制绕开静态图，
实际依赖关系与契约 §5 图不完全一致——图上 llm→security/storage，实现里是「探测到才用、探测不到用明文兜底」，
`dependencyFallback` 虽明说，但这是并行开发期的脚手架，集成收口后应拆除改静态 import。

重复实现盘点（架构债）：cyrb53 在 storage/governance/sync/secretary/embedding 五处；
secret-like/absolute 判据在 security/governance/extraction/recall/sync/secretary 六处各一份正则。
契约把 harmfulScan（M4）与 isSecretLike（M8）分开有理由，但六份独立演化必然漂移——
召回拦截只认 flag，若某条路径的判据漏检，secret 就进 LLM 上下文。应收敛为 security 一处判据、其余引用。

## 核心剧本抽查（探针实测）

| 剧本 | 结果 |
|---|---|
| dream 放大器同日 ×10（conf=1.0,status=active 注入） | ✅ 1 条 candidate，conf 钳 0.6，evidence=1（同日不重复计） |
| **dream 同文跨 3 天重复 admit + govern** | ❌ **evidence=3、days=3 → 自动转正 active conf=0.7**。同一 untrusted 来源自证自转正（P0-1） |
| 墓碑：forget 后 correct / dream 同文重入 / manual 同文重入 | ✅ correct 拒绝；dream 被 tombstoned-text 拒；manual 新 id 入库（撤销恢复语义，墓碑保留） |
| sync 伪造：remote dream + verified=true + conf=0.9 | ❌ **直接 active/verified/conf=0.9 入库**，契约钳制被「转正形状」豁免（P0-3） |
| sync 伪造：remote dream + evidence=3/days=2/conf=0.7 | ❌ 直接 active 入库（同上） |
| import 伪造：备份里 dream evidence=999/days=2 → import → govern | ❌ candidate 入库后 govern 立即转正 active（P0-2） |
| sync Lamport 毒化：remote version=999,999,999 | ⚠️ 接受且本地时钟跳到 1e9（无上限校验；长期看 version 空间与队列 op_id 都被污染） |
| 秘书未 load 先 createReminder 再 load | ❌ **先写覆盖已持久化提醒**（旧数据丢失，load 后只剩新写那条）（P0-4） |
| 连接状态机 | ✅ 六态词表与契约一致，代际守卫/auth 快速失败/配对失败回滚在代码与 23 用例中成立；真主机联调未验（契约已明说，不扣分） |
| embedding 降级 | ✅ 定格降级明说、hash 不覆盖真模型 vec（recall planLazyReembed 防降级）；真机延迟未验（已明说） |
| 门面入队完整性 | ❌ approve 冲突候选：对手 superseded（version 已 bump）不入队；add 命中 superseded-absorbed 时把 superseded 条目当 upsert 入队；governNow 全部变更不入队（P0-5 同族） |
| app 层同步接线 | ❌ `src/app.js`+components 无 syncNow/flushSync/mergeRemote 任何调用——队列只进不出，满 2000 后入队报错进 stats |

## 必须改清单（定位文件）

### P0（不修不达标）

1. **佐证独立性** `src/modules/governance.js`（recordEvidence/admit 吸收路径/autoPromoteEligible）：
   evidence 须记录来源多样性——同 source（尤其 dream/llm-extract）重复只计 1 次独立佐证，
   或自动转正要求 ≥2 种来源/至少一次 trusted 佐证。否则 dream 每天蒸馏一次、三天自证转正，
   契约「放大器到此为止」只在同日成立。补对抗用例：同源跨 3 天不得转正。
2. **导入 evidence 钳制** `src/modules/storage.js`（导入清洗 evidence/evidence_days 直通）+
   `src/modules/governance.js`（admit 对 source=import 保留 draft.evidence≤999）：
   导入条目 evidence 归零或钳到 1、evidence_days 只保留导入日；转正资格不随备份文件旅行。
3. **同步转正形状豁免** `src/modules/sync.js` sanitizeRemoteItem 的 `promoted` 判定：
   verified/evidence 是远端自报字段，形状合规 ≠ 来源可信。按契约原口径：
   dream/llm-extract/sync 来源一律 candidate+conf≤0.6+verified=false；
   跨设备已确认条目的保真应靠 source=manual/chat-rule 本身，而不是 verified 形状。
   若确要保留豁免，须先改契约并写明信任边界（主机被攻陷=记忆全失守是否可接受）。
4. **秘书水合守卫** `src/modules/secretary.js`（createSecretary/load/persist）+ `src/secretary.js`：
   未 load 完成前所有写操作显式抛错（或排队到 load 后），load 失败后禁止 persist 覆盖原数据
   （当前 secretaryReady catch 后 app 照常运行，下一次写就把损坏/未读的原库冲掉，隔离副本是唯一残骸）。
5. **同步组装闭环** `src/memory.js`（enqueue 调用点）+ `src/app.js`：
   ① app 层接 syncNow/flush 触发（连接成功后/回前台/手动），否则队列是只进不出的死信箱；
   ② 入队须覆盖全部受影响条目——approve/correct/add 引发的 superseded 对手、govern 变更；
   ③ superseded-absorbed 的 deduped 返回不得当 upsert 入队。建议 admit/approve/correct/govern
   返回 touched[] 变更集，门面统一入队，杜绝逐点漏报。

### P1（9.5 前应修）

6. **门面竞态** `src/memory.js`：correct 先改库再 await 重嵌，期间 forget 后仍 saveDb+入队 upsert
   （已忘条目经同步队列复活到对端）；add 私密模式检查在 await 嵌入之前（TOCTOU）；
   importBackup 置 db=null 与在途 add 持旧 store 引用 saveDb 互相覆盖。加串行写队列或代际校验。
7. **recall 写放大** `src/memory.js` recall：每次召回 hits 回写触发整信封 saveDb（双槽轮换=两次全量写），
   懒重嵌 20 条串行 await 阻塞召回返回。hits 改节流落盘，重嵌改后台不阻塞返回。
8. **Lamport 上限** `src/modules/sync.js` sanitizeRemoteItem/mergeRemote：version 设合理上限
   （如本地 lamport + 10^6）或超限拒绝并明说，防单条远端记录毒化时钟。
9. **拆脚手架兜底** `src/modules/llm.js`（FALLBACK_ERR/fallbackSecureStore/fallbackRedact/
   fallbackValidateEndpoint + 顶层动态 import）、`src/modules/extraction.js` defaultChat 动态 import：
   集成已收口，改静态 import，删双真相源；security 缺席时明文存 key 的兜底路径不应存在于生产代码。
10. **判据收敛** secret/absolute 判据收敛到 `src/modules/security.js` 一处导出，
    governance/extraction/sync/secretary/recall 引用；cyrb53 收敛到 errors.js 旁的共享小文件或 storage 导出。
11. **connect 拆分与转移表** `src/modules/connect.js`：setState 加转移表守卫（非法转移抛错/记 audit），
    诊断/引导/归一化拆出子文件，1500 行单文件不利于后续主机协议演进。
12. **secretary 持久化可靠性** `src/modules/secretary.js`：persist 失败须可观测到调用方
    （当前只写 lastError 且下一次 persist 成功即覆盖）；schema 预留迁移函数（v1→v2 路径先立好）；
    tick 依赖 app 打开，提醒触达边界在 stats 明说（reminderMode 已有，UI 是否呈现归前端席）。
13. **对抗用例补齐** tests/：P0-1~P0-5 各至少一条回归用例；facade 补竞态与入队完整性用例。
    当前 307 用例无一覆盖上述 P0，绿灯含金量打折。

### P2（可扩展性建议）

14. 整信封 JSON 全量重写在 2000 条上限内可接受，但 saveDb 每次双槽写+checksum 全量算，
    条目涨到上限时移动端写放大明显；中期迁 SQLite 行级存储时 storage 接口已隔离，方向对。
15. embedding 推理在主线程（numThreads=1 WASM），批量 62ms/条量级会卡 UI；
    Worker 化是独立助理层体验的关键一步，接口（embedLocal/embedBatch）已可平移。
16. 无类型层（纯 JS + JSDoc 局部）：跨模块契约靠测试守，模块再增（连接器/语音）后建议至少给门面加 .d.ts 或 checkJs。

## 契约遵守总评

- 守住的：错误码单一真相源（errors.js 已并入 connect/secretary）、门面签名零破坏、
  墓碑无明文、conf 标定表、簇上限、401 停队、配对指纹顺序、降级明说、未验项明说。
- 偏离的：sync「转正形状」豁免与契约 M7 钳制条款冲突（实现注释自称「集成裁决」，
  但契约未升版——按契约纪律这属于私改跨模块语义，须补契约变更记录）；llm/extraction
  动态兜底与契约 §5 依赖图不一致；secretary（M10）在后端契约里无对应章节，
  其状态机/持久化契约只有模块头注，建议补 docs 冻结。
- 路线图对齐：双层产品口径在 connect（standalone 降级不设墙）与 secretary（权限降级）落实；
  「记忆同步」在路线图是增强层能力，当前客户端引擎就绪但 app 未接线、主机端点未实现，
  对外口径须继续明说未通，不得称已同步。

## 复评条件

P0-1~P0-5 修复 + 对抗用例入仓全绿后，本席可复评；P1-6~P1-13 决定能否摸到 9.5。
当前分数不因「测试全绿」上调——绿的是契约内剧本，P0 全部在契约外复现。
