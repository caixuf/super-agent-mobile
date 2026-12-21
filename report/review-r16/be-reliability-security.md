# super-agent-mobile 后端评审 R16 · 可靠性与安全席（换人复评，无自评）

- 对象：`42eae2d`（R16 攻坚波集成收口，813 测试口径）；后端 10 模块 + M11 providers + 原生桥 + 装配层
- 对照：R15 本席 9.49（代码面无卡线项；三账 E4 签名存量、当前包设备证据、sync/connect 未迁原生桥）
- 合同：每席 ≥9.5 达标；明文凭据/假成功/静默吞错/清痕不彻底一票否决；已知残差明说不失真重复扣；用户拍板安全必须**真**到 9.5——判分口径不为凑线弯曲
- 方法：diff 全读（`ecd361c..42eae2d` 安全相关面）+ 自写仓外探针实证（跑后已删）+ 定向测试自跑（sync-connect-bridge 16 + dom-e4 6 + native-http，共 46/46 绿；未跑全量 `npm test`，其 smoke/e2e 段写 dist/截图，只读约束不跑，813 口径未独立复核）+ 实包核验（`verify-apk --require` 自跑 PASS、当前包 sha256 `bfc79ca9…` 与 README/apk-build 对账一致、aapt2 badging versionCode 22/1.0.22、debug 包 xmltree `debuggable=true`、release 包无 debuggable 属性、APK 内 assets 确含迁桥代码 `native-bridge`/`resolveOutboundFetch`）+ 备份实物核验（仓外备份目录 700、包/包裹件 600、包裹私钥 600、manifest 登记与文档一致）+ **恢复演练自跑 PASS**（`keystore-restore.mjs` 演练模式：解包裹→解密→证书指纹与固定值一致、keystore sha 与登记一致、临时件覆写清理；未打印任何密钥/口令）。未碰真机/模拟器、未改源码（仅写本报告）。

## 判分口径（先明说，再判分）

本席 9.5 三条件（R15 立、本轮不改口径凑线）：①代码面无 P1/P2 卡线项；②**当前包至少有模拟器原包运行证据（底线），真机装机为完整账**——旧包证据不顶当前包；③E4 流程面闭环，用户侧保管类残差（离机托管、手机旧包处置）明说+红线落字后按分扣、不单独一票卡线，但与②叠加时不放行。

扣分账（从「代码+流程面已达水准」往下扣，量化明说）：

| 账 | 状态 | 扣分 |
|---|---|---|
| 未迁桥账 | **销账**（代码面）：bearer 主路径全迁、飞书例外有界明说 | 0（飞书 session 次选保留 fetch 是 cookie jar 必然，`transport` 明说，不扣；但其真机行为并入真机账） |
| E4 余项：离机托管未做 | 整机/home 丢失时包裹私钥与备份包同失，无异地兜底 | −0.01 |
| E4 余项：手机旧包处置未执行 | 旧证书包仍在机、版本/导出 UI 未确认、真迁移未做；红线已落字防误卸 | −0.01 |
| 真机/当前包证据 | 当前包 `bfc79ca9…` 模拟器+真机运行证据**为零**；sync/connect 桥面新路径（记忆明文 POST、bearer 派单经 Java 插件）从未在 Android 运行时执行过，只有 JS 假插件 mock；release 自用包、versionCode 升级路径均未装机验 | −0.03，且触发条件②底线未满足、整体封顶 9.49 |
| 本轮新抓 P3 | E4/verify 脚本路径含空格静默 exit 0（见下） | −0.01（计入模块分，不单独卡线） |

## 结论：不达标（整体 9.49 / 10，R15 9.49 → 持平封顶，差 0.01；模块面真实涨分被证据底线封顶）

