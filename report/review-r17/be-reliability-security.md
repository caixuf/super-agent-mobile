# super-agent-mobile 后端评审 R17 · 可靠性与安全席（换人复评，无自评）

- 对象：`d7ebfb5`（R16 修复波集成收口，833 测试口径，当前包 `2fb90501…` 25,897,133 B / versionCode 23）；后端 10 模块 + M11 providers + 原生桥 + 装配层
- 对照：R16 本席 9.49（差 0.01；封顶原因=评审时当前包运行证据为零，冲 9.5 三条件：①当前包或后继包模拟器原包全链**含 sync/connect 桥面实证** ②脚本空格路径假绿修+回归 ③代码面无新卡线项）
- 合同：每席 ≥9.5 达标；明文凭据/假成功/静默吞错/清痕不彻底一票否决；已知残差明说不失真重复扣；用户拍板安全必须**真**到 9.5——判分口径沿用 R15/R16 本席立的口径，不为凑线弯曲，也不因换人重立口径
- 方法：增量 diff 全读（`42eae2d..d7ebfb5` 安全相关面：scripts 四件、native-http/connect/connect-http/llm/providers/sync、connect-sections/settings 三件）+ 定向测试自跑（r16-p3 7 + sync-connect-bridge + native-http，共 47/47 绿；未跑全量 `npm test`，其 smoke/e2e 段写 dist/截图，只读约束不跑，833 口径未独立复核）+ 实包核验（`verify-apk --require` 自跑 PASS、当前包 sha256 `2fb90501…` 与 README 登记逐字一致、APK 内 `connect-sections` 资产含「出站通道」呈现代码，包面与源码一致）+ r16 模拟器证据报告逐项对账（`report/emu-verify-r16-20261221.md` + 15 截图登记）。评审时 `report/emu-verify-r17*` 尚未到账（当前包复测并行在跑），本报告按评审时证据判分、不预支。未碰真机/模拟器、未改源码、未打印任何密钥（仅写本报告）。

## 判分口径（先明说，再判分）

沿用 R16 口径原样：9.5 三条件 ①代码面无 P1/P2 卡线项；②**当前包至少有模拟器原包运行证据（底线），且 R16 明确把 sync/connect 桥面实证写进底线**（迁桥是 R16 增量核心，新出站路径未经 Android 运行时执行不算销账），真机装机为完整账；③E4 流程面闭环，用户侧保管类残差（离机托管、手机旧包处置）明说+红线落字后按分扣、不单独一票卡线，但与②叠加时不放行。

扣分账（量化明说）：

| 账 | 状态 | 扣分 |
|---|---|---|
| 脚本空格路径假绿（R16 P3，−0.01） | **销账**：三脚本+同病 audit 四件全改 `pathToFileURL`，空格/# 路径真跑回归用例在仓 | 0（原 −0.01 消除） |
| transport UI 呈现（R16 P3 观察） | **销账**：连接中心健康卡呈现通道、飞书/web-fetch 明说 CORS；五处调用方一口径 | 0 |
| E4 余项：离机托管未做 | 状态未变（docs 明说待办） | −0.01 |
| E4 余项：手机旧包处置未执行 | 状态未变（红线落字、迁移未执行） | −0.01 |
| 当前包+sync/connect 桥面证据 | r16 包 `bfc79ca9…` 模拟器全链已落地（llm 桥面主链），但报告明写「sync/connect 迁桥本轮不在复测单内，未做连接主机实测」；当前包 `2fb90501…` 评审时运行证据为零（r17 复测并行未到账） | −0.03，且触发条件②底线未满足、整体封顶 9.49 |
| 本轮新抓 | 无 P1/P2/P3 新卡线项（两项 P3 观察见下，不扣分） | 0 |

## 结论：不达标（整体 9.49 / 10，R16 9.49 → 持平封顶，差 0.01；代码面与流程面已清到守线水准，卡的只剩证据底线最后一截）

