# super-agent-mobile 后端评审 R5 · 可靠性与安全席（换人对抗复评）

- 对象：`e456481`（工作区另有并行线未提交的签名固定改动，单列评估，不计入基线分）；后端 10 模块 + M11 providers + 原生层 + 装配层
- 对照：R1 8.2 → R2 8.7 → R3 8.9 → R4 9.2（否决项：discover 在途清痕复活 `llm_cfg`）
- 合同：双席 ≥9.5；假成功 / 明文凭据 / dream 直达 active / 清痕假报任一命中直接不达标
- 方法：R4 必须改逐项自写探针变体复跑（/tmp，未入仓）：discover 在途 clear / 开私密 / `_invalidateAfterClear`、**落盘窗口开私密**、模型 id 回显变体（原样/嵌入/secret 形态/base64/倒序/前缀截断）+ sanitize 存量路径、纯函数公网 http 闸、discover/聊天 redirect init、connect/sync 出站 init 实测捕获；全仓出站调用 grep 核对契约出站面清单（JS fetch 面 + 原生 Intent 面）；签名读码（基线 build.gradle + 并行工作区改动 + keytool 核固定 keystore 指纹 + APK badging）；自跑 `npm test` 全绿（503 测试口径 + smoke + e2e-gate 14 步 PASS），`test:e2e` 独立跑连败两次（见 E6，截图副作用已还原）。未碰真机、未改代码（仅写本报告）。

## 结论：不达标（整体 9.3 / 10，R4 9.2 → +0.1）

R4 必须改主体全部根治属实：discover 代际+私密复检主路径三变体全堵（探针 A/B/C）、模型 id 原样/嵌入/secret 形态过滤、discover+聊天+settings 测试连接 `redirect:'error'`、纯 discoverModels 自带 insecure 闸（探针零 fetch）、出站面清单入契约、自动发现 UI 明说。key 绑定来源（R4 架构席 P0）与本席面一致。

**但一票否决仍命中窄口径 1 类：私密丢弃假报（落盘窗口变体，E1）。** discover 请求完成、缓存已 mutate 进内存 `cache`、落盘在途（原生 secureStore IPC 窗口）时用户开私密：discover 抛 `kind=private`「远程模型列表已丢弃、没有保存」，但私密保存的 snapshot 继承了已 mutate 的 `modelsCache` 并随后落盘——探针实测 store 里远程模型列表在，文案与事实不符。清痕路径同窗口安全（remove 排队在后，最终为空，探针 A/C 属实），所以这不是 R4 清痕复活复发；但「没有保存」是假报，按本席口径假报即否决，不因数据只是模型列表（无 key、无对话）降格。根因一句话：缓存先 mutate 后校验、校验失败不回滚，后续任何 save 都继承毒化内存态。

另两条 P1 是清单机制的第一次实测漏项：契约出站面清单登记了 connect/sync，但两者的 fetch 至今无 `redirect:'error'`（探针实测 `redirect=undefined`）——R4 E3 只收了 llm/providers/settings 三面，清单表格里 connect/sync 行没写重定向口径，于是同型口留在了清单内部。清单有了，清单的完整性还没被清单自己保证。

9.5 还差：E1 否决清零 + connect/sync 重定向收口 + 签名漂移的存量处置（已实发、未闭环）+ 真机证据批。

## 分数表（可靠性/安全席，R4 → R5）

