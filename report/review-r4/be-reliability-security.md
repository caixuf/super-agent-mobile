# super-agent-mobile 后端评审 R4 · 可靠性与安全席（换人对抗复评）

- 对象：`027983f`，后端 10 模块 + 原生层 + 装配层 + 本波新增 `src/modules/providers.js`（供应商自动发现，key 出站面单列审）
- 对照：R1 8.2 → R2 8.7 → R3 8.9（`report/review-r3/be-reliability-security.md`，否决项为清痕在途写回 + 原生账目缺口）
- 合同：双席 ≥9.5；假成功 / 明文凭据 / dream 直达 active / 清痕假报任一命中直接不达标
- 方法：R3 P0 三项 + P1 逐项读码 + 自写探针变体（/tmp，未入仓）：清痕在途 add/syncNow/drain/dispatch/flush、原生账目 JS 口径、写闸全键、quarantine 确认、probe 过期闸、ledger 换文、墓碑收紧；providers 安全审（key 头/日志/回显/公网 http/私密同闸/缓存/偷存/错误分类 + 在途清痕/私密切换变体）；AAD 迁移截止读码；自跑 `npm test` 487/487 + smoke PASS + e2e-gate 9 步 PASS，`test:e2e` 独立跑首跑 reload2 boot 超时（页面文本 `nf`）、重跑 9 步 PASS（flake 记账，截图副作用已还原）。未碰真机。
- 只读评审，未改代码（仅写本报告）。

## 结论：不达标（整体 9.2 / 10，R3 8.9 → +0.3）

R3 三项 P0 主体全部根治属实：在途写代际全线（memory add/correct/recall/syncNow、secretary drain/attach、connect dispatch、sync flush）、原生清痕账目补全（闹钟/围栏盲取消 + id 索引 + 接收器幽灵抑制、通知 cancelAll 回读、小组件刷新、附件递归、JS 口径四项未证实即 verified=false）、写闸全键（info/keys 失败全表 slotError + 全局 writeBlock、quarantine 落盘确认才开闸、secureStore 读失败键写闸）。P1 四项（probe 过期闸、ledger 绑文本、墓碑同文收紧、AAD 迁移截止）均落地。dream 直达 active、明文凭据两类否决本轮未复现；providers 发现的 key 出站面主体干净（见单列审）。

**但一票否决仍命中 1 类：清痕假报（新出站面漏代际，窄口径）。** 本波新增的 `llm.discoverModels` 不带代际校验：发现请求在途时清痕（`llm.clear()` / scope=all `_invalidateAfterClear()`），请求完成时把 `modelsCache` 写回安全区，`llm_cfg` 在清后复活（探针实测：清后 store 为空 → 发现完成 → `sa_sec_v1:llm_cfg` 重现，含供应商 base + 模型列表；不含 key）。装配层复扫只抓复扫前完成的写回，发现超时上限 10s、且填 key 防抖自动触发，在途窗口是常态。R3 E1 的病灶在旧模块全堵上了，新模块又开了一个同型口——在途失效清单没有随新出站面同步，这正是本席要拦的。

9.5 还差：否决清零（discover 代际 + 同类新面清单化）+ providers 回显/重定向两项 P1 + 真机证据。

## 分数表（可靠性/安全席，R3 → R4）

| 模块 | R3 | R4 | 变化依据（一句话） |
|---|---|---|---|
| M1 storage | 8.7 | **9.2** | info/keys 失败全键写闸+全局 writeBlock、quarantine 双槽隔离落盘确认才开闸、清后解除闸残留，探针/测试属实；未知未来键靠全局闸兜底，登记纪律仍是人为契约 |
| M2 embedding | 8.8 | **9.1** | 模型/vocab SHA-256 清单校验、无法校验拒绝加载明说降级；真机延迟/耗电未量化照旧 |
| M3 recall | 9.2 | **9.2** | 本轮未动（secret 表已与 M8 单源）；在途 recall 清后不返回已清文本（memory 门面代际） |
| M4 governance | 9.1 | **9.3** | 存量伪造 ledger/dream 自报 verified/secret-like 无 approve 记账 govern 时摘除降级（测试）；db 内伪造仍属加密库内威胁 P2 |
| M5 extraction | 8.9 | **9.1** | 转发/引用降 import 档进 candidate、装配层按档 admit + toast 明说，R3 残差根治；规则判据本身仍可被改写绕过（candidate 兜底） |
| M6 llm（含 providers） | 9.2 | **9.0** | 发现同闸/公网 http 拒绝/缓存不含 key/错误 scrub 主体干净；但 discover 在途清痕复活 llm_cfg（否决项）、服务端回显 key 作模型 id 可落缓存、重定向 x-api-key 不剥离 |
| M7 sync | 8.8 | **9.2** | ledger 绑文本（换文重种子）、墓碑同文高 version 不复活、flush 在途清痕丢弃、valid_until 入境钳制，均有对抗测试；manual 异文撞墓碑仍 LWW 放行（已明说取舍） |
| M8 security | 8.9 | **9.2** | secureStore 读失败写闸、损坏行先删后验、原生账目 JS 口径收紧、AAD 一次性迁移+截止+schema 对账；同形 JSON 键（llm_cfg↔sync_cfg/connect_cfg）旧行调换仍可洗白（P2） |
| M9 connect | 8.7 | **9.2** | probe 过 expires_at 闸、过期水合合法转移 ready 不 reject、重连不带过期 token、dispatch 在途清痕丢弃（测试+读码） |
| M10 secretary | 8.8 | **9.1** | drain/attach 在途清痕丢弃不 ack、原生闹钟/围栏/通知/小组件/附件递归账目补全、幽灵闹钟接收器抑制；id 索引文件删除未验 + SharedPrefs 未证实标记不清（P2） |
| **整体** | **8.9** | **9.2，不达标** | 否决项（清痕假报窄口径，新面漏代际）未清前不谈平均分；清否决+P1 后可望 9.3–9.4，9.5 须真机证据 |

