# super-agent-mobile 后端评审 R7 · 可靠性与安全席（换人对抗复评）

- 对象：`695b914`（R6 七线修复集成 + 原生 HTTP 桥）；后端 10 模块 + M11 providers + 原生层（含新 HttpStreamPlugin）+ 装配层
- 对照：R5 9.3 → R6 9.4（P1：E1 落盘取消变体回滚、E4 签名存量、E3 导出明文警告+清单登记；P2：stripSecrets 纵深/device_id、confirmOnlineSpeech 旁路、回显形态、插件面）
- 合同：双席 ≥9.5；假成功 / 明文凭据 / dream 直达 active / 清痕假报任一命中直接不达标；9.5 不放水，真机/存量未闭环该扣就扣
- 方法：自写探针（/tmp，未入仓）——E1 取消/私密复合复跑 + 新变体（回滚写本身失败、窗口内 clear 复合、set 含糊失败「已写又抛」+取消）；导出植入凭据字段（白名单顶层 + 嵌套对象绕过 + device_id/origin 子串）；语音证据对抗（布尔/过期/重放/未来戳/克隆/getter/数组形态）；原生桥 JS 侧 mock 探针（3xx、addListener 期 abort、流中 abort、无消费排队、error 透传、reader.cancel）+ Java 读码（重定向/日志/事件/取消竞态/生命周期）；verify-apk 三态实测（真包/字节篡改坏包/SKIP）；出站面全仓 grep 对账；定向测试自跑 providers/storage/secretary/native-http/llm 159 + connect/sync/security/governance 189 = 348 全绿（未跑全量 `npm test`，其 smoke 段会 build 写 dist，只读约束下不跑；566 口径未独立复核）。未碰真机/模拟器、未改源码（仅写本报告）。

## 结论：不达标（整体 9.4 / 10，R6 9.4 → 持平）

R6 三件可代码闭环的账全部真闭：E1 回滚写（含回滚失败明说）、E3 明文警告+清单登记+白名单导出+device_id 不外发、E2 语音证据绑定（布尔旁路已死）。**但涨分被两件事抵消**：①本波新信任边界原生 HTTP 桥带入新缺陷——取消竞态（abort 落在原生注册前则请求照发）、JS 侧无界排队使 body 上限在内存面失效、abort 期 listener 泄漏、无生命周期清理，且桥面未登记出站清单（按契约自家规矩「未登记按漏闸处理」）；②E4 签名存量只是口径写死+登记表如实标「未确认」，存量本身（旧包导出能力、keystore 仓外备份、恢复演练）仍未闭环，真机证据仍为零（模拟器报告是桥并入前的旧包 `dd8109c`，当前包 `b78996ec…` 无任何设备运行证据）。机制层继续变窄，但新面缺陷 + 存量 + 真机三账不清，9.5 不给。

## 分数表（可靠性/安全席，R6 → R7）

| 模块 | R6 | R7 | 变化依据（一句话） |
|---|---|---|---|
| M1 storage | 9.2 | **9.3** | 白名单导出+扩正则+device_id/origin 不外发探针属实；白名单字段值不做类型收口，嵌套对象可绕（N3，纵深） |
| M2 embedding | 9.1 | **9.1** | 未动；E6 独立 e2e 路径仍在 |
| M3 recall | 9.2 | **9.2** | 未动（近重治理非本席面） |
| M4 governance | 9.3 | **9.3** | 未动 |
| M5 extraction | 9.1 | **9.1** | 未动 |
| M6 llm（含 providers） | 9.3 | **9.4** | E1 回滚写全变体探针过、authHeaders 单一真相源；桥无界排队（N2）+ E5 回显变体照旧 |
| M7 sync | 9.3 | **9.3** | 未动；仍走 WebView fetch（与桥面不对称，非安全回归） |
| M8 security | 9.2 | **9.3** | 签名存量口径写死+verify-apk 三态实测属实；存量未闭环、verify 未进构建链、debuggable/versionCode 照旧（E4） |
| M9 connect | 9.3 | **9.3** | 未动 |
| M10 secretary | 9.2 | **9.3** | 证据绑定探针全对（布尔/过期/未来/重放全拒）；克隆现铸等价属受信调用方口径，已明说 |
| 原生桥（新面，计入 M6/M8） | — | **9.0** | 重定向不跟随/key 只进头/无日志属实；取消竞态 N1 + 无界排队 N2 + listener 泄漏 + 无 destroy 清理 + 未登记清单 |
| **整体** | **9.4** | **9.4，不达标** | 旧账三件真闭，新桥缺陷 + E4 存量 + 真机零证据抵消涨幅 |

