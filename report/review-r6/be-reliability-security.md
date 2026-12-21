# super-agent-mobile 后端评审 R6 · 可靠性与安全席（换人对抗复评）

- 对象：`3d1683a`（含 `92a5356` 签名固定）；后端 10 模块 + M11 providers + 原生层 + 装配层
- 对照：R1 8.2 → R2 8.7 → R3 8.9 → R4 9.2 → R5 9.3（否决项：落盘窗口私密丢弃假报）
- 合同：双席 ≥9.5；假成功 / 明文凭据 / dream 直达 active / 清痕假报任一命中直接不达标
- 方法：R5 必须改逐项自写探针变体复跑（/tmp，未入仓）：落盘窗口**取消变体**与**私密+私密保存失败复合变体**（R5 只测开私密/clear/排队三剧本）、redirect 全仓 grep + 出站调用面复核、语音闸三态（on/unknown/off）+ confirm 旁路 + 全仓调用方 grep、导出备份植入凭据字段/形态探针、模型 id 编码回显变体（base64/hex/倒序/去横线/大写）、插件权限面（插件 manifest/annotation 源码 + APK badging/xmltree + apksigner 验签）；定向跑 providers/connect/sync/secretary/storage 五套测试 191 全绿（未跑全量 `npm test`，其 smoke 段会 build 写 dist，本席只读约束下不跑；524 口径未独立复核）。未碰真机、未改代码（仅写本报告）。

## 结论：不达标（整体 9.4 / 10，R5 9.3 → +0.1）

R5 必须改主体全部根治属实：落盘窗口主路径（开私密/clear/排队复检）三剧本入仓且探针逻辑成立、connect/sync redirect 全仓收口、清单补 pair/语音/TTS 三行且语音闸真拒绝、sanitize 带 key + 编码回显过滤、导出/导入 UI 上线且导出不含已存凭据（植入探针：apiKey/llm_cfg.key/sk- 形态/墓碑明文全部剔除）、签名固定 fail-closed + 迁移路径成文。**R5 否决项主路径清零**——正常完成时序下「已丢弃、没有保存」是真话。

**但同族窄口径残差仍在（E1 变体，本席探针实测）**：落盘 set 已在途时**取消发现**（cancelDiscovery/外部 signal），discover 抛 aborted、内存 cache 不 commit，但磁盘 llm_cfg 已含远程模型列表且无后续 save 覆盖——重启后列表复活，与 cancelDiscovery 注释「不落缓存」不符。私密复合变体同型：开私密 + 私密保存落盘失败时，discover 仍报「没有保存」，磁盘实为远程列表 + `privateMode:false`（私密保存失败本身有显式报错，故不升格否决；但文案与磁盘事实不符）。根因与 R5 同一句话的下半场：**先落盘后校验、校验失败无回滚写**——主路径靠「后续 save 排队覆盖」兜底，没有后续 save（取消）或后续 save 失败时兜底落空。

9.5 还差：E1 变体回滚写 + 导出明文警告/剔除面收紧 + 签名存量真闭环（旧包导出能力未确认、keystore 备份无证据、debuggable/versionCode 未动）+ 真机证据批。

## 分数表（可靠性/安全席，R5 → R6）