| 模块 | R4 | R5 | 变化依据（一句话） |
|---|---|---|---|
| M1 storage | 9.2 | **9.2** | 本波未动；写闸全键口径维持 |
| M2 embedding | 9.1 | **9.1** | 未动；`test:e2e` 独立跑 wasm 动态导入失败连败，加载可靠性证据反而变差（E6） |
| M3 recall | 9.2 | **9.2** | 未动 |
| M4 governance | 9.3 | **9.3** | 未动 |
| M5 extraction | 9.1 | **9.1** | 未动；出站清单已登记经 llm 同口径 |
| M6 llm（含 providers） | 9.0 | **9.2** | 代际/私密复检主路径+id 过滤+redirect+纯函数闸全落地（探针）；落盘窗口私密假报残差（E1）、sanitize 无 key 嵌入回显存活（E4） |
| M7 sync | 9.2 | **9.0** | 本波未改，但出站清单核对实测 hostRequest 无 redirect 收口：307/308 可把同步 body（记忆明文）转发第三方（E2） |
| M8 security | 9.2 | **9.1** | AAD 同形键 P2 未动；签名漂移已实发且存量处置未闭环、debug 包 debuggable（E5，交付面计入本席） |
| M9 connect | 9.2 | **9.0** | 同 M7：rawRequest/dispatch 无 redirect 收口，dispatch body（派单内容）+ X-CSRF-Token 自定义头可跨源转发（E2） |
| M10 secretary | 9.1 | **9.0** | 原生索引/围栏标记 P2 未动；语音识别/TTS 系统服务出站面未登记清单、私密无闸（E3） |
| **整体** | **9.2** | **9.3，不达标** | 否决窄口径（E1 假报）未清前不谈平均分；清 E1+E2 后可望 9.4，9.5 须签名闭环+真机证据 |

注：M7/M9/M10 降分不是本波改坏，是 R5 出站面全仓核对把存量口量出来了——R4 只审了新面，清单机制建立后按清单口径全仓对账，旧面欠账显形。

## R4 必须改对抗复验（逐项）

### 已根治（探针实测）

- **P0 discover 代际+私密复检（主路径）**：探针 A 在途 `llm.clear()` → `kind=aborted`、store 保持空；B 在途 `setPrivateMode(true)` → `kind=private`、落盘 `modelsCache:{}` 无远程列表；C 在途 `_invalidateAfterClear()`（scope=all 路径）→ aborted、store 空。过期缓存兜底在代际失效后不返回（读码：catch 分支 assertStillValid 先于 stale finish，aborted/private 不走兜底）。settings 切供应商/销毁/开私密 abort 在途发现（读码）。**落盘窗口变体漏网，见 E1。**
- **P1 模型 id 过滤（parse 路径）**：探针 E——原样 key、嵌入 key（`x<key>`）、`sk-ant-…` 形态、Bearer 形态、前缀截断（key 前 16 字符拼接）全部过滤，只剩正常 id。**变体残差见 E4。**
- **P1 redirect 收口（llm 面）**：providers 纯函数与 llm 聊天出站 init 实测/读码 `redirect:'error'` + `credentials:'omit'`，settings 测试连接同口径，对抗测试入仓。**connect/sync 未收，见 E2。**
- **P1 纯函数自带闸**：探针 F 直调纯 discoverModels 公网 http → `kind=insecure`、fetch 调用 0 次；userinfo/query 剥离在 modelsUrl。settings fake-store 兜底路径现靠纯函数闸兜底，insecure 面已闭（私密仍靠调用方查 `store.privateMode`，fake 路径无 gateUnknown 概念，生产走 llm 层，记账可接受）。
- **P0 机制留痕**：契约 §M11 出站面清单 8 行登记三闸、「未登记按漏闸处理」明文。机制存在性属实，完整性见 E2/E3。
- **P2 自动发现明说**：settings hint 明说粘 key 约 1 秒自动向该家地址拉列表、只带 key 不带对话（读码）。

### 未根治 / 新抓（证据）