## R6 必须改对抗复验（逐项判定）

### 已根治（探针/实测）

- **P1 E1 落盘回滚写**：探针 A 取消变体复跑——磁盘无远程列表、原配置/key 保留；D 私密复合（save 成功）磁盘私密开且无远程列表；入仓对抗测试三剧本（取消双路/私密 save 失败复合/取消后合法 save 不被回滚覆盖）读码+定向绿。**新变体亦过**：C 窗口内 clear 复合 → 磁盘 `llm_cfg=null` 不复活；E set 含糊失败（已落盘又抛错）+取消 → 回滚后磁盘无远程列表（`persistMayHaveLanded` 在 set 发出前置位，口径对）。B 回滚写本身失败 → `rollbackFailed=true` 且 message 明说「回滚落盘失败，重启后可能仍看到这次列表，请重新保存一次模型配置」，不假报「没有保存」——磁盘残留属实但已明说，此口径可接受。**残差**：杀进程落在 discover set 与私密 save/回滚之间（私密未落盘、列表已落盘，重启私密关+列表在）全仓无明说（llm.js/契约/README grep 无此窗口），回滚写覆盖不了进程死亡，须在契约/README 记账明说（P2）。
- **P1 E3 导出明文警告 + 清单登记**：UI 文案三处明说（「备份是明文记忆：拿到备份文件的人就能读到全部记忆内容，请妥善保管」+「不含 API Key…（记进记忆原文的 key 除外）」+ 私密导入边界），契约出站清单补导出/导入两行 + 备份面口径（私密放行前提、清痕不清导出文件、五路去向）写死。导出植入探针：顶层 `apiKey/authorization/session/llm_cfg`、vec 内 token、history 内 secret、墓碑明文、meta 内 api_key、audit detail 内 `auth=…` 全部剔除；`device_id` 本体与条目 origin 不外发，正文/evidence_sources/history.by/audit 里出现的本机 device_id 子串抹为占位。**纵深残差见 N3。**
- **P2 E2 confirmOnlineSpeech 证据绑定**：探针——布尔 true 拒、过期 61s 拒、未来 +60s 拒、字符串时间戳拒、同对象重放拒、speak 消费后 recognize 重放拒，拒绝时原生零调用；新鲜证据放行、未来 +4.9s（5s 时钟容差内）放行、私密关时不消费证据（入仓测试）。克隆同时间戳新对象/getter/数组形态可放行——本质是「现铸」等价，模块无法证明点击真发生，契约已明说受信调用方口径 + 守卫测试全仓 grep 断言无生产调用方传参（本席 grep 属实，仅 secretary.js 定义处）。此口径成立，不再扣分。
- **P2 stripSecrets 纵深/device_id**：扩正则（passwd/pwd/auth/authorization/cookie/session/bearer）+ 白名单第一层，探针顶层与一层嵌套（evidence.auth、evidence.nested.cookie）全剔。残差 N3。

### 未根治 / 部分（证据）