| 模块 | R5 | R6 | 变化依据（一句话） |
|---|---|---|---|
| M1 storage | 9.2 | **9.2** | 导出剔除主面属实；stripSecrets 字段正则窄（auth/cookie/session 等植入字段存活，靠 db 信封无此字段兜底）+ device_id 随备份外发（E3） |
| M2 embedding | 9.1 | **9.1** | 未动；E6 独立 e2e 路径仍在、未收口 |
| M3 recall | 9.2 | **9.2** | 未动 |
| M4 governance | 9.3 | **9.3** | 未动 |
| M5 extraction | 9.1 | **9.1** | 未动 |
| M6 llm（含 providers） | 9.2 | **9.3** | 落盘窗口主路径根治 + 编码回显过滤 + body 上限/总超时；取消变体磁盘/内存分叉（E1）、去横线/大写回显存活（E5） |
| M7 sync | 9.0 | **9.3** | hostRequest redirect:'error'+omit+no-referrer，init 断言入仓（探针/读码/测试） |
| M8 security | 9.1 | **9.2** | 签名固定+迁移成文+导出 UI；存量未闭环、debuggable=true、versionCode 恒 1、release 未签名（E4） |
| M9 connect | 9.0 | **9.3** | fetchInit 强制 redirect:'error'（extra 不可覆盖），probe/pair/dispatch/tasks 断言入仓 |
| M10 secretary | 9.0 | **9.2** | 语音/TTS 私密闸三态探针全对（on/unknown 拒绝、off 放行、原生零调用）+ EXTRA_PREFER_OFFLINE 无条件设置；confirmOnlineSpeech 旁路靠调用方自觉（E2） |
| **整体** | **9.3** | **9.4，不达标** | 否决主路径清零；E1 变体 + E3/E4 + 真机账未清前不到 9.5 |

## R5 必须改对抗复验（逐项）

### 已根治（探针/实测）

- **P0 E1 落盘窗口（主路径）**：persist 用局部 snapshot、队列内落盘前复检、落盘后复检才 commit 内存；开私密/clear/_invalidateAfterClear/排队四剧本对抗测试入仓（hangNextSecureSet 挂起 set），本席读码核对队列代际语义（enqueuePersist 捕获 gen、旧写跳过、私密 save 排队覆盖）成立。**取消/复合变体漏网，见 E1。**
- **P1 E2 redirect 全仓收口**：全仓 grep fetch 面 = llm 聊天、providers 发现、settings 测试连接、connect fetchInit、sync hostRequest、embedding 本地资产，逐面 `redirect:'error'`（connect 在 spread 后强制赋值，extra 覆盖不了；sync 另加 credentials omit + referrerPolicy）。无 XMLHttpRequest/WebSocket/sendBeacon/EventSource，无原生 HttpURLConnection/OkHttp，ACTION_VIEW 类外跳不存在（startActivity 仅通知监听设置/语音/拍照委托/主 Activity）。契约清单补「重定向/凭据去向」列，pair 单列。connect/sync init 断言测试入仓并绿。
- **P1 E3 原生面清单 + 语音闸**：清单补 recognizeSpeech/TTS/pair 三行；secretary.assertSpeechAllowed 查 M8 privateModeGateState 单源，探针三态：on → 识别/播报双拒绝且原生零调用，unknown → fail-closed 拒绝，off → 放行；原生 EXTRA_PREFER_OFFLINE 无条件设置（不靠 JS 传参）；全仓调用方仅 props.js `recognizeOnce()` 无参调用，无 UI 自动传 confirmOnlineSpeech；speak 无生产调用方。**旁路口径见 E2。**
- **P2 E4 sanitize 带 key + 编码回显**：探针——原样/嵌入/base64/base64 去填充/hex/倒序/嵌入 base64 全部过滤，sanitize 带 keys 时存量同口径自愈；scrub 同步抹编码形态。**变体残差见 E5。**
- **P1 E5 签名固定（机制面）**：build.gradle signingConfigs.debug 固定持久 keystore、缺失抛 GradleException 不静默再生、env 可覆盖、keystore gitignore；本席实测仓根 APK sha256 `94ff85d9…` 与 docs 一致、apksigner 证书 `1089c560…`、keystore 文件权限 600 在位、badging 权限面与 manifest 一致（存储权限 maxSdkVersion=28）。**存量处置见 E4。**
- **导出/导入 UI（R5 收工关键路径）**：导出多路兜底口径诚实——DOCUMENTS 落盘才报「已保存」、CACHE+Share 报「已打开分享+缓存随卸载清」、分享取消/全失败报未导出且文本常驻可复制，无假报「已导出」；导入预览 checksum 校验、replace 双确认、完成回报用引擎 added/skipped/tombstoned/rejected 真计数。导出不含凭据主面探针属实（见 E3 边界）。