- **E1 落盘窗口私密丢弃假报（否决项，P0 同族窄口径）**：`llm.discoverModels` 完成段先 `cache = {...cache, modelsCache: nextCache}` mutate 内存，再 `await enqueuePersist(...)`，最后 `assertStillValid()`。探针 D：secureStore.set 挂起模拟原生 IPC 窗口 → 期间 `setPrivateMode(true)` → discover 抛 private「已丢弃、没有保存」，但私密 save 的 snapshot 继承已 mutate 的 modelsCache，落盘后 store 实测含远程模型列表。同窗口换配置 save 同型（aborted 文案「没有保存」同样不实）。clear 同窗口安全（remove 在串行队列后位覆盖）。修法方向：校验通过前不 mutate 共享 cache（persist 用局部 snapshot、校验后再 commit 内存），或 assert 失败回滚 modelsCache 并排队重写——二选一带落盘窗口对抗测试（挂起 set 的探针剧本入仓）。
- **E2 connect/sync 重定向未收口（P1）**：探针实测 connect probe 与 sync fetchHostTasks 的 fetch init `redirect=undefined`（默认 follow）。后果分面：sync flush / connect dispatch 是带 body 的 POST，307/308 重定向原样转发 body 到第三方——sync body 是记忆明文、dispatch body 是派单内容；`Authorization: Bearer` 跨源会被浏览器剥，但 feishu-session 的 `X-CSRF-Token` 自定义头与 `Idempotency-Key` 不剥；GET 面（probe/pair/tasks/recall）body 无、但 pair 是 POST 一次性配对码。主机是用户自选的、重定向目标不是——与 R4 E3 同理。契约清单 connect/sync 两行只登记代际/私密/清痕、没登记重定向口径，是清单字段不全：清单应加「重定向/凭据去向」列并全行对账，fetchInit/hostRequest 统一 `redirect:'error'`（主机真需重定向的部署形态若存在，须同源校验而非 follow）。
- **E3 出站清单完整性漏项（P1/P2）**：全仓核对（grep fetch/XMLHttpRequest/WebSocket/sendBeacon + 原生 Intent）——JS 面 8 行清单覆盖属实，无未登记 fetch；但原生面两项未登记：① `recognizeSpeech` 走系统 RecognizerIntent，未设 `EXTRA_PREFER_OFFLINE`、JS 层 recognizeOnce 无私密闸——私密模式下语音捕获的音频可能经系统语音服务联网（返回 note 有明说「可能联网」，但私密承诺面没对账）；② TTS speak 同理系统引擎可能联网取声。另 connect `pair`（POST 一次性码）未在清单单列（并入 probe/dispatch 行含糊带过）。清单应补原生系统服务行 + pair 行，私密口径明说（拒绝/明说二选一，不许沉默）。
- **E4 模型 id 过滤变体残差（P2）**：探针 E——base64(key) 与倒序 key 作为模型 id 存活 parse 与 sanitize（服务端已持有 key，编码回显进缓存/上屏，截图观众可解码）；`sanitizeModelsCache` 调用 `isUsableModelId(m)` 不传 key，存量缓存里嵌入形态 `x<key>` 存活（parse 路径会滤、sanitize 自愈口径不成立）。修法：sanitize 接受当前 key 列表过滤，或 isSecretLike 补嵌入形态；base64/倒序属纵深，至少记账明说不防编码回显。
- **E5 签名证书漂移：已实发、固定化方向对、存量未闭环（P1 交付面）**：基线 `e456481` 的 `android/app/build.gradle` 无 signingConfig，AGP 默认 `~/.android/debug.keystore` 随机器/HOME 漂移——已实发：手机已装包证书 `8a38516a…`（device-verify-r2 记录 install -r 成功时指纹），当前基线 APK 证书 `1089c560…`（docs 实测 + 本席 keytool 核固定 keystore 指纹一致），当前包**无法** `install -r` 升级手机已装包，卸载即清数据（`allowBackup=false`、记忆只在本地）。并行工作区改动评估：signingConfigs.debug 固定到 `~/workspace/toolchain/debug.keystore`（env 可覆盖）、文件缺失抛 GradleException fail-closed 不静默再生、keystore 本体 gitignore——方向正确，防未来漂移。但三点未闭：① 固定的是**新证 1089** 不是手机旧证 8a38，固定化锁死的是漂移后的状态，下一次装机仍须卸载清数据一次——装机前必须先找回 8a38 原 keystore（v1 构建机器）或走导出备份→卸载→导入的迁移并实测导入完整性（导出不含凭据、key 须重填，须明说），不许直接 install 试错；② keystore 单副本在 toolchain、无备份登记，丢失 = 再次漂移+全用户清数据，应登记加密备份位置与恢复演练，env 覆盖指向异证时构建无指纹打印/校验，建议构建收尾 apksigner 指纹对账断言；③ 仍是 debug 包：`debuggable=true`（merged manifest 实测，adb run-as 可读应用数据）、release 无 signingConfig（打出来是未签名包）、versionCode 恒 1。debug keystore 口令为公开默认值，keystore 文件本身即凭据（持有者可签同包名升级包保数据安装），按凭据保管。
- **E6 门禁 flake 部分收口（P2）**：`npm test` 本席全绿（smoke 前 build，R4 假红已修；e2e-gate 14 步 PASS）。但 `test:e2e` 独立跑连败两次、两次死因不同（embed wasm 动态导入 fetch 失败 / settings.js 动态导入 fetch 失败，均以控制台 error 非零收尾）——独立 E2E 与 e2e-gate 两条路径口径不一致，独立路径当前不可信。假红不假绿，但 9.5 前须收口或明说废弃独立路径只认 e2e-gate。
- **R4 P2 未动三项**（diff 核对：本波未碰 android 原生与 security.js）：E4 原生 id 索引删除不验/围栏无未证实标记/SharedPrefs 标记不清、E5 AAD 同形键调换可洗白、settings 测试连接公网 http 只警告不拒绝且私密态可手动带 key 出站（与 discover 同闸口径不一致；真机 cleartext 拦截兜底公网 http 面，私密手动测试面无兜底）——全部照旧记账，不重复展开。

