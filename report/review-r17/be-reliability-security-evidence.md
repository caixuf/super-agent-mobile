# super-agent-mobile R17 安全席证据确认复评（换人，无自评）

- 对象：基线 `d7ebfb5`，当前包 `2fb90501…`（25,897,133 B / versionCode 23）
- 原判：R17 安全席 9.49 封顶，唯一实质条件=当前包模拟器复测到账且含 sync/connect 桥面实证，到账即 9.50 守线
- 本轮只读核：`report/emu-verify-r17-20261221.md` + `report/emu-verify-r17/shots/` 26 张（本席抽看 17/18/19/23/24 原图）+ 仓内 APK sha/大小与 README 登记对账（`2fb90501012c5525…`、25,897,133 B 一致）。未碰设备、未改源码（仅写本报告）、未跑测试。

## 确认分：9.50 / 10（达标守线，不更高）

原封顶条件满足，按原口径给分，不弯口径、也不多给：E4 离机托管 −0.01、手机旧包处置 −0.01、真机/真主机完整账未销，三项照旧压住，恰守线。无一票否决命中（无明文凭据落报告/日志、key 掩码不回显、mock token 自造且日志只记鉴权结果不记 token 与记忆文本、无假成功宣称）。

## 逐项对 R17 必须改

| 原必须改 | 证据 | 判定 |
|---|---|---|
| P1-1 当前包原字节模拟器全链（发现/保存/测试/真聊/召回/杀进程重启记忆在） | 补丁往返还原 sha 逐字一致后装机（传输链交代完整：r16 基包拉回 sha 对 r16 报告、补丁 sha、还原包 sha=当前包）；真 key 发现 11 模型、保存不回显、测试连接、记住冰美式→召回、force-stop 重启记忆/历史/配置在；logcat 主链 3476 行 CORS/FATAL/AndroidRuntime E/Uncaught/Console error 全 0 | ✅ 销账 |
| P1-1 sync/connect 桥面实证（mock 主机 probe/tasks/dispatch + sync flush/tasks/recall） | probe bearer 匹配 200、health connected/host-enhanced/loopback；tasks/pending 自动拉取（pending 1、任务 2）；dispatch POST /api/chat/stream bearer+Idempotency-Key、SSE card running→done+delta 两段消费、UI 接单文案；sync tasks/recall、connect recallHost count=1；sync flush 空队一轮+真 ops 一轮（真聊入队 0→1、sent=1/remaining=0、op upsert、accepted 回显清零）；transport UI 文案/DOM data-transport/health.transport/syncState.transport 四处一致 `native-bridge`，重启后自动重连仍一致（截图 17/23 本席目视：出站通道原生桥、已连接、mock 版本、延迟 363→120 ms 两次探活不同值，非同一图复用）；桥面段 logcat 1320 行全 0 | ✅ 销账 |
| P1-1 附带：401 路径（原单未要求，顺带实证） | 首轮脚本选择器填错字段致 token 未填，mock 401→App auth-failed 态+「换上新连接密码」呈现（截图 24 目视属实）、health has_token=false、last_error=connect/auth http-401，无静默回落/假连接；填错原因如实交代不藏 | ✅ 加分证据（不另涨分） |
| P1-1 附带：飞书模式 web-fetch 明说（原文「如可测则」） | 本轮未测，报告未冒充 | 条件项，未测不卡线，残差保留 |
| P1-2 真机完整账 / P1-3 离机托管 | 未做，报告残差明说 | 原口径为 9.5 以上条件，扣分照旧、不卡守线 |
| P3 观察（settings 逐次重解析、健康卡 none 中性呈现） | 本轮证据未涉及 | 保留观察，不扣分 |

## mock 边界是否如实：如实，且是本证据可信的关键

- 明说 mock 主机（Python 模拟 Workbench、127.0.0.1 loopback + adb reverse、cleartext 仅 localhost 口径内），不冒充真主机联调；明说 `/api/memories/sync` 是提案契约、真主机未实现，证明面限定为「App 侧 bearer 出站全走原生桥、transport 明说、401/SSE/flush 队列语义真通」——与原条件要求证明的面（Java 插件对 sync/connect 两类请求的真实行为）正好对应，不多 claim。
- recallHost 无 UI 入口、经 CDP import 同一份 module 单例调用，明说未冒充 UI 召回；sync 真 ops 仅 upsert 1 条，forget 墓碑/远端 merge/冲突/退避重试明说模拟器未跑（单测面覆盖）；LAN cleartext 拦截、Tailscale/https、配对扫码、真任务卡片进度明说未验。
- 残差账完整：真机未装、仅一家供应商链、延迟含 2 s 轮询粒度为上界、模拟器不代表真机。原条件本就是「本地/mock 主机」口径，mock 不构成降格——R17 原判写明 mock 即可，此为按约销账、非事后放宽。

## 证据小瑕疵（记账，不扣分、不影响销账）

1. 截图 24（401 态）与 19（日程主机任务）中，报告所指的 transport 行 / 主机任务 2 条在截图视口外（24 只见「上次连上时的检查结果」提示、19 只见「主机任务」区头），该两项实际靠 DOM/health/模块面计数支撑，截图本身不构成目视证据。计数与 mock 日志口径互相印证，未见造假迹象，但「截图实证」措辞略超截图所见，后续报告宜滚动后截或注明 DOM 证据。
2. mock 脚本与原始日志留家里 WSL（`~/sam-emu/`），仓内只有报告+截图，第三方不可在仓内复跑 mock 面；与历轮模拟器证据同一口径，可接受，续测资产路径已登记。
3. 证据报告与截图当前未提交（工作区 `??`），README/docs 仍写「当前包运行证据为零/待复测」——是低报非假成功，不扣分；集成时须同步更新分账文案，避免文档与证据漂移。

## 分数变化（仅证据面）

| 项 | R17 原判 | 确认后 | 依据 |
|---|---|---|---|
| M7 sync | 9.52 | 9.53 | flush 真 ops/tasks/recall 桥面运行时实证到账；mock+提案契约+仅 upsert 压住 |
| M9 connect | 9.56 | 9.57 | probe/tasks/dispatch SSE/401/重启重连桥面实证；真主机/配对未验压住 |
| 原生桥 | 9.52 | 9.53 | sync/connect 消费面零运行时证据清零 |
| M8 security | 9.50 | 9.50 | E4 两余项未动 |
| **整体** | **9.49 封顶** | **9.50 达标守线** | 封顶条件按约满足；真机完整账+离机托管+旧包处置未销，不更高 |

## 残差（9.5 以上条件，不变）

OnePlus 16 真机装机+旧包处置+clearTraces scope=all+私密五面+AAD 迁移+release 覆盖保数据；keystore 离机托管；真 Workbench 主机联调（LAN/Tailscale 形态、配对、真 sync 契约落地）；飞书 session 真机 cookie/web-fetch 呈现；其余供应商真 key。以上齐备才谈 9.5 以上，本确认分不预支。