先说清的，全是真的：**R16 必须改 P3 两项全清**——脚本空格路径假绿四件（keystore-backup/restore、verify-apk，外加同病的 audit-tap-targets）全改 `pathToFileURL(process.argv[1]).href` 比较并加 `argv[1]` 空守卫，回归用例把三脚本真拷到含空格+`#` 的临时路径运行、断言 main 真执行且 FAIL 明说非静默 exit 0，另有静态钉子锁四脚本守卫形态（`tests/r16-p3.test.mjs`，本席自跑 7/7）；仓内已无旧 `file://${argv[1]}` 拼接残留（grep 全 scripts 核过，embedding-node-check/tap-render-check 用 `fileURLToPath` 本就无此病）。**transport 呈现销账**——连接中心健康卡呈现「出站通道：原生桥（不受 CORS 约束）/网页请求（受 CORS 约束）」，web-fetch 时明说桥不可用或飞书 session cookie 模式、连不上先核对主机 CORS 或改 token 配对走原生桥（`connect-sections.js:448`，`esc()` 转义齐、data-transport 属性亦转义）；判定收单源（connect `outbound(init)` 同产 fetchImpl 与 transport、health 用 `buildFetchInit(cfg)` 同源等价 init 喂同一函数，双判定源消除）；未配置报 `none` 不拿「若出站将走的通道」冒充；旧三调用方同口径（llm `transport` getter+`err.transport`、providers 发现结果/错误带 transport 且缓存命中 `null` 明说未出站、settings 测试连接与发现 meta 带 `transportLabel` 人话标签，标签单源 `native-http.js:330` 未知值原样回显不编造）；`resolveOutboundFetch` 桥与 fetch 皆无时报 `none`+rejected promise 明说，R16 探针小记的「报 web-fetch 且同步抛」口径假绿已收紧。settings 面 fetchImpl 与 transport 同源冻结于挂载时、标签与实际通道一致（桥晚注入时两者同为 web-fetch，诚实不假报）；provider 发现逐次重解析、用结果自带 transport 呈现，亦一致。**r16 包模拟器证据是真的**——原字节 sha 对账后装机、真 key 发现 11 模型/保存/测试/真聊/召回/杀进程重启记忆在、logcat CORS 0/FATAL 0、key 掩码不回显，llm 桥面主链（POST+SSE 聊天）在 Android 运行时真通了。

为什么仍不给 9.5：R16 冲线条件①写的是「当前包（或后继包）模拟器原包全链复测落地，**含 sync/connect 桥面实证**（对本地/mock 主机走 probe/tasks/dispatch 与 sync flush/tasks/recall）」。到账的 r16 证据恰恰明写 sync/connect 不在复测单内——即 R16 增量核心的新出站路径（记忆明文 POST 经桥、bearer 派单 SSE 经桥、桥 cancel 传导、3xx 不跟随在真实运行时）至今零 Android 运行时证据，证明面仍是 JS 假插件 mock（本席自跑 47/47 绿，mock 质量不质疑，但 mock 证分类逻辑、不证 Java 插件对这两类请求的真实行为）；且当前包 `2fb90501…`（含 transport UI 等本波增量）评审时无任何运行证据，r17 复测并行未到账。此时给 9.5，等于把上一席明写的底线条件在未满足时悄悄划掉——正是「为凑用户拍板弯口径」，「真到 9.5」不许这么到。E4 两余项各 −0.01 照旧计入、不单独卡线。无一票否决命中：无明文凭据新面、无假成功宣称（README/apk-build/双契约对当前包未验、sync/connect 未实测、E4 残差分账明说，与本席核验一致）、无静默吞错新面、清痕口径未动。

## 分数表（可靠性/安全席，R16 → R17）

