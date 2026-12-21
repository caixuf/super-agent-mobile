# super-agent-mobile 后端评审 R8 · 可靠性与安全席（换人对抗复评）

- 对象：`652a217`（R7 六线修复集成，611 测试口径）；后端 10 模块 + M11 providers + 原生层（含 HttpStream 桥）+ 装配层
- 对照：R7 9.4（P1：N1 桥取消竞态、N2 无界排队、E4 签名存量；P2：N3 导出嵌套、N4 桥未登记、N5 生命周期、E1 杀进程窗口、E5 回显、E6 插件面）
- 合同：双席 ≥9.5；假成功 / 明文凭据 / dream 直达 active / 清痕假报任一命中直接不达标；9.5 不放水，存量/真机未闭环该扣就扣
- 方法：自写探针（/tmp，未入仓）——桥 JS 侧 mock 对抗（预 abort / addListener 挂起期 abort / start IPC 期 abort / 无消费灌 200×16KiB / 边读边流 4.9MB / done·error 先于 headers / headers 后 abort / 并发 read / text()+json() 并发 / 坏 base64 / 100 并发 start，逐项数 listener 泄漏与 cancel 调用）；导出植入探针（evidence/cluster/flags/history/ledger/audit/meta 嵌套 otp/pin/seed + 顶层 apiKey/authorization + device_id 子串 + 墓碑明文）；桥 Java 全文读码（墓碑/占位/有界池/destroy/readTimeout/error 脱敏/TOCTOU 窗口）；verify-apk 进链实测三态（`npm run verify:apk` 真包 / `--require` 无工具链 / standalone SKIP）；当前 APK 内容核对（sha256 与 README 对账 + dex/assets 内 R7 修复串在场）；出站面全仓 grep 对账；定向测试自跑 native-http+storage 75 全绿（未跑全量 `npm test`，其 smoke 段 build 写 dist，只读约束下不跑；611 口径未独立复核）。未碰真机/模拟器、未改源码（仅写本报告）。

## 结论：不达标（整体 9.45 / 10，R7 9.4 → +0.05）

R7 冲 9.5 四条件关了三件半：①N1/N2/N4/N5 桥四件代码面真闭（探针逐项过，见下），只剩窄 TOCTOU 与新抓的并发 read 挂死等 P2 边角；④N3 导出嵌套收口 + E1 杀进程窗口明说落地。**卡 9.5 的仍是②③两件非代码账，且一件没动**：E4 签名存量——旧包（8a38516a…）版本/导出 UI 仍未确认、keystore 仓外备份仍「未确认」、恢复演练仍未做（登记表如实标，不假报，但如实标 ≠ 闭环），verify-apk 只进了 opt-in 段（`SA_BUILD_VERIFY_APK=1` 才串 build，默认 build/test 链不验，发布靠人记得跑 `npm run verify:apk`）；真机证据——当前基线包 `3ba2d081…` 无任何设备运行证据，模拟器报告 `emu-cors-fix-20261221.md` 是旧包 `129756ef…`（桥初版真 key 全链属实，但 N1 墓碑/N2 队列上限/N5 destroy 三件 R7 修复不在那个包里），真机（OnePlus 16）当前包未装未验。代码面已摸到 9.5 门槛，存量+真机两账不清，9.5 不给——这正是 R7 条件写死、不能因代码修得好就豁免的部分。

## 分数表（可靠性/安全席，R7 → R8）

