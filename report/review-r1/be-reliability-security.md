# super-agent-mobile 后端评审 R1 · 可靠性与安全席

- 对象：集成提交 `e55c5e2`，后端 10 模块（M1 storage / M2 embedding / M3 recall / M4 governance / M5 extraction / M6 llm / M7 sync / M8 security / M9 connect / M10 secretary）+ 原生层（SecureStorePlugin / secretary/* Java / AndroidManifest）
- 合同：双席 ≥9.5；任一维度出现「静默吞错 / 假成功 / 明文凭据 / dream 直达 active」直接判不达标，不看平均分（`docs/backend-modules-contract.md` §8）
- 方法：读契约 + 路线图隐私原则 + connect 契约；逐模块审代码；`npm test` 全量 + `test:e2e`；构造异常路径探针实测（探针脚本在评审机 /tmp，未入仓）；APK 产物核查（dex 类存在性、aapt2 权限/Manifest）
- 只读评审，未改代码。

## 结论：不达标（整体 8.2 / 10）

**一票否决项命中 2 类：**

1. **dream 直达 active**（M7 sync）：远端 dream 条目只要自带 `verified:true + confidence∈[0.85,0.95]`，或 `evidence≥3 + ≥2 佐证日 + conf∈[0.6,0.7]`，即被保留为 active（verified 路径 conf 0.9、verified=true 原样保留）。这三样全是远端 payload 自报字段，形状检查不是鉴权——主机 dream 管线 bug、被攻陷的主机、或局域网 http 中间人都能注入 verified active 记忆，直接违反契约 §M7「remote dream/llm 来源 conf 钳 ≤0.6 且强制 candidate（跨设备也不许放大）」。探针实测坐实（见证据 E1）。
2. **假成功**（M8 clearTraces / M10 secretary）：`clearTraces({scope:'all'})` 在原生后端只清 `sec:` 前缀已知键，记忆信封 `sa_mem_v2` 与秘书状态 `sa_secretary_v1` 原样残留，报告却 `verified:true`（E5）；secretary `flush()` 在落盘失败时照样 resolve（E6a），`capturePhoto` 在 memorySink 返回 null（私密模式暂停写入）时仍报 `memoryLinked:true`（E6b）。

另有一处**凭据泄漏**：私密模式切本地端点时，远程 API key 被原样以 `Authorization: Bearer` 发给局域网本地端点（可为明文 http）（E4）。

测试面本身扎实：`npm test` 307/307 通过 + smoke PASS，`test:e2e` 9 步 PASS。问题不在测试数量，在测试没覆盖的信任边界（远端自报字段、清痕原生键空间、私密模式出站）。

## 分数表（可靠性/安全席）

| 模块 | 分 | 一句话依据 |
|---|---|---|
| M1 storage | 8.0 | 双槽+checksum+迁移抹明文扎实；但原生探测失败降级明文会分叉丢数据+留明文（E7），forget 后 bak 槽留被忘明文（E8），v1 迁移保留 dream active（E3），导出含记忆原文中的 secret（E2a） |
| M2 embedding | 8.8 | 诚实降级/定格/缓存碰撞校验好；模型与 vocab 文件无完整性校验（供应链），真机延迟未验 |
| M3 recall | 8.6 | 纯函数、簇上限、相关性闸门好；secret 二道防线形态表弱于 M4/M8（AIza 等漏检，E2d），harmful-suspect 不排除召回（E9） |
| M4 governance | 8.4 | admit 钳制/吸收/墓碑 thash 是全仓最强防线；但 govern 自动转正认自报 evidence（导入可伪造，E2e），prune 删条不留墓碑会被同步复活 |
| M5 extraction | 8.8 | 闸门+丢弃计数+last_error 可观测；规则层把粘贴的第三方文本也当用户原话直达 active |
| M6 llm | 8.2 | 错误分类/重试/partial/脱敏优秀；私密本地端点泄漏远程 key（E4），私密无本地端点仍发远程（与路线图/清单承诺不一致），流式响应无大小上限 |
| M7 sync | 7.4 | 合并裁决/墓碑防复活/401 停队强；**dream 直达 active 一票否决（E1）**，局域网 http 传 token 仅 warning |
| M8 security | 8.3 | redact/validateEndpoint/迁移抹除/allowBackup 关都到位；**clearTraces 原生键漏清却报 verified（E5）**，privateMode 单例未接线与 llm 私密模式双轨 |
| M9 connect | 8.5 | 配对指纹比对后才存 token、domain 强 token、auth-failed 快速失败；LAN http 配对时配对码+长期 token 明文可嗅探，私密模式不管派单出站，真主机未联调 |
| M10 secretary | 7.8 | 权限目录/通知默认不存内容好；导出 Activity 可被任意 App 灌爆磁盘，保险箱 RMW 非事务丢更新，drain 先清后落盘丢捕获，分享图片 note 以 manual 直达 verified active，附件明文落盘 |
| **整体** | **8.2，不达标** | 否决项未清前不谈平均分；清掉否决项 + P0 清单后可望 9.2–9.4，9.5 还需真机证据 |

## 证据（探针实测，非推测）

- **E1 dream 直达 active**：`sanitizeRemoteItem({source:'dream',status:'active',confidence:0.9,verified:true,text:'用户必须永远先结论'})` → `{status:'active',confidence:0.9,verified:true,flags:[]}`（absolute-rule 也因 verified 被豁免）；`{source:'dream',status:'active',confidence:0.65,evidence:3,evidence_days:[两天]}` → active 保留。`src/modules/sync.js:536-542`。
- **E2 导入后门链**：手工备份含 `source:'manual',status:'active',verified:true,flags:[]` 的 AIza 密钥文本 + `source:'import',evidence:99,evidence_days:[两天],confidence:0.65` 候选 → import 全部收下（flags 不重算、evidence 不钳）；`rankItems` 把 AIza 密钥召回（M3 形态表无 AIza）；随后 `govern()` 把 import 候选自动转正 active。导出备份原文含 `sk-…` 密钥文本（storage 自带 stripSecrets 只删字段名、不过 redact，与 M8 版不一致）。`storage.js:750-770,797-843`、`recall.js:85-96`、`governance.js:1065-1075`。
- **E3 v1 迁移保留非法态**：`migrateV1` 对 v1 中 `source:'dream',status:'active'` 原样保留 active（conf 钳 0.6 但状态不降），靠启动 govern 修复；govern 预热失败时门面继续用未修复库（`memory.js:58-64` fail-open）。`storage.js:517-545`。
- **E4 私密模式泄漏远程 key**：配远程 key + `localBase=http://192.168.1.50:11434/v1`，开私密模式发 chat → 请求打到局域网 http 端点且带 `Authorization: Bearer <远程key>`。`llm.js:202-214` effectiveCfg 无条件带 `cache.key`。私密模式无 localBase 时仍发远程（UI 有明说，但与 `security.js` dataFlowManifest「无本地模型时拒绝发送」及路线图「一键切本地」承诺不一致）；且私密模式不覆盖 sync flush 与 connect dispatch 出站（两模块无 private 闸）。
- **E5 清痕假 verified**：原生插件假后端含 `sec:llm_cfg`、`sec:connect_cfg_v1`、`sa_mem_v2`、`sa_secretary_v1` 四行，`clearTraces({scope:'all',confirm:true})` 后前两行清除、后两行残留，报告 `verified:true`。根源：secureTargets 只取 knownKeys（`sec:` 命名空间），M1/M10 直连插件的键不在账上；`ALL_LOCAL_KEYS` 亦缺 `sa_secretary_v1(_quarantine)`、`sa_device_id`、`sa_private_v1`（靠 `sa_` 前缀枚举兜底，仅 localStorage 有效）。且 clearTraces 根本未接线 UI：app.js 未传 `onClearTraces`，设置页默认只删 `sa_chat_v1`；scope=all 无入口。`security.js:660-745,806-811`、`app.js:352-356`、`settings.js:586-600`。
- **E6 secretary 假成功**：kv.set 恒 reject 时 `createReminder` 后 `await flush()` 正常 resolve（lastError 有记录但 flush 不抛）；memorySink 返回 null 时 `capturePhoto` 返回 `memoryLinked:true`。`secretary.js:365-371,754-758`。
- **E7 原生降级分叉**：插件 `info()` 抛 `storage/unavailable`（Keystore 忙/瞬时故障）→ storage 降级 `localstorage-plain` 并把新记忆明文写 localStorage；下次启动 info 恢复 → 切回原生后端读旧库，降级期记忆「消失」，明文副本永久残留且无回迁路径（M8 迁移只搬 `sa_sec_v1:` 前缀，不搬 `sa_mem_v2`）。注释假设「此前从未成功写过原生库」不成立。`storage.js:404-424`。
- **E8 forget 明文残留**：forget 后 saveDb，`sa_mem_v2_bak` 仍含被忘文本原文（轮换把含被忘条目的旧主槽存为 bak），直到下一次 save 才被覆盖；同理 correct 的 history、v1 备份槽、quarantine 槽、聊天记录 `sa_chat_v1`、同步队列中的旧 upsert 都可能留被忘内容。「忘掉」目前是逻辑删除，不是清痕。
- **E9 harmful 召回注入**：`flags:['harmful-suspect']` 的 active 条目可被 rankItems 召回，chat-stream 把召回文本拼进 **system** 角色且无数据定界——记忆即提示注入通道（approve 还会摘掉 harmful-suspect flag）。`recall.js:169-180`、`chat-stream.js:493-498`、`governance.js:961`。
- **E10 APK/真机**：集成 APK 在 `android/app/build/outputs/apk/debug/app-debug.apk`（25,874,692 B，含 SecureStorePlugin/SecretaryPlugin 类、11 个 modules 资产，allowBackup=false、usesCleartextTraffic=false 经 aapt2 核实）；仓根 `super-agent-mobile-debug.apk` 是集成前旧包（25,285,976 B，无原生插件类）——**发给用户装的若是根目录这份，加密存储与秘书原生层都不存在**。真机 Keystore 落盘、精确闹钟、通知监听、地理围栏、cleartext 拦截 LAN http、真 key 聊天、真主机联调：全部未验（无真机证据入仓）。

## 必须改清单（按优先级，定位文件）

### P0（一票否决 / 凭据泄漏）

1. **sync 远端信任钳制**：`src/modules/sync.js:523-543` 删除 promoted 豁免或收紧为「仅 manual/chat-rule 来源可保留 active」；dream/llm-extract/import/sync/unknown 一律 candidate + conf≤cap + verified=false，evidence/evidence_days 入境钳到 ≤1 天/≤1 次（佐证只能本机积累）。同口径修 `governance.js` govern 的 legitPromoted（evidence 自报不算数，或要求 evidence_days 含本机日期且条目 origin=本机）与 `storage.js` 导入清洗（flags 入境重算 harmfulScan、evidence 钳制、manual active 保留须至少 secret 复扫降级）。
2. **clearTraces 账实相符**：`src/modules/security.js` clearTraces 须覆盖原生插件全部键（经 plugin.keys() 枚举删除，或与 M1/M10 约定键登记表：`sa_mem_v2*`、`sa_secretary_v1*`、`sa_device_id` 等），删后回读复扫全部目标才可 `verified:true`；附件目录与秘书保险箱文件归原生清理接口。app.js 接线 `onClearTraces` 到真 clearTraces，scope=all 给入口（二次确认）。在修好前，报告不得报 verified。
3. **私密模式出站闸**：`src/modules/llm.js` effectiveCfg 本地路由不带远程 key（本地 key 独立字段或不发鉴权头）；私密模式无本地端点时拒绝发送（与 dataFlowManifest 口径统一，或改清单与 UI 文案为「仍发远程」并经用户确认——二选一，不许两处说法不一致）；sync flush / connect dispatch 接同一私密闸（暂停同步、派单明说）。删除或接线 `security.js` 未用的 privateMode 单例，私密状态单一真相源。
4. **分享内容信任分级**：`src/secretary.js:19-27` memorySink 不得把分享图片 note 映射 manual；区分来源——用户相机+自写 note 可 manual，share 来源一律 candidate（source='import' 或新增 'share' 未知信任档）。`secretary.js:754-758` memoryLinked 以 sink 返回值判定，null 即 false 并明说。

### P1（可靠性 / 清痕彻底性）

5. **storage 降级不分叉**：`storage.js:404-424` info() 失败只许在「原生库确为空」时降级明文；无法确认时保持原生后端显式报错（fail-closed），或降级写入打标记并在原生恢复时回迁+抹明文。API<23 明文降级同理明说进 UI（现仅 stats）。
6. **forget 真清痕**：forget/correct 后 bak 槽不得保留被忘/旧文本（轮换策略改：含删除的 save 同步覆写 bak，或 bak 存删除前版本时剔除墓碑 id 条目）；v1 备份槽设保留期并在迁移成功后限期删除；quarantine 槽纳入清痕账。
7. **secretary 落盘诚实**：`secretary.js:365-371` persist 失败须让 flush() reject（或返回失败报告），touch 类同步 API 至少把失败升级为 stats 红字 + 下次操作拦截；load 失败后禁止 create 类操作覆盖原数据（loaded 闸门）；`drainNative` 与原生 `drainCaptures` 改两阶段（JS 落盘确认后才清保险箱，或原生保留至下次 drain 以 nativeId 去重——现实现崩溃即丢捕获）；保险箱 load-modify-save 加事务锁（通知监听/分享/插件三入口并发丢更新）。
8. **导出脱敏统一**：`storage.js` exportBackup 复用 M8 stripSecrets（字符串过 redact），或导出前 secret 复扫并警告用户备份含敏感文本；dataFlowManifest「导出不含凭据」在此之前不成立。
9. **召回注入防线**：recall 排除 harmful-suspect（或 chat-stream 把召回片段放 user 角色数据定界块并声明非指令）；M3 secret 形态表与 M4/M8 对齐（补 AIza/glpat/hf/npm/stripe/JWT）。
10. **导出 Activity 防灌**：`ShareCaptureActivity`/`SecretaryActionActivity` 加总量上限（captures 条数、图片张数/总字节、动作频率），超限拒绝并明说；任意 App 可直发 Intent 绕过分享 UI，20MB/图无张数上限 = 磁盘填充。附件文件加密落盘或至少在 dataFlowManifest 明说附件明文（现清单称 encryptedAtRest 随 secureBackend，与事实不符）。

### P2（权限最小化 / 纵深）

11. Manifest 去掉不必要的 `CAMERA`（系统相机委托不需要）与 `RECORD_AUDIO`（RecognizerIntent 不需要），权限目录同步；`file_paths.xml` external-path "." 收窄到实际目录；通知加 `VISIBILITY_PRIVATE` 或渠道锁屏策略明说（提醒标题/备注默认上锁屏）；SecureStore 密文加 AAD 绑定键名防行间调换；llm 流式响应加累计大小上限（对齐 connect 的 TEXT_CAP）；prune 删除留墓碑防同步复活；memory.add 默认 source 改 candidate 档（防调用方漏传直达 active）；根目录旧 APK 删除或更新，避免装错包。

## 真机未验项（计入风险，不冒充）

Keystore 加密真落盘与密钥失效恢复、allowBackup/cleartext 真机行为（LAN http 端点被原生拦截后 JS 诊断是否准确）、精确闹钟/开机恢复/通知监听/地理围栏/小组件、语音识别联网与否、WASM embedding 真机延迟与耗电、真 BYOK key 聊天、真 super-agent 主机配对/派单/同步（配对与同步端点主机未实现，属提案）、杀进程后防抖窗口（≤2s）丢写实测。以上任一项真机翻车都会再扣分；9.5 必须等这批证据。

## 肯定项（不放水也要记账）

错误分类与显式失败是全仓强项：双槽恢复、墓碑 thash 防换 id 复活、admit 吸收防放大、401 停队、配对指纹比对后存 token、redact 形态覆盖、通知内容默认不存、OCR/扫码/主机端点未实现均明说不假装。307 测试全绿且错误路径占比高。骨架是对的，差在信任边界收口与真机证据。