| 模块 | R16 | R17 | 变化依据（一句话） |
|---|---|---|---|
| M1 storage | 9.45 | **9.45** | 未动 |
| M2 embedding | 9.1 | **9.1** | 未动 |
| M3 recall | 9.2 | **9.2** | 未动 |
| M4 governance | 9.35 | **9.35** | 未动 |
| M5 extraction | 9.1 | **9.1** | 未动 |
| M6 llm（含 providers） | 9.53 | **9.54** | transport 五处一口径+`none` 收紧+缓存命中 null 明说；r16 包模拟器真 key 全链实证 llm 桥面 |
| M7 sync | 9.52 | **9.52** | 代码面未实质动（4 行口径对齐）；sync 桥面运行时证据仍为零，压住不涨 |
| M8 security | 9.48 | **9.50** | 脚本空格假绿 P3 销账（四件+回归用例）；离机托管+旧包处置各 −0.01 仍在，守线不更高 |
| M9 connect | 9.55 | **9.56** | transport 单源判定+UI 呈现+未配置 none；connect 桥面运行时证据仍为零，压住不更高 |
| M10 secretary | 9.3 | **9.3** | 未动 |
| 原生桥（计入 M6/M8） | 9.50 | **9.52** | llm 面运行时实证到账（发现/测试/聊天 SSE 真通、CORS 0）；sync/connect 消费面仍零运行时证据 |
| **整体** | **9.49** | **9.49，不达标** | 模块面真实涨分（P3 两项销账+llm 桥面实证）vs 条件②底线最后一截未满足（sync/connect 桥面实证缺+当前包证据未到账）封顶，差 0.01 |

## 三账逐项对账

### 账一：未迁桥——代码面销账保持，运行时账剩 sync/connect 一截

- 迁桥代码面 R16 已销，本波 transport 单源+UI 呈现把「明说降级」补到用户可见面：飞书模式用户在连接中心能直接看到「网页请求（受 CORS 约束）」及处置建议，不再只是 API 面字段。五处调用方（llm/providers/settings/sync/connect）通道口径统一，无静默回落面残留（`defaultFetch` 投影保留兼容但内部五处已全改带 transport 的解析，注释明说新代码勿用）。
- 运行时面：llm/providers/settings 桥面已由 r16 包模拟器全链实证（同一 Java HttpStreamPlugin 的 POST/SSE/发现真通）。sync（flush/tasks/recall 记忆明文 POST）与 connect（probe/tasks/dispatch/pair bearer+SSE 派单）同插件不同 JS 调用方，mock 对抗套件覆盖灌入/挂死/取消/私密闸/分类，但 Android 运行时零执行——这是本账唯一未销截，也是封顶的实质原因，不是形式主义：这两面带的是记忆明文与派单凭据，出站形态（header/body/SSE 分帧/cancel 传导）与 llm 面不完全同形。

### 账二：E4——P3 假绿销账，余两项状态未变

- 脚本空格路径：四件守卫全改+真跑回归（空格+`#` 路径、FAIL 明说、静态钉子），本席自跑绿、grep 无旧拼接残留。R16 的 −0.01 消除，M8 回到 9.50。
- verify 默认链本席自跑 PASS、当前包 sha 与登记一致；仓外加密备份/恢复演练 R16 本席已实证，本波未动不重复扣。**余项各 −0.01 照旧**：离机托管未做（整机丢失包裹私钥与备份包同失，docs 明说待办不宣称异地容灾）、手机旧包处置未执行（版本/导出 UI 未确认、真迁移未做、红线落字防误卸）。两项均为用户侧动作、非代码缺陷，不单独卡线。

### 账三：真机/当前包证据——r16 包落地，当前包+sync/connect 未销

- r16 包 `bfc79ca9…` 模拟器原包全链到账且质量过硬（原字节 sha 双对账、真 key 全链、重启记忆在、logcat 干净、残差明说不冒充真机、sync/connect 未测明说不藏）。它证明的是上一包 llm 主链，不顶当前包、更不覆盖 sync/connect 桥面——报告自己就是这么分账的，本席认账其诚实、也按其边界判分。
- 当前包 `2fb90501…` 评审时零运行证据，r17 复测并行在跑未到账（`report/emu-verify-r17*` 不存在，本席评审中复查过）。OnePlus 16 真机仍未装当前包、旧包处置/release 覆盖/versionCode 升级路径/真主机联调均未验，完整账 −0.03 照旧。

## 本轮新抓（P3 观察，不扣分、不卡线）