| 模块 | R7 | R8 | 变化依据（一句话） |
|---|---|---|---|
| M1 storage | 9.3 | **9.4** | N3 值类型收口探针全过（嵌套植入零泄漏+sanitized 计数明说）；往返不变量自检裁剪 |
| M2 embedding | 9.1 | **9.1** | 未动；E6 独立 e2e 路径仍在 |
| M3 recall | 9.2 | **9.2** | 未动 |
| M4 governance | 9.3 | **9.3** | 未动 |
| M5 extraction | 9.1 | **9.1** | 未动 |
| M6 llm（含 providers） | 9.4 | **9.4** | 桥队列上限使 body cap 内存面成立；并发 read 挂死（新抓 R8-2）+ E5 回显照旧抵消 |
| M7 sync | 9.3 | **9.3** | 未动；未迁桥裂缝已明说登记（测试通≠实际通） |
| M8 security | 9.3 | **9.4** | error 脱敏/destroy/verify --require 三态实测属实；E4 存量未闭、verify 默认链不串 |
| M9 connect | 9.3 | **9.3** | 未动；未迁桥同 M7 |
| M10 secretary | 9.3 | **9.3** | 未动（证据绑定 R7 已验） |
| 原生桥（计入 M6/M8） | 9.0 | **9.3** | N1 墓碑+占位/N2 2MiB 队列界/N4 清单登记/N5 destroy+readTimeout+error 脱敏全落地；残差 TOCTOU 窄窗+墓碑陈旧 id 挂死+池 core=2 排队语义 |
| **整体** | **9.4** | **9.45，不达标** | 代码面三件半真闭，E4 存量 + 当前包真机零证据两账原样悬空 |

## R7 必须改对抗复验（逐项判定）

### 已根治（探针/实测）

- **P1 N1 桥取消竞态**：Java `start()` 同步登记 inflight 占位（`putIfAbsent`，registryLock 内查墓碑+登记原子），`cancel` 先于注册记入有界 LRU 墓碑集（256），start 见墓碑不派发、请求不发出；重复 id 明说 reject。JS 侧探针：预 abort → start 0 次/listener 0；addListener 挂起期 abort → start 0 次、listener 摘除零泄漏（R7 探针 G 的泄漏已死）；start IPC 期 abort → cancel 已发（原生侧墓碑/占位二选一兜底）、fetch AbortError settle、listener 0。headers 后 abort → 弃缓冲 reader 立刻抛、cancel 1 次。**残差见新抓 R8-1/R8-3（窄窗与陈旧墓碑）**。
- **P1 N2 桥背压/队列上限**：JS 队列字节上限 2MiB（解码前按 base64 长度预估、超限不分配），探针无消费灌 200×16KiB → 恰在 2MiB 处 terminate、cancel 原生 1 次、明说错误、listener 清理；边读边流 300×16KiB=4.9MB 长响应不受影响（窗口界非总量界，口径对）。providers 1MiB cap / llm 累计上限在内存面重新成立。残差：超限 error 排在已队列 2MiB 之后，消费者须先排空才见错误（有界保留，非泄漏）；JS 侧并发 fetch 数无界（探针 100 并发 start 全派发、100 listener），生产面由原生池（8 线程+32 队列，满载 emitError 明说拒绝）兜底，聚合队列内存理论上界 = 在产请求数×2MiB。
- **P2 N3 导出嵌套收口**：exportShape 全字段值类型收口（expStr/expInt/expStrArr/expValidUntil fail-closed 等），植入探针——`evidence:{otp,pin,nested}`、`cluster:{pin}`、`flags:[{seed}]`、`history.by:{otp}`、`evidence_ledger.otp`、`audit.detail:{otp}`、`meta.migrated_from:{pin}`、顶层 apiKey/authorization、墓碑明文、device_id 子串**零泄漏**，清洗计数 `sanitized_fields=8` 进 meta 明说；SECRET_KEY_RE 补 otp/pin/seed/private 词界锚定（superseded_by 不误伤）。白名单保证对嵌套层成立。
- **P2 N4 桥面登记**：契约出站清单补 HttpStream 行（四闸逐项）+「桥面口径」专节（任意 URL 原语/调用方限定三处/受信本地代码承重假设/key 去向/重定向等义全明说），sync/connect 未迁桥裂缝（测试通≠实际通）亦写死。原生 method 白名单未做（登记路线二选一，合规），任意 method/headers/body 原语面照旧但已明说。
- **P2 N5 生命周期与错误面**：`handleOnDestroy` 断全部在途连接+清 inflight/墓碑+`pool.shutdownNow()`，destroyed 后 start 明说 reject；readTimeout 0→300s 有限兜底（JS idle/总超时为主口径，注释明说）；error 事件脱敏——`safeMessage` 只带异常类名+固定文案，不透传 exception message（host/URL 不出桥），queue 满/duplicate/destroyed 均为固定串；Java 无 Log 调用、key 只进头不进 URL/事件，读码复核属实。
- **P2 E1 杀进程窗口明说**：契约专节写死（discover 列表已落盘、私密 save/回滚前杀进程 → 重启私密关+列表在，无自动纠正，恢复路径明说），不再宣称落盘窗口全闭环。