## 出站面清单全仓核对（本席独立 grep）

| 出站面 | 清单登记 | 代际 | 私密 | 清痕 | 重定向 |
|---|---|---|---|---|---|
| llm chatStream/chatComplete | ✅ | 流中 clear 残差明说 | ✅ fail-closed | ✅ | ✅ error |
| llm discoverModels | ✅ | ✅ 主路径 / ⚠️ 落盘窗口 E1 | ✅ 复检 / ⚠️ E1 | ✅ 不复活 | ✅ error |
| providers 纯函数 | ✅ | 调用方 signal | 调用方 | 不落盘 | ✅ error |
| settings 测试连接 | ✅ | inflight abort | ⚠️ 手动可出站 | 不落盘 | ✅ error |
| sync flush/fetchHost* | ✅ | ✅ flush 丢弃 | ✅ 同闸 | ✅ | ❌ E2 |
| connect probe/dispatch | ✅ | ✅ | ✅ | ✅ | ❌ E2 |
| connect pair | ⚠️ 未单列 | — | — | token 不落盘（失败） | ❌ E2 |
| extraction LLM 抽取 | ✅ | 经 llm | ✅ 暂停 | 不另存 | 经 llm ✅ |
| embedding 模型 fetch | ✅ | 本地资产 | 不出设备 | 不适用 | 本地 |
| 原生语音识别/TTS | ❌ 未登记 | — | ❌ 无闸 E3 | — | 系统服务 |

JS 层无清单外 fetch（img src 均为本地资产）；原生无 HttpURLConnection/OkHttp 直连，网络面全在 JS + 系统服务委托。

## 必须改清单（按优先级）

### P0（一票否决）

1. **E1 落盘窗口假报**：discover 校验通过前不 mutate 共享 cache（或失败回滚+重写），落盘窗口开私密/换配置对抗测试入仓（挂起 secureStore.set 剧本）；文案与落盘事实一致才许说「没有保存」。

### P1（可靠性 / 信任边界）