## R3 P0/P1 对抗复验（逐项）

### 已根治（探针 / 测试 / 读码确认）

- **P0-1 清痕在途写失效（旧面全线）**：memory add/correct/recall/syncNow 发起记代际、完成校验丢弃并 `stats.clear_discard_last` 明说，cleared 自动解除只许清后新发起；secretary drain 三段校验（不入账/不 ack/不落盘）+ attach 代际；connect dispatch 流事件与结果代际丢弃；sync flush 在途 clear(dropQueue) 结果丢弃、队列键不写回、remote 不交回。对应对抗测试在仓（facade/secretary/connect/sync R3 P0 用例），本席读码核对代际 bump 点与校验点配对无缺口（旧面）。**新面 discover 漏网，见 E1。**
- **P0-2 原生清痕账目**：`clearAllData` 保险箱读不出时凭 id 索引按 requestCode 盲取消闹钟（含 #snooze 变体）/围栏，无 complete 索引计 remaining + 置未证实标记持续计账；通知 cancelAll 后 API≥23 回读 active 计数证实；小组件 refreshAll 空文本；附件+拍照 cache 递归删+递归复扫计数；JS 侧 `nativeProven` 要求四项字段全 true，旧原生无字段同算未证实。ReminderReceiver 触发前查保险箱成员，清后幽灵闹钟不弹不续排（标题/备注明文不见人）。读码属实，真机未验。
- **P0-3 写闸全键 + quarantine 确认**：info 失败对 `ALL_NATIVE_KEYS` 全表登记 slotError + 全局 writeBlock（秘书/同步/凭据空写全拒，原文不覆盖）；keys() 枚举失败全局闸（未知键也拒）；quarantine 双槽分别隔离、全部落盘 promise resolve 后才清闸+置 quarantined，失败保持 writeBlock；secureStore 读失败键 set 拒绝（直连 plugin 不经 M1 的口也堵上）；清后 `_clearWriteGate`/hydrateErrors 清除，首次真实写入不被旧闸拒。
- **P1 probe 过期闸**：probe 与 gateConfigured 同口径查 expires_at、过期转 auth-failed 零出站，重连退避同查，过期水合走合法转移 ready 不 reject（测试：fetches=0）。
- **P1 ledger 绑文本**：sync merge 胜出同文保留本地记账、换文重种子 sync 档，evidence/days 随 ledger 重算；R3 探针剧本（dream candidate 经 correct 得 manual 记账→远端换文→govern）入仓为对抗测试，不转正。
- **P1 墓碑收紧**：manual/chat-rule 撞墓碑须 version 严格大于且 thash 不同才算新建，同文高 version 不复活不删墓碑（测试）；异文放行是已明说 LWW 取舍。
- **P2 批量**：AAD 一次性全量迁移+meta 截止标记（清痕不删标记、新写恒 AAD、截止后回退永久关闭，迁移在 run() 入口先于一切操作）；clearTraces 损坏行 get 失败不阻断 remove、先删后验；M5 转发降档；embedding 模型哈希校验；判据/secret 补充表 M8 单源。

### 未根治 / 新抓（证据）