### 未根治 / 部分（证据）

- **P1 E4 签名存量：verify 进链半步，存量本身原样未闭**。进链实测：`npm run verify:apk`（= `--require`）真包 PASS（仓根 APK sha256 `3ba2d081…` 与 README 一致、证书 `1089c560…`，且 dex/assets 内含 R7 修复串——队列上限文案、`plugin destroyed`/`duplicate id`——包确为当前基线产物，非旧包冒充）；`--require` 无工具链 exit 1 明说未验（SKIP 串链假绿已堵）；standalone SKIP exit 0 不报 PASS。**但**：build 串验是 opt-in（`SA_BUILD_VERIFY_APK=1` 才跑，默认关），`npm test` 链不含 verify——「进构建/交付链」只进了一半，默认路径仍靠人自觉跑。存量三项全未动：①手机旧包（8a38516a…）版本/导出 UI 未确认，迁移不可执行、数据保全悬空；②keystore 仓外加密备份未确认（登记表如实标）；③恢复演练未做。debuggable=true/versionCode 恒 1/release 未签名照旧（自用口径明说）。R7 条件②要求「旧包处置确认+一次真迁移（或明说放弃）、备份登记+恢复演练、verify 进链」——三项只 verify 进了半步。
- **P2 E5 回显形态照旧**：`keyEchoForms`/`isUsableModelId` 仍大小写敏感 `includes`，去横线/大写变体（R7 探针存活形态）未动，照旧记账。
- **P2 E6 插件面**：Filesystem/Share/HttpStream 三面口径已登记；`test:e2e` 独立路径仍在 package.json（scripts/README 登记口径，部分缓解），未收口/未废弃明说。
- **R4/R5 P2 未动项**：原生 id 索引删除不验/围栏无未证实标记/SharedPrefs 标记不清、AAD 同形键调换、settings 测试连接公网 http 只警告不拒绝且私密态手动带 key 出站——全部照旧记账。R7 条件④后半「R4/R5 P2 至少清一项证明存量在动」未兑现（N3/E1 是 R7 新账，非存量）。

## 新抓

- **R8-1 桥取消 TOCTOU 窄窗残留（P2）**。墓碑/占位关掉了「cancel 先于注册」的主窗口，但 run 内是 check-then-act：`if (holder.cancelled) return;` 与随后的 `getOutputStream().write()` / `getResponseCode()`（GET 实际发请求点）之间 cancel 插进来时，`conn.disconnect()` 对尚未连接的 conn 是 no-op，请求仍可能发出（key 头+body），响应事件发给已清理的 listener 被丢弃。与 R7 N1 同族、窗口从「线程池排队期」缩到「两条语句之间」（微秒级），概率大降但语义未全闭——「取消后请求不得发出」仍不是硬保证。真机时序未测。修法方向：连接建立后、写 body/取响应码前在同一临界区复查 cancelled 并主动 disconnect，或接受窄窗并在契约明说概率口径。
- **R8-2 JS 桥并发 read() 挂死（P2）**。探针：同一 reader 两次并发 `read()`，第二个覆盖 `readerWaiter`，第一个永不 settle（300ms 判定 HANG，chunk+done 到达后仍挂）；`text()` 与 `json()` 并发同理——text 挂死、json 独占数据返回。fetch 规范下并发 read 应排队，当前适配层单 waiter 假设未明说。现行生产调用方（llm 单循环读、providers/settings text() 单用）不触发，属适配层契约缺陷：任一未来调用方并发读即静默挂死（无超时自愈，除非外层 abort）。修法：waiter 队列化，或 text/json 共用同一 readAll promise 并明说 body 单次消费。
- **R8-3 陈旧墓碑可吞新请求且无终态事件（P2）**。cancel 落在请求已结束（inflight 已移除）之后会记墓碑；JS id 是页面内单调 `hs${++seq}`、页面重载后 seq 归零，若插件实例跨 WebView 重载存活，陈旧墓碑 `hs1` 会吞掉新页面首个请求——且墓碑路径 `call.resolve()` 后**不发任何终态事件**，JS fetch 只能靠调用方超时/abort settle（llm/discover 有计时器，settings 测试连接口径未逐字核）。修法：墓碑命中也 emit error 终态（JS 已 abort 时被 finished 丢弃，无害），或 id 带页面随机前缀防重用。
- **R8-4 原生池 core=2 排队语义（P2，可靠性）**。`ThreadPoolExecutor(2, 8, queue=32)` 语义是队列满 32 才扩到 8 线程——第 3 个并发流（聊天长流+发现+测试连接同开）不是上新线程而是排队等前两个流结束，长流可占数分钟；被 JS 超时 abort 的排队任务仍占队列位直到被取出。界是有了（满载明说拒绝属实），但并发可用性与注释「聊天流+发现+测试连接并发远低于此」的预期不符。修法：core=max=8 或队列改 SynchronousQueue 语义。
- **桥肯定面复核**：重定向不跟随（`setInstanceFollowRedirects(false)`）、只收 http/https、明文 http 被 network_security_config 拦（仅 localhost，读码属实）、connectTimeout 15s、authHeaders 单一真相源、done/error 先于 headers 时 fetch 直接 settle 不挂死（探针过）、坏 base64 明说中断+cancel、chunk 先于 headers 正常入队。骨架与边角本轮都对，残差在竞态窄窗与适配层契约两处。