- **P1 E4 签名存量：口径闭环，存量未闭环**。已做实：debug 自用口径写死（debuggable=true/versionCode 恒 1/release 未签名风险逐项明说）、keystore 备份登记表如实标「仓外备份未确认、恢复演练未做」（不假报已备份）、verify-apk 脚本本席三态实测——真包 PASS（仓根 APK sha256 `b78996ec…` 与 README 一致、证书 `1089c560…`、桥类在 dex 内）、字节篡改坏包 exit 1 红、缺 apksigner 明说 SKIP 不报 PASS、APK 缺失 exit 1。**未闭**：①手机已装旧包（8a38）版本/导出 UI 仍未确认，迁移路径对无导出 UI 情形仍不可执行、数据保全悬空（文档已明说，不等于解决）；②keystore 仓外加密备份仍无证据、恢复演练未做，单点丢失=证书不可再生；③verify-apk 未进 build/test 链（package.json/scripts 无引用，仅 scripts/README 登记），指纹对账靠人自觉，且 SKIP exit 0 若将来串链会假绿；④debuggable/versionCode/release 照旧（已明说，自用口径内可接受，但 9.5 前至少备份登记+真迁移二选一落地）。
- **P2 E5 回显形态照旧**：探针——原样/倒序/base64 模型 id 被过滤，去横线（`minimaxsavedkeyaaaa1`）与大写（`MINIMAX-SAVED-KEY-AAAA1`）仍存活 parse。未动，照旧记账。
- **P2 E6 插件面扩大**：Filesystem/Share 面照旧，新增 HttpStream 面见 N4；`test:e2e` 独立路径仍在 package.json 未收口/未废弃明说（scripts/README 已登记两条路径口径，部分缓解）。
- **R4/R5 P2 未动项**：原生 id 索引删除不验/围栏无未证实标记/SharedPrefs 标记不清、AAD 同形键调换、settings 测试连接公网 http 只警告不拒绝且私密态可手动带 key 出站（本轮经桥出站，口径照旧）——全部照旧记账。

## 新抓（原生 HTTP 桥为重点）

- **N1 取消竞态：abort 落在原生注册前，请求照发（P1）**。Java `start()` 先 `call.resolve()` 再 `pool.execute(run)`，`inflight.put(id, conn)` 在 run 内；JS abort → `cancel({id})` 若先于 run 执行，inflight 无此 id、cancel 空转，随后 run 照常连接并发送完整请求（key 头 + body），响应事件发给已移除的 listener 被丢弃——用户看到已取消，服务端已收到并可能计费/产生副作用。无 cancelled-id 墓碑集、无占位注册。窗口大小取决于线程池排队（cached pool 新线程创建期最宽），真机未测。修法：start 同步登记占位/墓碑，run 连接前查墓碑；或 cancel 记入 cancelled 集、run 首查。JS 侧同族：abort 在 `addListener` 挂起期时 listener 泄漏（探针 G：`listenersLeft=1`、start 未发但 listener 永不移除，闭包滞留，每次此类 abort 漏一个）。
- **N2 JS 侧无界排队，body 上限内存面失效（P1/P2）**。native-http.js chunk 事件无条件入队、无背压：探针 I 无 reader 消费时 2000×16KB=32MB 全量驻留。providers 1MiB cap / llm 累计上限都在 reader 拉取侧计数，生产者（原生线程按网络速度读）快于消费者时队列先涨爆 WebView 内存，cap 来不及触发。用户自选上游被攻陷/异常大响应即可 OOM，流式聊天长响应同理。修法：队列字节上限 + 超限 cancel 原生并明说，或原生侧分块 ack 背压。
- **N3 导出白名单不做值类型收口，嵌套对象绕过（P2 纵深）**。exportShape 只挑键不验值类型：探针植入 `evidence:{otp,pin,seed,private,nested:{x_api}}`、`text:{otp}`、`cluster:{pin}`、`flags:[{seed}]`、`audit.detail:{otp}`、`meta.migrated_from:{pin}` 全部原样导出（正则只挡 auth/cookie/session 等命名）。真实库由引擎固定形状构成（evidence 为计数、text 为字符串），现行无此字段，属纵深缺口；但「白名单第一层、信封外字段根本不进备份」的保证对嵌套层不成立。修法：白名单字段按期望类型收口（非标量丢弃/字符串化前 redact），或 stripSecrets 正则补 otp/pin/seed/private 并在契约明说嵌套口径。
- **N4 桥插件面 = 任意出站原语，未登记清单（P2）**。HttpStream 仅导出 start/cancel 两方法（面本身窄），但参数全任意：任意 http/https URL（明文 http 靠 network_security_config 拦、仅 localhost 放行，读码属实）、任意 method/headers/body、响应全量可读——绕过 CORS 后，任一 WebView 脚本执行点即可绕私密闸/boundOrigin/redirect 策略读任意跨源与 LAN/localhost 服务（此前裸 fetch 受 CORS 预检+不可读约束）。当前动态文本全走 textContent、innerHTML 仅静态图标/esc() 构建器（grep 属实），无已知注入点；但契约出站清单未登记 HttpStream 行（llm/providers/settings 三行仍写 `redirect:'error'`，桥面等义性未登记），按契约自家规矩「未登记的出站面评审直接按漏闸处理」。修法：清单登记桥行（代际/私密/清痕/重定向四闸 + 受信本地代码口径明说），或原生侧加 method 白名单（GET/POST）收窄。
- **N5 桥生命周期与错误面（P2）**。HttpStreamPlugin 无 `handleOnDestroy`（SecureStore/Secretary 两插件都有）：WebView 销毁/重载时 pool 线程与在途连接不释放，`readTimeout=0` 下原生线程可无限期阻塞读（JS 侧 idle/总超时靠 abort→cancel，JS 已死则无人 cancel）。错误事件透传 `e.getClass()+e.getMessage()`：key 不进 URL（全仓 grep 调用方无 query 带 key）故不泄 key，但 message 可含 host/URL 片段，下游 discover detail 经 scrub、chat 经 redact，settings 测试连接展示口径未逐字核。响应头全量回 JS（含 set-cookie 类）属受信面，可接受。key 进 URL/日志/事件回传：读码确认无（Java 无 Log 调用、事件只带 status/响应头/chunk/error message）。
- **桥肯定面（读码+探针）**：`setInstanceFollowRedirects(false)` 不跟随重定向，3xx 原样回 JS（探针 F：302 ok=false、Location 暴露但不自动跟随、start 仅 1 次），providers classifyStatus 3xx→http 错误、llm classifyHttpError 3xx→bad-response 不重试，key 不跨源转发与 `redirect:'error'` 等义属实；只收 http/https 前缀；connectTimeout 15s；流中 abort/reader.cancel 均调原生 cancel 且 listener 清理（探针 H/K）；authHeaders 单一真相源、Anthropic 官方 host 才用 x-api-key 三头。