### 未根治 / 新抓（证据）

- **E1 落盘窗口变体：取消后磁盘残留、私密+保存失败文案不实（P1，同族窄口径）**：探针 A——挂起 secureStore.set，窗口内 `cancelDiscovery()`（返回 1）→ discover 抛 `aborted:已取消拉取模型列表`，内存 modelsCache 无远程列表，**磁盘 llm_cfg 含 `remote-model-r6`**，且取消不 bump 代际、无后续 save 覆盖，重启即复活（keyFp 绑定同 key 才展示，危害限于「取消了还存」与磁盘/内存分叉）。探针 B——窗口内开私密且私密 save 的 set 失败 → discover 报 private「已丢弃、没有保存」，私密 save 显式报落盘失败，但磁盘实为远程列表 + `privateMode:false`、内存 privateMode=true，重启私密关闭且列表在。修法：落盘后校验失败（aborted/private 任一）时排队回滚写当前 cache（或 remove 后重写），使磁盘最终态与文案一致；取消/复合两剧本对抗测试入仓。注：杀进程落在 discover set 与私密 save 之间同理（私密未落盘、列表已落盘），回滚写亦覆盖大半，剩余窗口须明说。
- **E2 confirmOnlineSpeech 旁路口径（P2）**：opts.confirmOnlineSpeech===true 无条件放行语音闸，当前无生产调用方传它（grep 属实），但闸的强度靠「UI 不许自动传」注释自觉——与 R4「纯函数自带闸不靠调用方」口径不一致。建议：旁路须绑定用户当场确认的 UI 证据（如一次性 token/时间戳），或在契约清单明说此为受信调用方口径并加守卫测试（全仓 grep 断言无自动传参）。
- **E3 导出备份边界（P1/P2）**：① stripSecrets 字段正则只有 `key|token|secret|password|credential`——探针植入 `auth/authorization/cookie/session/passwd/pwd/bearer` 字段**全部存活导出**；当前 db 信封由白名单字段构成（items/meta/audit 均固定形状，导入清洗亦白名单），真实库里不存在这些字段，属纵深缺口而非现行泄漏，但「不含凭据字段」的保证实际由信封形状而非剔除器提供，剔除器应扩正则或改白名单导出。② 记忆原文里的无标签自定义口令串（如 history 文本中 `custom-plain-token-…`）原样导出——记忆明文导出是功能本身，但 UI 文案「不含 API Key」对「用户把 key 记进记忆」的情形过满，且**全程无明文警告**（备份文件拿到即可读全部记忆、DOCUMENTS 为公共目录、文件名可预测），导出前应明说妥善保管。③ `device_id` 随备份外发（导入侧 replace 保留本机 id、merge 不采 incoming，无克隆问题；仅标识符外泄，P2）。
- **E4 签名存量仍未闭环（P1 交付面）**：机制对了，存量三件事无证据：① 手机已装旧包（8a38）是否含导出 UI 未确认——docs 已明说无导出 UI 的旧包不要卸载，但这意味着迁移路径对该情形**仍不可执行**，数据保全悬空；② keystore 仓外加密备份只有 docs 建议（「请留一份」），无已备份登记/恢复演练证据，env 覆盖指向异证时构建无指纹断言（本席 apksigner 核的是当前产物，不是构建门禁）；③ 仍是 debug 包：APK xmltree 实测 `debuggable=true`（adb run-as 可读应用数据）、versionCode 恒 1、release 无 signingConfig。9.5 前至少：确认旧包版本/证书并完成一次真迁移或明说放弃保数据、备份登记 + 构建收尾指纹对账、debug 自用口径写死或 release 签名落地。
- **E5 模型 id 回显变体残差（P2）**：探针——去横线 key（`minimaxsavedkeyaaaa1`）与大写 key 作为模型 id 存活 parse 与 sanitize（服务端持有 key，变形回显可还原）；normalizeCfg 中间两处 sanitize 不带 keys，靠返回对象终 sanitize 带当前 key 兜底——换新 key 保存时旧 key 的嵌入回显不在过滤列表内。纵深项，记账或补形态（大小写不敏感 + 去分隔符比对）。
- **E6 插件权限面（P2，新面）**：@capacitor/filesystem+share 补装后，WebView JS 面暴露插件全方法集（readFile/writeFile/deleteFile/readdir/stat/rename 等），App 实际只用 writeFile + share——任一 WebView 脚本执行点（当前动态文本全走 textContent、innerHTML 仅静态图标，grep 属实）即可读写公共目录/CACHE；插件 publicStorage 别名成对申请 READ+WRITE_EXTERNAL_STORAGE，manifest 已用 maxSdkVersion=28 收窄（badging 实测），但 Android ≤9 授权即全外部存储读写，App 只写不读。建议记账：插件面按「受信本地代码」口径明说，或原生侧收窄（自定义插件只暴露写备份一个方法）。Share 插件无权限、FileProvider 仅放行 secretary-photos/memory-backup/secretary-attachments 三子目录（读码属实），此面干净。
- **R4/R5 P2 未动项**：原生 id 索引删除不验/围栏无未证实标记/SharedPrefs 标记不清、AAD 同形键调换、settings 测试连接公网 http 只警告不拒绝且私密态可手动带 key 出站（本轮读码复核：redirect 已收，但私密手动测试面照旧）、`test:e2e` 独立路径仍在 package.json 未收口/未废弃明说（本席未复跑）——全部照旧记账。