## 出站面清单全仓核对（本席独立 grep，R8）

| 出站面 | 清单登记 | 代际 | 私密 | 清痕 | 重定向 |
|---|---|---|---|---|---|
| llm chatStream/chatComplete（经桥） | ✅ 桥等义已登记 | 流中 clear 残差明说 | ✅ fail-closed | ✅ | ✅ 原生不跟随 |
| llm discoverModels（经桥） | ✅ | ✅ 三复检 / ⚠️ 杀进程窗口已明说 | ✅ | ✅ | ✅ 同上 |
| providers 纯函数 | ✅ | signal+timer 全程 | insecure+boundOrigin | 不落盘 | ✅ 桥等义/注入 fetch error |
| settings 测试连接（经桥） | ✅ | inflight abort | ⚠️ 手动可出站（P2 照旧） | 不落盘 | ✅ 原生不跟随 |
| sync flush/fetchHost* | ✅ 未迁桥明说 | ✅ | ✅ | ✅ | ✅ error+omit（WebView fetch） |
| connect probe/tasks/dispatch/pair | ✅ 未迁桥明说 | ✅ | ✅ | ✅ | ✅ fetchInit 强制（WebView fetch） |
| extraction LLM 抽取 | ✅ | 经 llm | ✅ 暂停 | 不另存 | 经 llm ✅ |
| embedding 模型 fetch | ✅ | 本地资产 | 不出设备 | 不适用 | 本地 |
| 原生语音识别/TTS | ✅ | 系统委托 | ✅ 证据绑定（R7 验） | 文本只入捕获 | EXTRA_PREFER_OFFLINE（偏好非保证） |
| 备份导出/导入 | ✅ | 当场显式 | ⚠️ 明说放行+警告 | ⚠️ 清痕不清导出文件已明说 | 本地/分享，明文警告已落地 |
| 原生桥 HttpStream | ✅ **本轮补登记（N4 闭）** | ⚠️ 取消窄窗 R8-1 | JS 层闸、桥本身无闸（已明说） | 不落盘/不写日志 | ✅ 不跟随（读码） |

JS 层无清单外 fetch（grep：llm/providers/settings 经 defaultFetch、connect/sync 全局 fetch、embedding 本地资产，三处与清单一致）；原生直连网络仅 HttpStream 一处；innerHTML 仍仅静态图标/esc() 构建器，无已知注入点（桥承重假设未破）。

## 必须改清单（按优先级）

### P1（存量 / 证据，非代码）

