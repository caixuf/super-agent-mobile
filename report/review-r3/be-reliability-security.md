# super-agent-mobile 后端评审 R3 · 可靠性与安全席（换人对抗复评）

- 对象：`2658aa0`，后端 10 模块 + 原生层（SecureStorePlugin / secretary/* Java）+ 装配层（app/props、app/assembly、memory/secretary/api 门面）
- 对照：R1 8.2 → R2 8.7（`report/review-r2/be-reliability-security.md`，否决项为装配层 clearTraces 假成功）
- 合同：双席 ≥9.5；假成功 / 明文凭据 / dream 直达 active / 清痕假报任一命中直接不达标
- 产品隐私原则口径：App 层不加内容审查、记忆本地加密、BYOK 自选、私密模式清痕彻底可验证——本席不以内容审查缺失扣分，只查架构与账实
- 方法：R2 P0 三项 + P1 四项逐项自写探针对抗复验（探针在评审机 /tmp，未入仓），含变体：清后 pending/在途写回、AAD 迁移旧密文、clearAll 删 Keystore 密钥后重启（读码）、expires_at 过期出站、分享 note 截断、附件批后总量、SecretaryActionActivity 限频（读码）；自跑 `npm test` 424/424 + smoke PASS、`test:e2e` 9 步 PASS（浏览器 mock，截图副作用已还原）；APK 25,889,400 B 与任务给定一致（本席未碰真机，另有真机线并行）
- 只读评审，未改代码。

## 结论：不达标（整体 8.9 / 10，R2 8.7 → +0.2）

R2 的装配层假成功主病灶已根治：props 透传 scope、assembly 先失效全部内存态再后端全清、清后 flush 复扫、settings 对 scope=all 不再以 removed 报 ok——探针与读码均属实。dream 直达 active、明文凭据两类否决项本轮未复现。

**但一票否决仍命中 1 类：清痕假报（窄口径）。** 两条实测/读码路径能在报告 `verified=true` 之后仍留数据：① 清痕前已在途的 `memory.add`（嵌入 await 中）清后完成时主动解除 cleared 态并把清前文本写进新库（探针实测），装配层复扫只抓复扫前落盘的写回，嵌入慢于清痕全程即逃逸；② 原生 `SecretaryPlugin.clearAllData` 在保险箱读不出时吞掉闹钟/围栏取消失败照报 verified，闹钟 PendingIntent extras 带提醒标题+备注明文，清后到点仍弹通知；已发布通知与桌面小组件文本在任何路径下都不清（小组件最长残留 30 分钟刷新周期）。

另有 R2 P0-2 未根治的实测残差（数据销毁级）：原生 `info()` 探测失败时 storage 只给主槽登记 slotError，秘书键无写闸——真实接线下 secretary 以空状态 load 成功、首次写覆盖 `sa_secretary_v1` 原文（探针实测）。同型：quarantine 隔离是异步入队，loadDb 同步就报 quarantined 开写闸，隔离落盘失败时主槽原文照样被空库覆盖（探针实测）。

新抓 P1：配对 token 过期后 `probe()` 不查过期直接带过期 token 出站并转 connected（探针实测 fetches=1）；且过期配置水合时 `setState('auth-failed')` 从 unpaired 非法转移抛错，`connect.ready` reject。sync merge 胜出保留本地 evidence_ledger 给远端换入的新文本背书，dream 换文可借本地 manual 记账自动转正（探针实测）。

9.5 还差：否决清零（在途写代际 + 原生清痕账目补全）+ 上述 P0/P1 + 真机证据。

## 分数表（可靠性/安全席，R2 → R3）

| 模块 | R2 | R3 | 变化依据（一句话） |
|---|---|---|---|
| M1 storage | 8.5 | **8.7** | 主槽写闸/quarantine 双槽/migrateV1 清洗属实；但 info-fail 只登记主槽 slotError，秘书/同步键无闸可被空写覆盖，quarantine 异步失败仍开闸毁原文 |
| M2 embedding | 8.8 | **8.8** | 本轮未动；模型/vocab 无完整性校验、真机延迟/耗电未量化照旧 |
| M3 recall | 8.9 | **9.2** | secret 形态表与 M8 单一真相源对齐，AIza/glpat/hf/npm/stripe/JWT/私钥头探针零召回 |
| M4 governance | 8.8 | **9.1** | 自动转正须 trusted 本机记账、三不可信通道拼凑不转正（探针）；approve 保留 harmful flag；db 内伪造 ledger 仍可转正（加密库内威胁，降 P2 记账） |
| M5 extraction | 8.9 | **8.9** | 粘贴第三方「记住…」仍被规则层当用户原话抽取（探针），chat-rule 直达 active 残差照旧 |
| M6 llm | 9.0 | **9.2** | 私密闸 fail-closed、流式累计上限、LAN http 真机 cleartext 明说均落地；真 BYOK/本地端点未真机验 |
| M7 sync | 8.6 | **8.8** | undo-restore 入境降级+不删墓碑、verified 不随入境属实；merge 胜出 ledger 继承给换文背书、manual 高版本撞墓碑复活残差 |
| M8 security | 8.6 | **8.9** | clearTraces 真接线+状态失效+复扫、AAD 绑定键名、删 Keystore 密钥+WAL 属实；清后在途 add 写回逃逸复扫（否决项）、AAD 旧密文回退窗口无限期 |
| M9 connect | 8.8 | **8.7** | 私密闸 fail-closed 属实；新抓过期 token 经 probe 出站 + 过期水合非法转移崩 ready，expires_at 闸有洞 |
| M10 secretary | 8.7 | **8.8** | note 截断 4000、附件批后总量、动作白名单+1.5s 限频属实（读码）；clearAll 不清已发布通知/小组件、保险箱读不出时闹钟取消失败照报 verified |
| **整体** | **8.7** | **8.9，不达标** | 否决项（清痕假报窄口径）未清前不谈平均分；清否决+P0 后可望 9.2–9.4，9.5 须真机证据 |

## R2 P0/P1 对抗复验（逐项）

### 已根治（探针实测 / 读码确认）

- **P0-1 clearTraces 装配接线（主体）**：`props.js` onClearTraces 透传 opts；`assembly.js` scope=all 先 chat.clear、connect.unpair、sync.clear(dropQueue)、memory/llm/secretary/secureStore 逐项失效（失败计入 failed 使 verified=false），flush 后后端全清，再 flush 复扫，写回计 `writeback-after-clear` 明说；settings 仅 verified=true 报「痕迹已清」，scope=all 的 removed 分支不报 ok。secureStore 在途写被 clearTraces 的 flush 先行等待、代际守卫拒排队旧写（探针：清后凭据不写回；代价是在途写挂死时清痕跟着挂，不假报）。
- **P0-3 undo-restore 降级**：`sanitizeRemoteItem({source:'undo-restore',status:'active',conf:0.95,verified:true})` → candidate/conf 0.6/verified=false；mergeRemote 高版本 undo-restore 撞墓碑 added=0、墓碑保留；importBackup merge 同特判（读码）。manual 远端 verified 不随入境（探针），status/conf 保真为已明说契约取舍。
- **P1 私密闸 fail-closed 全线**：`privateModeGateState` 损坏/未水合/get 抛错三态全 unknown，isPrivateModeEnabled unknown=true（探针）；connect private-gate、sync connectionGateError catch→拒绝、llm 未水合等 ready 且 gateUnknown 拒绝发送并暂停记忆写入（读码+测试）。确证 off 仅「已水合且无配置/解析成功非私密」。
- **P1 trusted 转正**：dream→import→sync→llm-extract 同文跨天吸收后 govern 仍 candidate（探针）；import/sync/migrate 入境 ledger 种子 via 不作背书，import 伪造 ledger 被重种子（探针）；evidence 派生自 ledger，evidence_sources 自报不作数。
- **P1 migrateV1 清洗**：dream active→candidate、manual secret→candidate+secret-like flag+verified 摘、undo-restore→candidate conf≤0.6、manual 注入式文本→candidate+harmful-suspect（探针四项）；govern 预热失败门面只读降级明说（读码）。
- **P1 recall secret 表**：七种形态（AIza/glpat/hf_/npm_/stripe/JWT/私钥头）flags 为空时 rankItems 零召回（探针），二道防线与 M8 同表。
- **P2 批量**：图片分享 note 截 4000、附件总量按批后判定（cap=min(单批剩余,总量剩余)，199MB+50MB 被拒）、SecretaryActionActivity 四动作白名单+1.5s CAS 限频+未知动作不拉前台、clearAll 删双 Keystore 密钥+WAL checkpoint/VACUUM、SecureStore/Vault AAD、llm 流式双帽、memory.add 默认 source=unknown candidate 档、LAN http llm 侧明说（均读码确认）。

### 未根治 / 新抓（证据）

- **E1清后在途 add 写回（否决项）**：`memory.add` 嵌入 await 前不记代际，await 后见 cleared 主动 `cleared=false` 按首次真实写入处理。探针：add 在途时 `_invalidateAfterClear()`，add 完成后清前文本以 manual active 落入新库。装配层复扫只覆盖复扫前完成的写回；真机嵌入（WASM）慢于清痕全程是常态而非极端。同型：`memory.syncNow` 在途时清痕，网络返回后 `saveDb(旧 store)` 无代际校验整库写回（读码，syncInFlight 置 null 不取消在途 promise）；connect dispatch 在途清后仍可能完成出站（读码）。清痕必须让在途写失效（代际校验）或等在途全部落定再报 verified。
- **E2原生清痕账目缺口（否决项）**：`SecretaryPlugin.clearAllData` 保险箱 load 失败时 catch 吞掉、闹钟/围栏一律不取消，`verified` 只看文件 remaining。闹钟 PendingIntent extras 含 title+note 明文（SecretaryScheduler.fireIntent），清后到点照弹带标题通知。已发布通知（NotificationManager）与小组件 RemoteViews 文本在 clearAll 全路径不清、不刷新，小组件 updatePeriodMillis=1800000。附件目录只删/数顶层文件，子目录内文件不计 remaining。JS 侧 verified 口径与「全部删除」承诺不符。
- **E3storage 写闸残差（P0-2 未根治）**：`info()` 失败（keys 非空或 keys 也失败）时只 `slotErrors.set(KEY_MAIN)`。真实接线探针：secretary load 读 null 且 slotError(sa_secretary_v1)=null → 空状态 loaded → createReminder 后 flush，`sa_secretary_v1` 原文被空状态覆盖。sa_sync_v1/队列键同型无闸。R2 E3 的秘书同型风险只堵了「水合逐键解密失败」一路，没堵「info 探测失败」一路。
- **E4quarantine 异步开闸**：双槽损坏时 `_setForce(quarantine)` 入队防抖队列，loadDb 同步置 `meta.quarantined=true` 并清 writeBlock；隔离落盘失败（探针注入 plugin.set 对 quarantine 抛错）时 saveDb 照常放行、flush 内主槽被空信封覆盖、quarantine 无原文——原文双失。隔离须落盘确认后才开闸，或 saveDb 先 flush 并校验 quarantine 在场。
- **E5expires_at 闸洞**：gateConfigured 查过期（dispatch/list/recall/watch 均过闸），但 `probe()` 不查。探针：过期 cfg 水合后手动 probe 发出 1 次请求并转 connected，health 同时报 token_expired=true。且水合过期分支 `setState('auth-failed')` 从 unpaired 非法转移抛 SaError，`connect.ready` reject（initialProbe 因此没发请求是歪打正着）；App 层 await ready 的调用方会吃到未预期拒绝。重连退避走 probe 同样带过期 token 出站（读码）。
- **E6ledger 继承背书**：sync merge 远端胜出时保留本地 evidence_ledger/evidence_days 给新文本。探针：本地 dream candidate 带 manual+dream 记账，远端同 id 换成无关文本（dream conf 0.6 高版本胜出），govern 后借旧记账自动转正 active conf 0.7。文本已换、佐证未换——转正资格应随文本变更作废或只保留同文记账。
- **E7其它残差**：manual/chat-rule 远端高版本撞墓碑仍删墓碑复活（探针；LWW 语义已注释明说，但 source 自报即可冒充「墓碑后新建」，与 undo 同型只是口径取舍不同）；AAD 旧密文回退解密无限期，旧格式行间调换可被回退解密并就地重写为 AAD 版洗白（读码 SecureStorePlugin.decrypt）；clearAll 删 Keystore 密钥后重启靠 getOrCreateKey 新建（读码成立），但若 clearAllData 在 VACUUM 步抛错则密钥未删且 JS 侧逐键删除已完成、报告 failed 明说（诚实，记账）；clearTraces 逐键先 get 后 remove，损坏行 get 抛错则该键不尝试删除（靠 clearAllData 兜底删行，报告假阴性）；storage writeBlock 清痕后不解除，清掉损坏库后首次 add 仍被旧 writeBlock 拒（读码）；SecretaryActionActivity captures 满/保险箱异常时仍拉起 MainActivity，任意 App 1.5s/次前台打扰残差已明说；M5 粘贴「转发：记住…」仍抽取（探针）；db 内直接伪造 evidence_ledger 可转正（探针，须先攻破加密库，P2）。

## 必须改清单（按优先级）

### P0（一票否决 / 数据销毁）

1. **清痕在途写失效**：memory.add/correct/syncNow、secretary drain、connect dispatch、sync flush 全部带代际校验，清痕 bump 后在途完成一律丢弃/拒绝并明说；或清痕等全部在途落定+复扫后再报 verified。add 的 cleared 自动解除只许清后新发起的写入。
2. **原生清痕账目补全**：clearAllData 取消全部闹钟/围栏失败（含保险箱读不出时按 requestCode 盲取消或计 remaining）、cancelAll 已发布通知、刷新小组件为空、附件递归删除计数；任一未证实 verified=false。
3. **storage 写闸全键覆盖**：info/keys 探测失败时对全部已知原生键（至少 sa_secretary_v1、sa_sync_v1、队列、device_id）登记 slotError 或置全局 writeBlock，secretary/sync 空状态写一律拒绝；quarantine 落盘确认后才开写闸（隔离失败保持 writeBlock）。

### P1（可靠性 / 信任边界）

4. probe 过 expires_at 闸（与 gateConfigured 同口径），过期水合转移走合法路径（offline/auth-failed 转移表补 unpaired→auth-failed 或 transitionFromAsync），ready 不因过期 reject；重连不带过期 token。
5. sync merge 文本变更时作废/重种子 evidence_ledger 与 evidence_days，本地记账只背书同文条目。
6. manual/chat-rule 撞墓碑复活收紧：至少要求 version 严格大于墓碑且文本与墓碑 thash 不同，或入境撞墓碑一律 candidate 待面板确认。

### P2（纵深）

7. AAD 回退设迁移截止（旧密文一次性全量重写后关回退）；clearTraces 损坏行 remove 不依赖 get 成功；清痕后解除 writeBlock/slotErrors 残留态；附件递归清理；M5 规则抽取识别转发/引用前缀降 import 档；embedding 模型完整性校验；prune 留墓碑（R2 残差照旧）。

## 真机未验项（计入风险，不冒充）

本席未碰设备；APK `2658aa0` 25,889,400 B 已编译验签（任务给定），真机线并行中。以下全未验，任一翻车再扣分：Keystore 加密真落盘与密钥失效恢复、AAD 旧密文真机迁移、clearAll 删密钥后重启新建密钥全链路、clearTraces scope=all 真机全清（含附件/保险箱/闹钟/围栏/通知/小组件——E2 正是此项的读码预判）、私密模式真机出站与本地端点 cleartext 拦截、精确闹钟/开机恢复/通知监听/地理围栏/小组件/分享菜单全链路、SecretaryActionActivity 限频不误伤 widget 连点、语音识别联网与否、WASM embedding 真机延迟与耗电（E1 在途窗口大小取决于此）、真 BYOK key 聊天、真 super-agent 主机配对/派单/同步（同步端点主机未实现，属提案）、杀进程防抖窗口丢写、过期 token 真机重连行为。9.5 必须等这批证据。

## 肯定项（不放水也要记账）

R2 六线修复主体属实：清痕真接线+状态失效+复扫、佐证认识论类别第二刀、私密闸全线 fail-closed、undo-restore 降级、migrateV1 清洗、recall secret 同表、AAD+删密钥、分享/附件上限收口。424 测试全绿、E2E 9 步过，显式失败文化保持（过期/损坏/未证实大多明说而非假报）。差距已从「装配没接线」收窄到「在途竞态与原生账目边角 + 写闸覆盖面」——修完 P0 三项，这条线就只剩真机证据与 P1 的账。