## 出站面清单全仓核对（本席独立 grep，R6）

| 出站面 | 清单登记 | 代际 | 私密 | 清痕 | 重定向 |
|---|---|---|---|---|---|
| llm chatStream/chatComplete | ✅ | 流中 clear 残差明说 | ✅ fail-closed | ✅ | ✅ error |
| llm discoverModels | ✅ | ✅ 主路径 / ⚠️ 取消变体 E1 | ✅ 复检 / ⚠️ 复合变体 E1 | ✅ 不复活 | ✅ error |
| providers 纯函数 | ✅ | 调用方 signal+body 全程 timer | 自带 insecure+boundOrigin | 不落盘 | ✅ error |
| settings 测试连接 | ✅ | inflight abort | ⚠️ 手动可出站（P2 照旧） | 不落盘 | ✅ error |
| sync flush/fetchHost* | ✅ | ✅ | ✅ 同闸 | ✅ | ✅ error+omit |
| connect probe/tasks/dispatch | ✅ | ✅ | ✅ | ✅ | ✅ fetchInit 强制 |
| connect pair | ✅ 单列 | 一次性+过期闸 | ✅ | 失败不落盘 | ✅ 同 fetchInit |
| extraction LLM 抽取 | ✅ | 经 llm | ✅ 暂停 | 不另存 | 经 llm ✅ |
| embedding 模型 fetch | ✅ | 本地资产 | 不出设备 | 不适用 | 本地 |
| 原生语音识别/TTS | ✅ 已登记 | 系统委托 | ✅ 闸三态探针 / ⚠️ confirm 旁路 E2 | 文本只入捕获 | EXTRA_PREFER_OFFLINE（偏好非保证） |
| 备份导出 Filesystem/Share（新） | ⚠️ 清单未登记 | — | 私密态可导出（用户当场操作，口径未明说） | 导出文件在 App 外、清痕不清导出文件（未明说） | 本地/系统分享，明文 E3 |

JS 层无清单外 fetch；原生无直连网络。**新面提醒**：备份导出是数据出设备面（明文记忆 → 公共目录/分享目标），应按清单机制登记一行（私密口径、清痕口径、明文警告），否则清单完整性重蹈 R5 E3。

## 必须改清单（按优先级）

### P1（可靠性 / 信任边界）