1. **E4 签名存量真闭环**：确认手机旧包证书/导出能力并完成一次真迁移（或明说放弃保数据）；keystore 仓外加密备份登记 + 恢复演练；verify-apk 进默认交付链（build 默认串或发布脚本写死，非 opt-in）。
2. **当前包设备证据批**：基线包 `3ba2d081…` 至少模拟器原包复测（桥真 key 发现+真聊+流中取消释放+队列上限长流），真机装机复验另账（见下）。

### P2（纵深 / 适配层契约）

3. R8-2 并发 read waiter 队列化（或明说单消费契约+text/json 共用 promise）；R8-3 墓碑命中发终态事件或 id 防重用；R8-1 TOCTOU 窄窗明说或临界区复查；R8-4 池 core 语义修正。
4. E5 回显大小写/去分隔符；E6 test:e2e 收口；R4 P2 三项至少清一项。

## 真机未验项（计入风险，不冒充）

本席未碰设备。证据分账：`report/emu-cors-fix-20261221.md` 为旧包 `129756ef…` 模拟器证据（Pixel 6 AVD、真 key 经桥发现 11 模型→保存→测试连接→真聊→记忆问答全链、CORS 拦截 0 条，属实且有价值），但该包不含 R7 桥修复（墓碑/队列上限/destroy/error 脱敏），且非真机；当前基线包 `3ba2d081…`（含全部 R7 修复，内容核对属实）**无模拟器、无真机运行证据**。逐项账：

- **原生桥当前包真运行**：真 key 发现→真聊全链（当前包）、3xx 真上游不跟随、流中取消原生连接真释放、R8-1 窄窗真机时序、长流式队列上限/内存、LAN http cleartext 拦截、error 脱敏真机形态、destroy 后重建——全部未验，mock 探针不算。
- **装机/迁移本身**：旧包（8a38516a…）版本与导出 UI 未确认；导出→卸载→装新包→导入未真机走过；Filesystem DOCUMENTS 写与 CACHE+Share 兜底落盘未真机确认（E4 实操面）。
- Keystore 加密真落盘与密钥失效恢复、AAD 旧密文真机迁移+回退关闭、clearAll 删密钥后重启新建；debuggable 包 run-as 数据面。
- clearTraces scope=all 真机全清（附件/保险箱/闹钟盲取消/围栏/通知 cancelAll/小组件刷新/id 索引删除）；导出文件清痕外用户认知。
- 幽灵闹钟抑制不误伤；精确闹钟/开机恢复/通知监听/地理围栏/小组件/分享菜单全链路；语音快捷动作私密闸真机行为、preferOffline 是否联网。
- 私密模式真机出站五面（discover/聊天/测试连接/语音识别/TTS）；discover 落盘窗口真机时序。
- 真 super-agent 主机配对/派单/同步（同步端点主机未实现）；过期 token 重连；connect/sync redirect 与 CORS 裂缝真机行为。
- WASM embedding 真机延迟/耗电；杀进程防抖窗口丢写；存储权限弹窗与拒绝降级。

## 肯定项（不放水也要记账）

R7 代码面四件没有一件糊弄：墓碑+占位+同锁登记是正解而非绕法，队列上限选窗口界不伤长流且解码前预估不分配，导出收口连 valid_until fail-closed 与清洗计数都做了，桥面登记把「任意 URL 原语+承重假设」明说不藏，error 脱敏只带类名。verify 三态口径诚实（--require 无工具链真红、SKIP 不报 PASS），当前包内容与基线对得上（修复串在 dex/assets 内，非旧包冒充）。登记表如实标未确认、不假报已备份——诚实面满分，扣分扣在事情本身没做完，不在态度。

## 冲 9.5 条件

1. E4 存量真闭环：旧包处置确认 + 一次真迁移完成（或明说放弃保数据），keystore 仓外备份登记 + 恢复演练，verify-apk 进默认交付链（非 opt-in）；
2. 当前基线包设备证据批：模拟器原包复测（桥真 key 全链+取消释放+长流队列界）为底线，真机装机+迁移全程+clearTraces scope=all+私密五面+AAD 迁移+幽灵闹钟不误伤为完整账；
3. R8-2 并发 read 挂死修掉（适配层契约），R8-3 墓碑终态/id 防重用，R8-1 窄窗明说或收口；
4. R4/R5 P2 存量至少清一项（E5 回显变体最便宜）证明存量在动。