先说涨的，全是真的：**未迁桥账销了**——sync（flush/tasks/recall）与 connect（probe/tasks/dispatch/pair）bearer 主路径默认走原生 HttpStream 桥，与 settings 测试连接同通道，「测试通≠实际通」CORS 裂缝在代码面消除；组装层 `src/api.js` 未注入 fetchImpl 覆盖，默认桥面真接线（非测试特供）；注入优先/Web 回落/飞书 cookie 例外三态 `health.transport`/`syncState.transport` 明说，探针实证通道选择 fail-safe（插件缺 cancel、非原生平台、Capacitor getter 抛错均诚实回落 web-fetch 不崩）。桥队列超限映射 oversize、3xx 原样分类不跟随、异常类名细分、灌入/挂死/取消/私密闸对抗套件 16 例自跑全绿。**E4 能清项真清了**——verify 进 `npm test` 默认链末环 `--require`（非 opt-in，缺包/无工具链链红明说）；keystore 仓外加密备份实物在、权限对、恢复演练本席自跑 PASS（不是读文档信文档）；versionCode 提交数派生实包 22、git 不可用显式失败不回退 1；release 自用包实打存在、debuggable 关、同证书可覆盖保数据、分发边界明说不冒充；旧包处置红线落字（禁止先卸后想、无导出确认不许卸载）。

为什么仍不给 9.5：条件②底线未满足。当前包无任何运行证据，而本轮增量的核心恰是**新出站路径**——sync 记忆明文 POST 与 connect bearer 派单第一次经 Java HttpStreamPlugin，header/body 形态、SSE 派单流、桥 cancel 传导在真实 Android 运行时全是未知数，JS 假插件 mock 证明的是 JS 侧分类逻辑、不是桥面真通。R15 时基线包模拟器全链落地、当前包复测并行，本席尚且因「旧包证据不顶当前包」持平 9.49；本轮当前包证据仍为零、且增量风险面比 R15 的斜体边界大得多，此时给 9.5 就是为凑用户拍板弯口径——「真到 9.5」恰恰不许这么到。E4 两余项（离机托管、旧包处置）各 −0.01 已计入、不单独卡线；真机完整账 −0.03 封顶。无一票否决命中：无明文凭据新面（备份口令只在内存、包裹密文落盘、gpg 口令走 stdin 不进 argv，本席未见/未打印任何密钥）、无假成功宣称（当前包未验、E4 残差、迁桥≠已通在 README/apk-build/双契约四处分账明说）、无静默吞错新面、清痕口径未动。

## 分数表（可靠性/安全席，R15 → R16）

| 模块 | R15 | R16 | 变化依据（一句话） |
|---|---|---|---|
| M1 storage | 9.45 | **9.45** | 未动 |
| M2 embedding | 9.1 | **9.1** | 未动 |
| M3 recall | 9.2 | **9.2** | 未动 |
| M4 governance | 9.35 | **9.35** | 未动 |
| M5 extraction | 9.1 | **9.1** | 未动 |
| M6 llm（含 providers） | 9.53 | **9.53** | 未动 |
| M7 sync | 9.45 | **9.52** | 迁桥销账：默认桥面+transport 明说+队列超限 oversize 映射；真主机/真机未验压住不更高 |
| M8 security | 9.42 | **9.48** | E4 能清项五件落地（verify 默认链/备份+演练自跑 PASS/versionCode/release 自用/红线）；离机托管+旧包处置各 −0.01、脚本空格路径 P3 压分 |
| M9 connect | 9.52 | **9.55** | 迁桥销账：bearer 全桥面、飞书例外有界明说、错误分类细分；真主机联调未做压住 |
| M10 secretary | 9.3 | **9.3** | 未动 |
| 原生桥（计入 M6/M8） | 9.45 | **9.50** | 消费面扩到 sync/connect 且分类口径统一；但新消费面零 Android 运行时证据，不更高 |
| **整体** | **9.49** | **9.49，不达标** | 模块面真实涨分（未迁桥销账+E4 能清项清）vs 当前包运行证据为零触发底线封顶+E4 两余项各 −0.01，差 0.01 |

## 本轮增量对抗复验（逐账判定）

### 账一：未迁桥——销账（代码面）