- **E1 discover 在途清痕复活 llm_cfg（否决项，本波新面）**：`llm.discoverModels` 不捕获 generation。探针：save 配置 → discover 在途（fetch 挂起）→ `llm.clear()` 后 store 为空 → 放行 fetch → 结果正常返回且 `cachePersisted=true`，`sa_sec_v1:llm_cfg={"modelsCache":{...base+models}}` 写回，`llm.cfg` 同步复活。scope=all 路径同型（`_invalidateAfterClear` bump 代际但 discover 不查，装配复扫后完成即逃逸）。不含 key，故不是明文凭据；但「全部删除 verified」之后供应商地址+模型列表重现，是清痕假报。同型变体：发现 在途开私密模式，完成照常返回列表+落缓存（探针实测；请求在开私密前已出站不可召回，但落盘与返回应在完成时复检私密态/代际）。
- **E2 服务端回显 key 进模型列表落缓存（P1）**：错误体回显已 scrub（精确/Bearer 形态探针零泄漏，前缀截断回显只露前 12 字符属服务端自曝、非本机新增泄漏面）；但成功响应模型 id 未过 scrub/secret 形态过滤——探针：上游返回 `{data:[{id:<key>}]}`，id 原样返回，`sanitizeModelsCache` 原样保留，随 llm_cfg 落安全区并在 UI 列表展示。恶意/被攻破的自定义端点可把 key 写进持久缓存与界面（截图/分享面）。模型 id 应过 isSecretLike/scrub(key) 过滤。
- **E3 重定向不剥离 x-api-key（P1）**：discover（及聊天同型）fetch 未设 `redirect:'error'/'manual'`。fetch 规范跨源重定向只剥 Authorization，`x-api-key` 自定义头会随 302 转发到重定向目标——Anthropic 协议 key 的出站面从用户选定端点扩大到其重定向指向的任意第三方。用户选的端点本就拿到 key，但重定向目标不是用户选的。应拒绝重定向或同源校验。
- **E4 原生索引/标记残留未计账（P2）**：clearAllData 无条件 `deleteIdIndex` 但删除结果不验、不计 remaining——索引文件（提醒 id 明文）删失败时 verified 仍可为 true；`alarms_unverified` SharedPrefs 标记 clearAll 不清（仅布尔，无内容，记账即可）。围栏无对应未证实标记：保险箱可读但为空、旧版围栏不在保险箱时 geofencesCancelled 直接 true（闹钟有标记、围栏没有，不对称）。
- **E5 AAD schema 对账同形键可洗白（P2）**：`legacyPlainMatchesKey` 对 `sec:llm_cfg` 走 default（任意 JSON 对象放行），`sec:sync_cfg`/`sec:connect_cfg_v1` 只查有 base——三者同形，旧版无 AAD 行在三键间调换仍可通过对账重写为 AAD 版。截止后窗口关闭，风险限于升级后首次运行前已被调换的存量；llm_cfg 应查 key/base/model 字段集与 sync/connect 区分。
- **E6 门禁 flake（P2）**：本席首跑 `npm test` smoke 因 dist 陈旧（index 未引用新 bundle hash）红、e2e-gate build 后重跑全绿——smoke 查存量 dist 而非本轮产物，假红；`test:e2e` 独立首跑 reload2 boot 超时（`nf`）、重跑 PASS。假红不假绿，但门禁可信度打折，9.5 前应收口（smoke 前 build 或 dist 缺失/陈旧明说跳过）。

## providers 自动发现安全审（单列）

| 面 | 结论 | 证据 |
|---|---|---|
| key 只进必需头 | ✅ | Anthropic `x-api-key`+`anthropic-version`，OpenAI `Authorization: Bearer`，余只 Accept；`credentials:'omit'`、`referrerPolicy:'no-referrer'`、`cache:'no-store'`，key 不进 URL/body |
| key 不落日志/错误 | ✅（错误体）/ ⚠️（模型 id，E2） | classifyStatus/scrub 精确替换，探针精确/Bearer 回显零泄漏；成功列表 id 未过滤 |
| 公网 http 拒绝 | ✅（llm 层） | endpointRejection 同聊天口径，探针 kind=insecure 零 fetch；纯函数 discoverModels 本身不查（探针直调公网 http 照发）——靠调用方闸，settings fake-store 兜底路径只查 privateMode 不查 insecure/gateUnknown，生产走 llm 层无此口，但纯函数应自带闸防未来误接 |
| 私密同闸 | ✅ 发起时 / ⚠️ 在途切换（E1 变体） | 私密无本地端点拒绝（探针 fetched=false）、有本地只带 localKey 远程 key 永不发本地、闸未知 fail-closed；发起后开私密不复检 |
| 缓存不含 key | ✅ | sanitizeModelsCache 只留 models/fetchedAt/providerId/base/protocol，条目/模型数封顶；base 经 normalized 剥 userinfo/query |
| 发现不偷存 key | ✅ | 未保存的输入 key 只用于本次请求，缓存落盘 snapshot 取现 cache（旧 key 不被新输入覆盖、新 key 不被偷存）；点选模型走 save 才落盘 |
| 错误分类不泄漏 | ✅ | kind 分类（auth/balance/rate-limit/not-supported/server/network/timeout/empty/bad-shape/insecure/private）文案不含 key/对话/设备信息，detail scrub+截 160 |
| 自动出站面 | ⚠️ P2 | 选供应商后填 key 防抖 900ms 自动发现（key≥8）：打字停顿会把未填完的 key 发往目录端点，用户未点保存/刷新即出站。端点是目录 https、key 本就是给这家的，风险低；但「填了就发」应在 UI 明说，且 base 被改成自定义地址后自动发现不应沿用（现 pendingPresetId 在场即触发，base 手改后仍自动发往手改地址——用户自己改的地址，记账明说即可） |
| 目录诚实性 | ✅ | verified=false 条目 note 明说未实测、OAuth 未接明说、无内置 key、私人中转不进目录；真 key 逐家实测未做（真机账） |