1. settings 面 transport/fetchImpl 挂载时冻结：桥在 settings 挂载后才注入时，测试连接走 web-fetch 且标签如实报 web-fetch（一致、不假绿），但用户重进设置页前通道不自愈升级；与 sync/connect 逐请求解析口径不完全一致。建议 settings 测试/发现点击时逐次重解析（provider 发现已是逐次口径），或明说重进生效。
2. 连接中心健康卡在 transport=`none`（未配置/无通道）时呈现「出站通道：无可用通道」+告警图标——语义诚实，但未配置态与「已配置但通道坏」同形呈现，用户可能误读为故障。建议未配置时该行降为中性文案或不呈现（health 本就另有未配置态）。

存量 P2（原生 id 索引删除不验、AAD 同形键调换、settings 公网 http 只警告、R9-3 桥边角）本波未动、照旧记账，不单独卡 9.5。本波无新 P2。

## 必须改清单（按优先级）

### P1（证据，非代码——封顶解除条件，只剩这一件实质项）

1. **当前包模拟器原包复测到账且含 sync/connect 桥面实证**：`2fb90501…` 原字节 install→真 key 发现/保存/测试/真聊/召回→杀进程重启记忆在（同 r16 单），**并对本地/mock 主机走 connect probe/tasks/dispatch 与 sync flush/tasks/recall**，证桥面真通（logcat 无 FATAL/CORS、transport 呈现 native-bridge、飞书模式如可测则呈现 web-fetch 明说）。r17 复测若已在跑但单内无 sync/connect 项，请补这一截再送复评——只补 llm 主链复测，本席仍封顶 9.49。此项到账，本席即给 **9.50 守线**（E4 两余项与真机完整账扣分后恰守线，不更高）。
2. 真机装机完整账（OnePlus 16）：当前包或后继包装机+旧包处置按红线走+clearTraces scope=all+私密五面+AAD 迁移+release 自用包覆盖保数据实证（9.5 以上条件，非守线条件）。
3. keystore 离机托管：备份包拷至离机位置并自设口令重加密，登记后 E4 余项 −0.01 消除（同上，非守线条件）。

### P3（观察，可随波）

4. settings 出站逐次重解析或明说重进生效；健康卡 `none` 态中性呈现。

## 真机未验项（计入风险，不冒充）

本席未碰设备。逐项：当前包 `2fb90501…` 全部运行时行为（r17 复测未到账）、sync/connect 桥面真运行（POST body/SSE 派单/3xx 不跟随/流中取消释放/长流队列界/LAN cleartext 拦截/destroy 重建）、transport UI 真机呈现、真主机配对/派单/同步联调、飞书 session 真机 cookie 行为、装机迁移与旧包处置、release 包覆盖保数据、versionCode 降级拦截、Keystore 真落盘与密钥失效恢复、clearTraces scope=all 真机全清、私密五面真机出站、WASM embedding 真机延迟/耗电、其余供应商真 key 连通。mock 探针与上一包模拟器证据不算当前包证据。

## 肯定项（不放水也要记账）

这一波修得干净且不藏：脚本假绿不止修点名的三件、把同病第四件 audit 一并收了，回归用例是真拷真跑断言 FAIL 明说、不是静态 grep 充数（静态钉子只是加锁）；transport 从 API 字段补到用户可见面且文案带处置建议，五处调用方一口径、判定收单源、未配置报 none、缓存命中报 null——「明说」做到了每个边角；r16 模拟器证据原字节对账、残差与未测项明说，诚实度继续在线。差的 0.01 不在代码、不在流程、在证据最后一截：当前包跑一遍模拟器全链并把 sync/connect 桥面带上，这条线就真过了——补齐后无需再改代码即可守线 9.50。

## 冲 9.5 条件（更新）

1. 当前包 `2fb90501…`（或后继包）模拟器原包全链复测到账，**含 sync/connect 桥面实证**（底线，解除封顶）——唯一实质条件；
2. 代码面继续无新卡线项。满足即 9.50 守线（E4 离机托管/旧包处置/真机完整账仍各扣分、守线不更高）；真机装机+旧包真迁移+离机托管三件齐，才谈 9.5 以上。