- **默认通道真接线**：`resolveOutboundFetch` 桥优先、逐请求解析不被单例创建时间锁死；`src/api.js` 组装未注入 fetchImpl，生产路径确走桥。APK 内 assets 含迁桥代码，包面与源码一致（非源码改了包没跟上）。
- **飞书例外有界且诚实**：桥无 cookie jar 是事实，盲迁会静默打断次选模式；保留 WebView fetch + `credentials:'include'` + `transport:'web-fetch'` 明说，配对切 bearer 后自动回桥面。例外只覆盖次选鉴权、主路径 token 全桥面——这是正确取舍，不扣分。残差：`transport` 只在 health/syncState API 面明说、UI 未呈现通道状态（用户在飞书模式下界面看不到「仍受 CORS 约束」），记 P3 观察，不卡线。
- **分类口径不回归**：桥队列 2MiB 超限先于逐块帽断流时映射 oversize（sync 留队、connect 不误报 offline 可重试刷主机、不自动重发防重复派单）；3xx 原样 `http-3xx` 分类、凭据不跨源转发；桥异常类名细分 refused/dns/tls/timeout。探针补测：插件缺 cancel/非原生平台/Capacitor getter 抛错均回落 web-fetch 不崩（fail-safe 方向对）。
- **探针小记（P3 观察）**：`resolveOutboundFetch` 在 env 无 fetch 时仍报 `web-fetch` 且 fetchImpl 同步抛 TypeError（非 rejected promise）；sync 侧有 `none` 守卫、connect 侧同步抛被 rawRequest catch 分类为 offline，生产 WebView 必有 fetch——无实际危害，口径可收紧，不卡线。

### 账二：E4——能清项清，余两项各 −0.01

- **verify 默认链**：`npm test` 末环 `--require`，自跑 PASS、当前包 sha 与文档对账一致。诚实边界文档已明说：验的是仓根现存 APK 证书、不证明资产新鲜——链绿≠包新，装机前人工复核口径保留。接受。
- **仓外加密备份+恢复演练**：实物核验（目录 700、包/包裹件 600、包裹私钥 `~/.ssh` 600、manifest 与文档登记一致）+ 本席自跑恢复演练 PASS（指纹/文件 sha 双对账、临时件覆写清理）。口令随机生成只在内存、X25519+HKDF+AES-GCM 包裹、gpg AES256 强 s2k、口令走 stdin 不进 argv、已有备份拒覆盖、加密后内存回读对账才登记——设计与实现都对。**余项 −0.01**：包裹私钥与备份包同机同 home，整机丢失同失，离机托管（拷回家机/密码管理器+自设口令重加密）仍是用户侧待办，文档明说未宣称异地容灾。
- **versionCode**：提交数派生、实包 22、git 不可用显式失败不回退 1、降级安装系统可拦截。小记：当前 HEAD 提交数 23、包内 22（构建在提交前），下次重打即 23，单调性不破；浅克隆/异分支构建计数可能偏小，靠系统拒降级兜底、失败显式，记观察不扣。
- **release 自用签名**：实包存在、debuggable 属性缺失（=false，堵 adb run-as）、同固定证书可 `install -r` 保数据；「自用包边界非分发签名、Debug 证书无混淆、上架前另做专用 keystore」明说不冒充。当前交付仍是 debug 包（debuggable=true 物理+adb 可读私有数据），长期自用切 release 的建议已落字。
- **旧包红线**：处置红线+四步迁移+存量现状（手机旧包版本/导出 UI 未确认、确认前迁移不可执行）落字完整。**余项 −0.01**：红线防的是误操作，旧包本身处置与一次真迁移仍未执行，数据保全在用户装机确认前悬空——这是用户动作、不是代码缺陷，故只扣 0.01 不卡线；但与证据账叠加时不放行。
- **新抓 P3（本轮）**：`keystore-backup.mjs`/`keystore-restore.mjs`（及既有 `verify-apk.mjs`）主入口守卫 `import.meta.url === \`file://${process.argv[1]}\`` 在仓路径含空格时失效——本席实证：脚本拷至含空格路径后运行**静默 exit 0 无操作**（备份不做、恢复不做、verify 不验，全报成功形态）。当前仓路径无空格故本机全通（演练自跑 PASS 为证），但用户把仓拷到含空格路径（如家机）时 E4 三件套集体假绿，正是本席一票否决项「假成功」的边角形态。修法一行：`pathToFileURL(process.argv[1]).href` 比较。P3 不单独卡 9.5，但必须改清单收录、修后补空格路径回归用例。

### 账三：真机/当前包证据——未销，−0.03 且封顶