2. **E2 connect/sync redirect 收口**：fetchInit/hostRequest 统一 `redirect:'error'`（或同源校验），清单加「重定向/凭据去向」列全行对账，init 断言测试入仓（同 llm 面口径）。
3. **E5 签名存量处置**：装机前找回 8a38 keystore 或导出→卸载→导入迁移实测，二选一闭环再装当前包；固定 keystore 加密备份登记 + 构建指纹对账断言；release 签名/versionCode 策略明说（哪怕结论是继续 debug 自用，也要写死口径）。
4. **E3 清单补原生面**：语音识别/TTS/pair 登记清单，私密口径明说（识别设 EXTRA_PREFER_OFFLINE 或私密拒绝/明说）。

### P2（纵深）

5. E4 sanitize 带 key 过滤 + 编码回显记账；R4 P2 三项（原生索引/围栏标记、AAD 同形键、settings 测试连接同闸）照旧。
6. E6 `test:e2e` 独立路径收口或废弃明说，门禁只认一条可信路径。

## 真机未验项（计入风险，不冒充）

本席未碰设备。已有真机证据仅 device-verify-r2 部分记录（R2 包 install -r 成功、secure store DB 新建、锁屏卡住 UI 项未走完）与 R3 包未装机记录——**当前基线 `e456481` 包从未上过真机**，且因 E5 证书漂移无法保数据升级。逐项账：

- **装机升级路径本身**：1089 包对 8a38 已装包的处置（找回旧证/迁移）未闭环，这是下一切真机验证的前置。
- Keystore 加密真落盘与密钥失效恢复、AAD 旧密文真机一次性迁移+截止后回退关闭、clearAll 删密钥后重启新建。
- clearTraces scope=all 真机全清（附件/保险箱/闹钟盲取消/围栏/通知 cancelAll/小组件刷新/id 索引删除——R4 E4 读码预判未验）。
- 幽灵闹钟抑制不误伤正常提醒/贪睡；精确闹钟/开机恢复/通知监听/地理围栏/小组件/分享菜单全链路；SecretaryActionActivity 限频。
- 私密模式真机出站（discover/聊天/测试连接/语音识别四面）与 LAN http cleartext 拦截实测。
- providers 逐家真 key 发现（仅 MiniMax 国内/DeepSeek 有背书，其余 9 家未实测）、真 BYOK 聊天、discover 落盘窗口真机时序（E1 在原生 IPC 下窗口大小）。
- 真 super-agent 主机配对/派单/同步（同步端点主机未实现，属提案）；过期 token 真机重连；connect/sync 重定向真机行为（E2 修复后）。
- WASM embedding 真机延迟/耗电/哈希校验后加载时长；杀进程防抖窗口丢写；语音识别联网与否（E3）。

## 肯定项（不放水也要记账）

R4 必须改没有一项是糊弄的：代际三变体、id 过滤、redirect、纯函数闸、清单机制、自动明说全部探针属实且对抗测试入仓，503 测试全绿、e2e-gate 14 步过。差距形态在变好：R3 是多面漏闸，R4 是新面漏代际，R5 是同一修复的落盘窗口边角 + 清单内部字段不全——每一轮漏的都比上一轮窄。签名固定化的 fail-closed 设计（缺失显式失败、不静默再生）是对的，缺的是存量处置不是机制。离 9.5 的距离现在主要由三件可清账的事（E1/E2/E5）加真机证据决定，不再是架构性问题。

## 冲 9.5 条件

1. E1 否决清零（落盘窗口对抗测试入仓）；
2. E2 重定向全仓收口 + 清单字段补全对账（E3 原生面登记）；
3. E5 签名存量处置闭环：当前包能保数据上真机（或迁移实测通过），keystore 备份+指纹对账落地；
4. 真机证据批：clearTraces scope=all 全清、AAD 迁移、MiniMax 国内真 key 发现+聊天、私密四面出站、幽灵闹钟不误伤；
5. 门禁一条可信路径连续多轮绿（E6 收口）。