## 必须改清单（按优先级）

### P0（一票否决）

1. **discover 代际+私密复检**：`llm.discoverModels` 发起捕获 generation，完成落缓存/返回前校验——代际已变（clear/清痕/save 换配置）丢弃结果不落盘并明说（kind='aborted' 或 stale 标记）；完成时私密态已开且目标是远程的，同样不落缓存。在途失效清单随新出站面同步的机制要留痕（契约文档列全出站面清单，新增面必须登记代际/私密/清痕三闸）。

### P1（可靠性 / 信任边界）

2. 模型 id 过滤：parseModelsPayload/sanitizeModelsCache 丢弃 isSecretLike 或含本次 key 的 id（E2）。
3. fetch 重定向收口：discover 与聊天出站设 `redirect:'error'`（或 manual+同源校验），x-api-key 不跨源转发（E3）。
4. 纯 discoverModels 自带 insecure 闸（或 settings 兜底路径补 endpointRejection+gateUnknown），不靠调用方自觉。

### P2（纵深）

5. id 索引删除验结果计 remaining；围栏补未证实标记与闹钟对称；clearAll 清 SharedPrefs 标记（E4）。
6. AAD schema 对账区分 llm_cfg/sync_cfg/connect_cfg 字段集（E5）。
7. 门禁 flake 收口：smoke 与 dist 新鲜度、E2E reload2 boot 超时根因（E6）；自动发现出站 UI 明说。

## 真机未验项（计入风险，不冒充）

本席未碰设备；APK 在仓 `app-debug.apk` 25,835,766 B（本席未验签、未装机）。以下全未验，任一翻车再扣分：Keystore 加密真落盘与密钥失效恢复、AAD 旧密文真机一次性迁移+截止后回退关闭、clearAll 删密钥后重启新建、clearTraces scope=all 真机全清（含附件/保险箱/闹钟盲取消/围栏/通知 cancelAll/小组件刷新——E4 正是此项读码预判）、幽灵闹钟抑制不误伤正常提醒/贪睡、私密模式真机出站与 LAN http cleartext 拦截、精确闹钟/开机恢复/通知监听/地理围栏/小组件/分享菜单全链路、SecretaryActionActivity 限频、语音识别联网与否、WASM embedding 真机延迟耗电（哈希校验后加载时长）、**providers 逐家真 key 发现**（仅 MiniMax 国内/DeepSeek 有 CCP ping 背书，目录其余 9 家未实测、/v1/models 形态与默认选中真机未验）、真 BYOK 聊天、真 super-agent 主机配对/派单/同步（同步端点主机未实现，属提案）、杀进程防抖窗口丢写、过期 token 真机重连。9.5 必须等这批证据。

## 肯定项（不放水也要记账）

R3 五线修复主体属实且对抗测试入仓（不是只改代码不留探针）：在途代际、原生账目、写闸全键、ledger 绑文本、墓碑收紧、probe 过期闸、AAD 截止、M5 降档、模型哈希。487 测试全绿、E2E 9 步过。providers 新面主体按同闸口径接的（私密/公网 http/缓存无 key/错误 scrub/目录诚实标注），不是裸奔上线——漏的是在途代际这一格，与 R3 E1 同型。差距已从「多面漏闸」收窄到「新面清单同步 + 回显/重定向边角 + 真机证据」。清 E1 后这条线离 9.5 只剩 P1 两项与真机账。

## 冲 9.5 条件

1. E1 否决清零 + 出站面清单机制留痕（防下一波新面再漏代际）；
2. P1 三项（模型 id 过滤、重定向收口、纯函数自带闸）落地带对抗测试；
3. 真机证据批：clearTraces scope=all 全清实测、AAD 迁移、providers 至少默认家（MiniMax 国内）真 key 发现+聊天、幽灵闹钟抑制不误伤、私密真机出站；
4. 门禁 flake 收口（连续多轮 npm test + E2E 稳定绿）。