## 出站面清单全仓核对（本席独立 grep，R7）

| 出站面 | 清单登记 | 代际 | 私密 | 清痕 | 重定向 |
|---|---|---|---|---|---|
| llm chatStream/chatComplete（经桥） | ✅（桥等义未登记 N4） | 流中 clear 残差明说 | ✅ fail-closed | ✅ | ✅ 原生不跟随/3xx 分类 |
| llm discoverModels（经桥） | ✅ | ✅ 回滚写全变体 / ⚠️ 杀进程窗口未明说 | ✅ | ✅ 不复活 | ✅ 同上 |
| providers 纯函数 | ✅ | signal+timer 全程 | insecure+boundOrigin | 不落盘 | ✅ error（桥忽略该字段、原生等义） |
| settings 测试连接（经桥） | ✅ | inflight abort | ⚠️ 手动可出站（P2 照旧） | 不落盘 | ✅ 原生不跟随 |
| sync flush/fetchHost* | ✅ | ✅ | ✅ | ✅ | ✅ error+omit（WebView fetch） |
| connect probe/tasks/dispatch/pair | ✅ | ✅ | ✅ | ✅ | ✅ fetchInit 强制（WebView fetch） |
| extraction LLM 抽取 | ✅ | 经 llm | ✅ 暂停 | 不另存 | 经 llm ✅ |
| embedding 模型 fetch | ✅ | 本地资产 | 不出设备 | 不适用 | 本地 |
| 原生语音识别/TTS | ✅ | 系统委托 | ✅ 证据绑定探针全对 | 文本只入捕获 | EXTRA_PREFER_OFFLINE（偏好非保证） |
| 备份导出/导入 | ✅ 本轮补登记 | 当场显式 | ⚠️ 明说放行+警告 | ⚠️ 清痕不清导出文件已明说 | 本地/分享，明文警告已落地 |
| **原生桥 HttpStream（新）** | ❌ **未登记 N4** | ⚠️ 取消竞态 N1 | JS 层闸、桥本身无闸 | — | ✅ 不跟随（读码） |

JS 层无清单外 fetch；原生直连网络仅 HttpStream 一处。connect/sync 仍走 WebView fetch 与桥面不对称（主机 CORS 依赖），非安全回归、记账。

## 必须改清单（按优先级）

### P1（可靠性 / 信任边界）