1. **E1 落盘后校验失败回滚写**：aborted/private 后排队重写当前 cache 使磁盘与文案一致，取消变体 + 私密保存失败复合变体对抗测试入仓。
2. **E4 签名存量闭环**：确认手机旧包证书/导出能力并完成真迁移（或明说放弃保数据）；keystore 加密备份登记 + 构建指纹对账断言；debuggable/versionCode/release 口径写死。
3. **E3 导出明文警告 + 清单登记**：导出前明说备份为明文记忆、拿到文件可读、妥善保管；「不含 API Key」文案加边界（记进记忆的 key 原文除外）；导出面登记出站清单（私密/清痕口径明说）。

### P2（纵深）

4. E3 stripSecrets 扩正则或白名单导出、device_id 剔除；E2 confirmOnlineSpeech 旁路绑当场确认证据或守卫测试；E5 回显形态补大小写/去分隔符；E6 插件面口径记账或原生收窄；R4 P2 三项 + E6 门禁单路径照旧。

## 真机未验项（计入风险，不冒充）

本席未碰设备。当前基线 `3d1683a` 包无真机证据（README 自认当前基线 UI 全链路复验未走完、旧版证据不代表当前基线），且签名存量（E4）是装机前置。逐项账：

- **装机/迁移本身**：旧包（8a38）版本与导出 UI 有无未确认；导出→卸载→装新包→导入全程未真机走过；原生 Filesystem DOCUMENTS 写（Android 11+ 分区存储预计被拒）与 CACHE+Share 兜底分享落盘未真机确认——这是 E4 闭环的实操面，mock 测试不算。
- Keystore 加密真落盘与密钥失效恢复、AAD 旧密文真机迁移+回退关闭、clearAll 删密钥后重启新建；debuggable 包 run-as 数据面（E4）。
- clearTraces scope=all 真机全清（附件/保险箱/闹钟盲取消/围栏/通知 cancelAll/小组件刷新/id 索引删除）；导出文件在 App 外不被清痕触及的用户认知（E3 清单口径）。
- 幽灵闹钟抑制不误伤；精确闹钟/开机恢复/通知监听/地理围栏/小组件/分享菜单全链路；SecretaryActionActivity 限频；语音快捷动作拉起后私密闸真机行为。
- 私密模式真机出站五面（discover/聊天/测试连接/语音识别/TTS）与 LAN http cleartext 拦截；语音识别 preferOffline 真机是否联网。
- providers 逐家真 key 发现（仅 MiniMax 国内/DeepSeek 背书）、真 BYOK 聊天、discover 落盘窗口真机时序（原生 IPC 窗口大小、E1 变体真机复现）。
- 真 super-agent 主机配对/派单/同步（同步端点主机未实现，属提案）；过期 token 重连；connect/sync redirect 真机行为。
- WASM embedding 真机延迟/耗电；杀进程防抖窗口丢写；存储权限弹窗（Android ≤9 旧机型）与拒绝降级。

## 肯定项（不放水也要记账）

R5 必须改没有一项糊弄：落盘窗口四剧本、redirect 全仓、清单补行+语音闸、编码回显、导出 UI 诚实口径、签名 fail-closed 全部探针/读码属实，定向 191 测试绿。差距形态继续变窄：R5 是主路径假报，R6 是同一修复的取消/失败复合边角 + 新导出面的明文口径 + 存量处置未落地——机制层已基本闭合，剩下的是边角回滚、交付存量与真机证据。导出 UI 的多路兜底不假报、导入真计数回报，是这一波最扎实的新面。

## 冲 9.5 条件

1. E1 回滚写落地（取消/复合剧本入仓，磁盘最终态与文案一致）；
2. E3 导出明文警告 + 清单登记 + 文案边界，stripSecrets 纵深收紧；
3. E4 签名存量真闭环：旧包处置确认 + 一次真迁移完成（或明说放弃），keystore 备份登记 + 指纹对账，debug/release 口径写死；
4. 真机证据批：迁移全程、clearTraces scope=all 全清、AAD 迁移、MiniMax 国内真 key 发现+聊天、私密五面出站、幽灵闹钟不误伤、原生导出分享落盘；
5. 门禁一条可信路径（E6 收口或废弃明说）+ R4 P2 至少清一项证明存量在动。