当前包 `bfc79ca9…` 无模拟器/真机运行证据（文档四处明说，不冒充）；模拟器全链证据对应 `913064b2…`（R15 基线包，llm 桥面主链），不顶当前包、更不覆盖 sync/connect 桥面新路径。OnePlus 16 未装当前包、旧包处置未执行、release 包未装、versionCode 升级路径未验、真主机 sync/connect 联调未做。mock 对抗套件质量高（假插件按 Java 事件契约、全局 fetch 计数桩证桥面零 WebView 调用），但 mock 证明 JS 分类逻辑、不证明 Java 插件对 sync POST body/connect SSE 派单的真实行为。

## 必须改清单（按优先级）

### P1（证据/存量，非代码）

1. **当前包模拟器原包复测落地**（底线，封顶解除条件）：`bfc79ca9…` 或其后继包原字节 install→真 key 发现/保存/测试/真聊/召回→杀进程重启记忆在，并**新增 sync/connect 桥面实证**（对本地/mock 主机走 probe/tasks/dispatch 与 sync flush/tasks/recall，证桥面真通、logcat 无 FATAL/CORS）。此项落地 + P3 修掉，本席即具备 9.5 条件（E4 两余项与真机完整账扣分后恰守 9.50，不更高）。
2. 真机装机完整账（OnePlus 16）：当前包或后继包装机+旧包处置按红线走（先确认旧包版本/导出 UI、导出→迁移或明说放弃保数据）+clearTraces scope=all+私密五面+AAD 迁移+release 自用包覆盖安装保数据实证。
3. keystore 离机托管：备份包拷至离机位置并自设口令重加密（或等价异地保管），登记后 E4 余项 −0.01 消除。

### P3（代码面，本轮新抓+观察）

4. 三脚本主入口守卫改 `pathToFileURL` 比较，补含空格路径回归用例（防假绿）。
5. `transport` 通道状态在 connect UI 呈现（飞书模式明说仍受 CORS 约束）；`resolveOutboundFetch` 无 fetch 环境口径收紧（可选）。

存量 P2（原生 id 索引删除不验、AAD 同形键调换、settings 公网 http 只警告、R9-3 桥边角）本波未动、照旧记账，不单独卡 9.5。本波无新 P2。

## 真机未验项（计入风险，不冒充）

本席未碰设备。当前包零运行证据；逐项：sync/connect 桥面真运行（POST body/SSE 派单/3xx 不跟随/流中取消释放/长流队列界/LAN cleartext 拦截/destroy 重建）、真主机配对/派单/同步联调、飞书 session 真机 cookie 行为、装机迁移与旧包处置、release 包覆盖保数据、versionCode 降级拦截、Keystore 真落盘与密钥失效恢复、clearTraces scope=all 真机全清、私密五面真机出站、WASM embedding 真机延迟/耗电、其余供应商真 key 连通。mock 探针与旧包模拟器证据不算。

## 肯定项（不放水也要记账）

迁桥取舍想清楚了：飞书例外不盲迁、`transport` 明说通道、队列超限映射 oversize 防误报 offline 刷主机/重复派单——都是「宁可明说降级、不假装已通」的正确方向。E4 备份设计过硬：口令不落盘不打印不进 argv、包裹+强 s2k、回读对账才登记、拒覆盖唯一备份、演练指纹核过才报 PASS，本席自跑复现。versionCode git 不可用显式失败不回退 1、release 自用边界明说不冒充分发签名、旧包红线把「禁止先卸后想」写死——流程面诚实度是这一波的真进步。差的 0.01 不在代码、在证据：当前包跑一遍模拟器原包全链（含 sync/connect 桥面），这条线就真过了。

## 冲 9.5 条件（更新）

1. 当前包（或后继包）模拟器原包全链复测落地，含 sync/connect 桥面实证（底线，解除封顶）；
2. P3 脚本空格路径假绿修掉+回归用例；
3. 代码面继续无新卡线项。满足 1–3 即 9.50 守线（E4 离机托管/旧包处置/真机完整账仍各扣分、守线不更高）；真机装机+旧包真迁移+离机托管三件齐，才谈 9.5 以上。