1. **N1 桥取消竞态**：start 同步占位/墓碑集，cancel 先于 run 时请求不得发出；JS addListener 期 abort 不漏 listener。两剧本对抗测试入仓（mock 延迟 run/addListener）。
2. **N2 桥背压/队列上限**：JS 队列字节上限 + 超限 cancel 原生明说，使 providers/llm body cap 在内存面成立；大响应慢消费对抗测试入仓。
3. **E4 签名存量真闭环**：确认手机旧包证书/导出能力并完成一次真迁移（或明说放弃保数据）；keystore 仓外加密备份登记 + 恢复演练；verify-apk 进构建/交付链（SKIP 不得串链假绿）。

### P2（纵深）

4. N4 桥面登记出站清单（四闸+受信口径）或原生 method 白名单；N5 handleOnDestroy 清理 pool/在途连接；N3 导出白名单值类型收口；E1 杀进程窗口明说；E5 回显大小写/去分隔符；E6 插件面口径 + test:e2e 收口；R4 P2 三项照旧。

## 真机未验项（计入风险，不冒充）

本席未碰设备。当前基线 `695b914` 包（`b78996ec…`，含桥）无真机/模拟器运行证据——`report/emu-verify-20261221.md` 是桥并入前旧包（`dd8109c`）且聊天靠 CDP 改写 fetch，不代表当前基线。逐项账：

- **原生桥真运行**：真 key 经桥发现→点选→保存→真聊全链（MiniMax 国内/DeepSeek）、3xx 真上游不跟随、流中取消原生连接真释放、N1 竞态窗口真机大小、长流式背压/内存、LAN http cleartext 拦截、桥 error message 真机形态——全部未验，mock 探针不算。
- **装机/迁移本身**：旧包（8a38）版本与导出 UI 未确认；导出→卸载→装新包→导入未真机走过；Filesystem DOCUMENTS 写与 CACHE+Share 兜底落盘未真机确认（E4 实操面）。
- Keystore 加密真落盘与密钥失效恢复、AAD 旧密文真机迁移+回退关闭、clearAll 删密钥后重启新建；debuggable 包 run-as 数据面。
- clearTraces scope=all 真机全清（附件/保险箱/闹钟盲取消/围栏/通知 cancelAll/小组件刷新/id 索引删除）；导出文件清痕外用户认知。
- 幽灵闹钟抑制不误伤；精确闹钟/开机恢复/通知监听/地理围栏/小组件/分享菜单全链路；语音快捷动作私密闸真机行为、preferOffline 是否联网。
- 私密模式真机出站五面（discover/聊天/测试连接/语音识别/TTS）；discover 落盘窗口真机时序（原生 IPC 窗口、回滚写真机复现）。
- 真 super-agent 主机配对/派单/同步（同步端点主机未实现）；过期 token 重连；connect/sync redirect 真机行为。
- WASM embedding 真机延迟/耗电；杀进程防抖窗口丢写；存储权限弹窗与拒绝降级。

## 肯定项（不放水也要记账）

R6 可代码闭环的三件没有一件糊弄：回滚写连含糊失败与 clear 复合都覆盖、回滚失败明说不假报；导出警告/清单/白名单/device_id 四面齐落；语音布尔旁路真死且受信口径诚实明说。verify-apk 三态口径诚实（SKIP 不报 PASS）、签名登记表如实标未确认——不假报已备份，这正是本席要的诚实。桥的骨架是对的（不跟随重定向、key 只进头、无日志、3xx 分类不重试），缺陷在竞态/背压/生命周期/登记四处边角，与 R6「机制闭合、边角残差」的形态一致，只是本波边角长在新面上。

## 冲 9.5 条件

1. N1+N2 桥竞态与背压落地（对抗测试入仓），N4 清单登记 + N5 生命周期清理；
2. E4 存量真闭环：旧包处置确认 + 一次真迁移完成（或明说放弃），keystore 备份登记 + 恢复演练，verify-apk 进链；
3. 真机/模拟器证据批（当前包）：桥真 key 发现+真聊+取消释放、迁移全程、clearTraces scope=all 全清、AAD 迁移、私密五面出站、幽灵闹钟不误伤、原生导出分享落盘；
4. N3 导出嵌套收口 + E1 杀进程窗口明说，R4/R5 P2 至少清一项证明存量在动。
