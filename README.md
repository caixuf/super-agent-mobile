# 小桃 · super-agent-mobile

**App 名「小桃」**（仓库名仍为 super-agent-mobile）。独立 App 贴身秘书 +
可选自部署 super-agent 增强。装上就能用：记忆引擎在手机本地，聊天走
用户自己的模型 API（BYOK），不连任何主机也完整可用；连上用户自部署的
**独立 App 贴身秘书 + 可选自部署 super-agent 增强。** 装上就能用：记忆引擎在手机本地（P0 召回质变：RRF 融合+赫布扩散+synapse ACT-R+双时态，见 docs/memory-p0-recall.md），
聊天走用户自己的模型 API（BYOK），不连任何主机也完整可用；连上用户自部署的
super-agent 主机后解锁重活（多子代理、真浏览器、代码开发等主机侧能力）。
瘦客户端方案已作废——手机不是主机的遥控器，主机是手机的肌肉。

## v1.1.0（2026-12-22）

- **改名与图标**：应用名「小桃」，粉白小桃图标（全尺寸 mipmap + adaptive
  icon + splash）；桌面图标可换四款（小桃粉白默认 / 御姐金线 / 极简爱心 /
  低调纯色，activity-alias 切换，设置页或聊天「换图标成低调纯色」均可；
  切换后桌面刷新可能慢几秒，个别桌面需重启 App，数据都在）。
- **形象系统**：七个预设形象（小桃 / 澜姐御姐暗色主题 / 霜序 / 暖姐 /
  兔耳绒绒含活形象视频静音 loop / 小恶魔夜魅 / 清纯日常晴晴），2.5D
  活形象舞台，用户头像昵称可换；AI 生图多状态图（费用确认闸后才调用，
  约 ¥0.143/张估算）；**照片生成专属形象**：上传照片经 edits 参考图生成
  多状态图，**同意硬闸**——须确认照片里的人是本人或已获肖像本人同意、
  勾选后才可生成，未勾选按钮禁用且无绕过入口；原图与生成图只存本地
  （生成时照片作参考图发给用户自己配置的模型供应商），生成形象标注
  「AI 生成」，可一键彻底删除原图与全部生成图。
- **暧昧陪伴**：七形象独立人设包（小桃甜妹 / 澜姐御姐 / 绒绒兔耳 / 夜魅小恶魔 / 晴晴清纯 / 霜序冷艳 / 暖姐治愈，切换形象即切换提示词，自定义人设可编辑）+ 亲密度系统，两档
  （普通助理默认 / 暧昧陪伴主动开）；硬线仅三条：不涉及未成年形象与
  话题、不做违法的事、不用未获本人同意的真人肖像生成形象。
- **情绪引擎（P0-①，合并波已集成）**：后端
  PAD 三维情感（30 分钟半衰期）+ 好感度（-100~100、7 天衰减、
  防刷审计）+ 分寸感知（吐槽先共情）+ 情境感知（深夜催睡/连聊
  劝歇）纯逻辑移植 JS 本地运行，不连后端也丝滑；与形象状态
  （开心→happy 舞台）/人设语气联动，设置页「她的心情」可查
  可重置，私密模式不更新、清痕删键。详 `docs/emotion-engine.md`。
- **系统提示词零限制**：只写人设 / 记忆使用 / 工具规则，无审查说教
  限制；全文在设置页「系统提示词」可见、可编辑、可恢复默认，用户
  改了按用户的来；尺度来自用户 BYOK 模型，App 层不审查。
- **聊天驱动配置**：聊天里说「换成御姐 / 换成兔耳 / 开暧昧模式 /
  叫我阿飞 / 换图标成极简爱心」真执行 + 回执 + 界面即变；生成类先
  费用确认。手机能力同入口：「提醒我明天 9 点开会 / 记一下快递在
  驿站 / 读一下剪贴板」白名单真执行（不连后端也能用）。
- **她的朋友圈**：只属于你们俩的动态流——她发日常/心情/想念/庆祝
  （配形象图，本地人设模板不依赖模型），你点赞评论她即时回复，
  亲密度联动（升级自动发庆祝动态）；自动发每天至多一条不刷屏
  （可关），聊天说「发条朋友圈」也能触发；私密模式不发，动态只存
  本地可删。入口在抽屉/「我的」，细节 `docs/moments.md`。
- **去面板化**：「我的」页压缩、低密度简洁，聊天驱动配置优先。
- **主动惦记（主动关怀）**：久未聊（>8 小时）/ 提醒到期 / 后台任务
  办完 / 深夜催睡（22:30 窗口）四路信号，经审议只选一条、过闸门
  才以小桃口吻发低打扰本地通知。**默认关**，形象页「主动惦记」
  开启、分信号可关；深夜 23:00–07:00 静默、每天最多 3 条、间隔
  至少 2 小时、同信号同日去重，投递记审计账可查。通知走独立
  低打扰渠道（系统设置可单独关），无原生桥时回落 App 内提示明说。
  实现 `src/modules/proactive.js`（后端 proactive 框架轻量移植）。
- **本地情境信号源**：日历（下一场 15–60 分钟预告）/ 短信（本地分类
  快递·账单·重要，正文与验证码永不上传、不进模型上下文）/ 天气
  （公里级粗位置查 Open-Meteo，下雨降温提前说）/ 位置（到家·通勤
  围栏标签，不记轨迹）四路喂主动惦记 + 聊天情境感知（她知道你
  等下有会、快递到了）。权限逐项开关、开启才申请、拒绝明说降级；
  私密模式不读。实现 `src/modules/context-signals.js`，
  口径见 `docs/context-signals.md`。
- **连接后台（适配 super-agent）**：小桃是唯一可见角色，后端为纯能力
  层。配对输码（格式预检明说）、连接状态明示、断连退避自动重连
  （1s→60s 上限 + 下次重试时间文案）、后台任务 15s 轮询实时可见、
  任务可插话改方向（提案端点 `POST /api/tasks/{id}/message`，后端未
  提供时明说未送达不假装）、「需要你」新项通知、记忆同步状态可查
  （待同步条数 / 上次同步 / 端点未就绪明说队列本地留存）。后端四缺口
  （设备 token / 可达 / 推送 / 增量同步端点）在 super-agent 侧推进，
  未就绪前 App 明说不假装已连；扫码配对未接入（无相机扫码桥），
  手动粘贴配对码是主路径。真机联调验收待后端就绪（残差）。
- **手机能力盘点**：提醒/闹钟、记事捕获、语音速记、拍照记事、通知
  汇总、位置围栏、分享接收均有真实现与权限逐项明示可关（拒绝降级
  明说）；OCR 本机无离线引擎明说未接入；剪贴板读取仅用户主动说时。
  路线图：扫码配对、OCR 引擎、快捷设置磁贴、Intent 跳转扩面——未做
  的不假装已做。
- **评审口径**：席位 = 用户体验 / 架构 / 可玩性，安全只守 P0/P1 硬伤
  8.0 兜底；模拟器分与真机分分开报（证据
  `report/avatar-v11/review-v11.md`，模拟器截图 `report/avatar-v11/emu/`）。
- **残差明说**：澜姐候选图待用户选定；生图 edits 参考图路径已适配
  未真探；真机未装 v1.1.0 新包（模拟器证据不冒充真机）；后端四缺口
  + 插话端点待后端；其余 9/13 家供应商未逐家真 key 实测；embedding
  延迟/电量未测；storage 仍 localStorage adapter。

> 以下为 R17 及更早版本的历史账（基线与分数为当时口径，保留备查）。

### R17 四席分数账（基线 `d7ebfb5`，换人复评，每席门槛 ≥9.5；R17 四席全达标，供应商单列 9.4 未达）

| 席 | R8 分 | R9 分 | R10 分 | R11 分 | R12 分 | R13 分 | R14 分 | R15 分 | R16 分 | R17 分 | 达标？ | 一句话依据（报告 `report/review-r17/`） |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 前端体验 | 9.4 | 9.4 | 9.4 | 9.4 | 9.4 | 9.4 | 9.4 | 9.4 | 9.45 | **9.5** | ✅ **达标（证据确认）** | R17：原判 9.48（R16 三笔 P3 全清、只差当前包设备证据），当前包 `2fb90501…` 模拟器原字节全链到账后证据确认 9.5；真机为最终确认项（验后上修/翻车回扣），不卡 9.5。R16：B 版首页+抽屉+滚动条推进 +0.05；真机手感面未验+评审时当前包无设备复测压住（评审后 `bfc79ca9…` 模拟器全链已落地、真机仍悬；本席 P3 已修复波集成落地待 R17 复评）。R15 依据：斜体 P3 真修+模拟器证据推进上一包两进，扩探针扫出富文本存量三边角（粗体词内吃星/围栏内解析/三重星残星）一平，净持平；真机证据仍为零+评审时当前包无设备复测压住（评审后基线包 `913064b2…` 模拟器复测已落地含粗斜边界、真机仍悬；富文本三处已集成落地待 R16 复评） |
| 前端工程 | 9.4 | 9.4 | 9.4 | 9.4 | 9.4 | 9.5 | 9.5 | 9.5 | 9.4 | **9.5** | ✅ **达标（回线）** | R17：R16 两压线项闭合（抽屉三件进热区审计 checked 259→311、§9.1 行数账逐件对上+app-shell 抽抽屉件 572+201），全链自跑绿；新抓全 P3（审计仍漏 3 真按钮等）不压线。R16：热区审计抽屉面盲区 P2+行数账漏账压线（修复波已处置：checked 259→311、§9.1 终态账+抽抽屉件），其余新抓全 P3；修复波工程守卫线+集成收口抽抽屉件已落地待 R17 复评。R15 依据：R14 P3 五项原案全清、新形态大面积守住，`npm test` 全链自跑绿（764+smoke+E2E 15 步）；新抓 P3 批（stateExempt 转义函数伪类名假豁免、属性名转义误红、计时型测试负载抖动）全为蓄意绕过/fail-closed 不压线；已集成落地（转义整面收口+计时中位数/相对口径）待 R16 复评 |
| 后端架构/状态机 | 9.4 | 9.5 | 9.5 | 9.5 | 9.5 | 9.5 | 9.5 | 9.5 | 9.5 | **9.5** | ✅ **达标（守线）** | R17：transport 单源+五处口径统一、secretary 头注更正、抽屉抽件接缝干净，契约连续第六波同波同步，无 P0/P1/P2、必须改 0 条，新抓 P3 五项记账。R16：sync/connect 迁桥销 R7 账、E4 能清项清，无 P0/P1/P2、必须改 0 条；新抓 P3 四项（双判定源/transport 明说/versionCode 复现口径/secretary 陈旧头）修复波已处置待 R17 复评。R15 依据：R14 本席 P3 两项全闭（readOnlyUiView 深冻结记忆+迭代遍历并抽件、foldEchoChars ASCII 快路等价性机器核实），无 P0/P1/P2、必须改 0 条；新抓 P3 一项（SSE 计时断言并行负载假红）记账不压线；计时口径已集成落地待 R16 复评 |
| 后端可靠性/安全 | 9.45 | 9.47 | 9.48 | 9.47 | 9.49 | 9.49 | 9.49 | 9.49 | 9.49 | **9.50** | ✅ **达标（证据确认守线）** | R17：原判 9.49 封顶（代码/流程面清到守线、卡当前包+sync/connect 桥面证据），当前包模拟器全链+mock 主机桥面实证到账后确认 9.50；E4 离机托管/旧包处置各 −0.01、真机/真主机完整账未销，不更高。R16：迁桥+E4 模块面真实涨分，但评审时当前包运行证据为零触发底线封顶（评审后 `bfc79ca9…` 模拟器全链已落地，真机完整账+E4 两余项仍悬）；安全 P3 修复波已落地待 R17 复评。R15 依据：本波三处增量探针全过、无新 P2/P3、代码面已无卡线项；E4 签名存量、真机未装、sync/connect 未迁桥三账原样卡线（评审时当前包模拟器复测并行中，评审后 `913064b2…` 复测已落地、底线补回评审包，真机完整账仍欠），整体持平差 0.01 |
| 供应商自动发现（单列） | 9.4 | 9.4 | 9.4 | 9.4 | 9.4 | 9.4 | 9.4 | 9.4 | 9.4 | **9.4** | ❌ 未达（单列） | R17：维持 9.4——仅 MiniMax 国内+DeepSeek-Flash 一链真 key 实测，其余 9/13 家未逐家实测靠「未实测」角标、真机未装压住；不拖四席达标分账，对外宣称发现能力须带此限定。R16：发现/保存全路干净保持；真机未装+未逐家实测压住（`bfc79ca9…` 模拟器真 key 全链已落地）。R15 依据：发现/短 key/401/保存全路干净、去重保持，Web/mock 面无残账；模拟器基线包 `913064b2…` 真 key 全链认账路线（评审后复测已落地），真机未装+9/13 家未实测靠角标压住 |

**R17 四席全达 ≥9.5，达标**（体验/安全为原判差一笔证据、当前包
模拟器证据到账后换人确认分，非放行、非自评）；供应商自动发现
单列 9.4 未达，不并入四席分账。达标口径边界明说：证据底线是
当前包模拟器原字节全链+桥面，真机完整账仍悬——真机验后上修或
回扣，不得拿此分宣称真机已验。

**达标后残差与上修条件（四席清单合并，细节以各报告为准；R17 四席已达标，以下为 9.5 以上/守线条件，不回溯改分）**：
①**当前包真机全链实证——仍悬**（真机 OnePlus 16 装当前包或其
后继包，至少一家真 key 走通发现→点选→保存→测试→真聊→记忆
召回留证据，重点复测原生 HttpStream 桥+Anthropic 协议真连；
导出落盘/文件导入/键盘安全区/扫码语音拍照桥/长列表帧率补账；
安全席底线为模拟器原包复测、完整账为真机装机+迁移+
clearTraces scope=all+私密五面+AAD 迁移）——体验/安全/
供应商三席共同硬项，R4 起连悬至今，mock+模拟器旧包证据
不计达标；**评审基线包 `913064b2…` 模拟器原包全链复测
已落地**（[`report/emu-verify-r15-20261221.md`](report/emu-verify-r15-20261221.md)：
Pixel 6 AVD 原包 install→双主题→MiniMax 国内填 key 自动发现
11 模型→选 DeepSeek-Flash 保存→测试连接→真聊天记住→记忆
召回（气泡粗体真渲染、乘法式 `3*4*5` 原样+斜体真渲染）→
杀进程重启记忆在，logcat CORS/FATAL/Uncaught 全 0），
但那只是安全席底线、体验席完整账仍要真机，模拟器不冒充
真机；R16 评审包 `bfc79ca9…` 模拟器原包全链亦已落地
（`report/emu-verify-r16-20261221.md`）；**当前包 `2fb90501…`
模拟器原字节全链+sync/connect 桥面复测已落地**
（[`report/emu-verify-r17-20261221.md`](report/emu-verify-r17-20261221.md)，
体验/安全两席据此证据确认 9.5），真机完整账仍悬（体验席
口径：真机验后上修 9.55 带、翻车回扣；安全席完整账含
迁移/clearTraces scope=all/私密五面/AAD 迁移）；
②**签名存量 E4——能清项已清、真闭环仍悬**（verify-apk 已进
`npm test` 默认链、keystore 仓外加密备份登记+恢复演练 PASS、
versionCode 提交数递增、release 自用 signingConfig 落地、旧包
处置红线落字；剩手机旧包 `8a38516a…` 版本/导出 UI 确认+一次真
迁移或明说放弃保数据、用户侧离机托管，等用户装机）；③**sync/connect 迁原生桥——已迁、R16 架构席销账**（M7 sync
flush/tasks/recall 与 M9 connect probe/tasks/dispatch/pair bearer
主路径默认走原生 HttpStream 桥，与 settings 测试连接同通道、
不受主机 CORS 头约束，「测试通≠实际通」裂缝已消；注入
fetchImpl 优先，桥不可用 Web 回落全局 fetch 且
`health.transport`/`syncState.transport` 明说通道，飞书 session
次选因桥无 cookie jar 保留 WebView fetch 明说降级；逐块帽/
timer 罩 body/私密闸/错误分类不回归，对抗套件
`tests/sync-connect-bridge.test.mjs` 16 例。真主机联调与真机
仍未做，迁桥不等于已通）；
④**R16 新抓 P3 批——已修复波集成落地、R17 复评实证真闭**（体验三笔 P3/工程两压线项/安全两项 P3，833 测试全绿）；R17 新抓全 P3 记账随批修（工程：热区审计仍漏 3 真按钮、行数账叙述层旧数、settings/primitives 双破 700 无接缝触发、抽屉焦点陷阱可逃逸等；架构五项：settings 通道 mount 期冻结、发现错误 UI 不呈现 transport、预 abort 误带 transport 等；体验四项观察），P3 不阻塞、回潮才扣。R15 新抓 P3 批已集成落地（下述）
（体验富文本三处：粗体 ASCII 字母数字词边界 `2**3**4` 不吃星
且中文粗体不误伤、代码围栏内不解析、`***粗斜***` 与斜内嵌
粗不残星；工程两项+观察：stateExempt 转义整面收口——函数
伪类名/属性名/元素名 token 去转义同判、计时型测试改中位数/
相对基线口径（governance/SSE 墙钟断言，判别力不放宽）；
架构计时假红同件）；
⑤工程/架构守线记账（契约文档与实现同波同步保持 R15
水准、新跨模块边先登记依赖图、已闭环记账同波摘除，再漏
按机制失效扣分；新增累积/留存/外发面须有帽+超帽明说、
成功/失败两路明说口径对齐；helper 寄居 M11 已三件，再加
传输件前先评估迁出；新增逐字符热路径带 ASCII 快路或量级
实测；patrol 计数不上屏等存量记账延续，P3 不阻塞、
回潮才扣）。
已闭不再列：R14 P3 批（体验斜体边界/工程五项/架构两项，
R15 复评实证真闭）、R13 P3 批、registry 条目体白名单 P2、
R12-1 小 chunk 长行拼接线性化、R12-2 边角五件、体验 R12 P3、
架构 R12 P3 三项、R11-1/R11-2/R11-3、registry 诱饵四式、
R10-1 sync/connect body 帽、scrub/id 碎片 ≥31 对齐、
settings 私密 unknown 闸。
①真机仍悬、②E4 能清项已清（旧包处置+离机托管残差）、
③sync/connect 已迁桥且桥面模拟器实证（R16 销账+R17 mock
主机桥面）、④R16 P3 批 R17 复评真闭、R17 新抓 P3 记账；
当前包模拟器原包全链已落地（安全席底线满足、真机完整账
仍悬）；下表量化数字为当前包口径。

**设备证据分账（不混账）**：①**旧包模拟器全链通（属实，降路线
风险）**——工作区构建包（sha256 `129756ef…`）在 Pixel 6 AVD 上真
key 全链走通：MiniMax 国内填 key 自动发现 11 模型→选 DeepSeek-Flash
→保存→测试连接→真聊天流式→记忆召回，logcat CORS 拦截 0 条
（`report/emu-cors-fix-20261221.md`），证明原生 HttpStream 桥 +
Bearer 口径路线在模拟器 WebView 里真通；评审基线包
`0ccd4185…`/`3899312e…` 模拟器原包全链亦通
（`report/emu-verify-r13-20261221.md`/`report/emu-verify-r14-20261221.md`）。
②**评审基线包模拟器原包全链通（已落地，安全席底线）**——
`913064b2…`（R15 评审基线 `e88987a`，R14 收口集成重打，
25,917,402 B）原字节装入 Pixel 6 AVD（Android 14/API 34）
全链走通：冷启动 1338 ms、原生桥在场（`__corsPatch=false`
无 fetch 改写）、双主题、MiniMax 国内填 key 自动发现 11 模型
→选 DeepSeek-Flash 保存（key 不回显）→测试连接→真聊天记住
→记忆召回（气泡粗体真渲染；重点句粗体+乘法式 `3*4*5` 原样
+斜体真渲染一次过）→杀进程重启记忆与对话历史在，logcat
CORS 拦截/FATAL/Uncaught/Console error 全 0
（[`report/emu-verify-r15-20261221.md`](report/emu-verify-r15-20261221.md)，
截图 `report/emu-verify-r15/shots/` 12 张）。
③**R16 评审包模拟器全链通（上一包，不替当前包背书）**——
`bfc79ca9…`（R16 攻坚波集成，25,910,486 B，versionCode 22）
原字节装入 Pixel 6 AVD 全链走通：冷启动 1337 ms、B 版首屏
7 元素、异常细提示、抽屉开合（Esc/关闭钮/焦点归还）、双
主题、无滚动条样式探针、MiniMax 国内填 key 自动发现 11
模型→保存→测试连接→正常态细提示消失→真聊天记住→记忆
召回→杀进程重启记忆在（`report/emu-verify-r16-20261221.md`，
截图 `report/emu-verify-r16/shots/` 15 张）。
④**当前包模拟器全链+桥面通、真机未验（R17 证据确认依据）**——
`2fb90501…`（25,897,133 B，versionCode 23）原字节装入
Pixel 6 AVD（补丁往返还原 sha 逐字一致后装机）全链走通：
冷启动 1561 ms、B 版首屏 7 元素一屏装完、异常细提示与
私密+离线叠加摘要条折叠/展开、抽屉开合（含遮罩点关、
焦点落点/归还）、按压弹簧 computed 实测、双主题、无滚动条、
MiniMax 国内填 key 自动发现 11 模型→保存（key 不回显）→
测试连接→正常态细提示消失→真聊天记住→记忆召回→杀进程
重启记忆/历史/配置在；mock 主机（loopback，非真 Workbench）
connect probe/tasks/dispatch（SSE）与 sync flush（真 ops
1 条）/tasks/recall 桥面实证，bearer 全走原生桥、transport
四处一致 `native-bridge`、401 态呈现正确；logcat 主链 3476
行+桥面段 1320 行 CORS/FATAL/Uncaught/Console error 全 0
（[`report/emu-verify-r17-20261221.md`](report/emu-verify-r17-20261221.md)，
截图 `report/emu-verify-r17/shots/` 26 张）。**真机未验明说**：
OnePlus 16 未装当前包，真机性能/耗电/embedding 延迟/厂商
WebView 差异/边缘滑出手势/键盘安全区未测，connect/sync 为
mock 非真主机联调。模拟器成绩不冒充真机。

| 量化锚点（当前包 `2fb90501…`，R17 评审基线 `d7ebfb5`） | 值 |
|---|---|
| 包名 / 版本 | `top.caixuf.superagent`，versionName 1.0.23 / versionCode 23（git 提交数派生，提交前构建计数，见 docs/apk-build.md 复现口径），minSdk 22，target/compileSdk 34 |
| debug APK | 25,897,133 B（约 24.7 MiB），其中本地 embedding 模型 24,010,842 B 占大头；sha256 `2fb90501012c55255ff291335aaca25388db652c0ec61e417adf31a66d78932b`（R16 修复波集成线 `npm run build`+`npx cap sync android`+assembleDebug 重打，仓根副本与构建产物同 sha，`npm run verify:apk` PASS；当前包模拟器原字节全链+桥面已验（`report/emu-verify-r17-20261221.md`），真机未验）；签名证书固定 `1089c560…`（含 @capacitor/filesystem+share 6.0.4；debug 自用包口径与指纹对账见 [`docs/apk-build.md`](docs/apk-build.md)「签名存量口径」） |
| 单元/集成测试 | `npm test` 833/833 通过 + smoke PASS + E2E gate 15 步 PASS + 末环 `verify:apk --require` PASS（基线 `d7ebfb5` 口径，R17 工程席全链自跑绿；813 基线 + dom-r16b/dom-r16p3/r16-p3 修复波新增 20） |
| 真渲染 E2E | 15 步，唯一门禁是 `npm test` 链内的 e2e-gate（自带 build+热区量测+截图隔离 /tmp；需 Chromium + mock 模型，非真机、非真 key）；`npm run test:e2e` 是同份用例的手动单跑入口（不 build、不跑热区、覆写仓内截图），单跑绿≠门禁绿，口径见 [`scripts/README.md`](scripts/README.md) |
| 本地语义召回（构造集） | 36 事实 / 20 查询：recall@5 = 1.00，recall@1 = 0.95（小样本，见选型文档） |

## 定位：双层产品

| 层 | 是什么 | 不连主机时 |
|---|---|---|
| **第一层 · 独立助理层（开箱即用）** | 贴身秘书：本地记忆引擎、BYOK 聊天、提醒/任务/快速捕获/通知汇总、双主题人格 | **完整可用**，这是产品本体，不是试用版 |
| **第二层 · 自部署增强层（连接解锁）** | 用户在自己的电脑/服务器部署 super-agent，App 连接后派重活、看任务与「需要你」、查主机记忆 | 不连不设功能墙；断连诚实降级回第一层，不假装已连 |

连接层口径定死：**super-agent 后端零特供**。后端不为 mobile 搞专用适配层
（无 `/api/mobile/*` 特供路径、不分叉响应形状），App 直接复用 Workbench 前端
同一套 API，形状差异在 App 侧防御式归一化。已核实存在的主机端点
（2026-12-21 家里实打，401 鉴权而非 404）：

| 端点 | App 用途 |
|---|---|
| `POST /api/chat/stream` | 派单/聊天，SSE 卡片进度 |
| `GET /api/tasks` | 任务列表（单任务进度靠轮询，无单任务端点） |
| `GET /api/tasks/pending` | 「需要你」列表，兼作探活（不另设健康端点依赖） |
| `GET /api/memories/recall` | 主机记忆召回 |

另有 `GET /api/memories/lifecycle` 已核实存在但 App 未调用（见 connect 契约），不据此宣称已接通。
鉴权为 admin token Bearer 或飞书 session（App 主路径是 token；飞书 session
跨源 cookie 在 WebView 大概率被拦，只作次选）。确有缺口时只补**通用能力**
（任何第三方客户端同等可用），当前四项，状态如实标注：

| 通用缺口 | 状态 | App 侧行为 |
|---|---|---|
| ① 设备配对 token（`POST /api/pair` 一次性码换独立凭据，可单独吊销/限作用域） | **提案，主机未实现** | 遇 404 显式报错，引导手动填地址 + token 兜底，不假成功 |
| ② 服务绑定与 Tailscale 可达（家里 Workbench 绑 `127.0.0.1:8765`，手机直连不通） | 部署配置问题，非端点缺失 | 诊断明说卡点；解决二选一：主机改绑 `0.0.0.0` + 防火墙 + 鉴权，或 `tailscale serve` 映射为 tailnet https（推荐） |
| ③ 推送唤醒（「需要你」/任务终态及时触达） | **提案，未定端点名，App 零调用** | 现靠轮询 pending/任务列表；后台及时性无保证，文案明说不假装实时 |
| ④ 记忆增量同步游标/墓碑（`POST /api/memories/sync`） | **提案，主机未实现**；游标字段未闭环（响应有 `server_lamport`，请求未回传游标） | App 侧离线队列 + 合并引擎已备；404 留队退避并明说，不宣称增量同步已通 |

细节见 [`docs/connect-contract.md`](docs/connect-contract.md) §0.1 与
[`docs/capability-roadmap-muse-benchmark.md`](docs/capability-roadmap-muse-benchmark.md)。

## 功能现状

状态分三档：**已实现**（代码 + 自动化测试覆盖）／**原生待真机验**（原生代码已写、
桥已注册，但全链路未在真机走完）／**提案未实现**（契约已定，主机或 App 侧未落地）。

### 本地记忆引擎（助理的护城河）

| 能力 | 现状 | 说明 |
|---|---|---|
| 存储 | 已实现 | 原生：SQLite KV + 字段级 AES-256-GCM，密钥由 Android Keystore 托管（非 SQLCipher 整库加密，DB 元数据如行数/大小可见，明说）；浏览器/无插件时降级 localStorage 明文，`backend` 字段明说，不假装加密。双槽备份 + checksum，损坏显式恢复/隔离，不静默返回空库 |
| 本地 embedding | 已实现 | bge-small-zh-v1.5 量化 ONNX（24.01 MB，512 维）预装进 App，ONNX Runtime Web WASM 在 WebView 内推理，文本不出设备；查询侧拼官方指令前缀、CLS pooling、L2 归一化。模型加载/推理失败诚实降级哈希向量并在 UI 明说，不冒充语义向量。bge-m3（2.3 GB）留在主机，不上手机 |
| 混合召回 | 已实现 | 打分 `0.50·余弦 + 0.30·关键词 + 0.10·confidence + 0.10·时效衰减`，阈值 0.08；同主题簇上限 2 条进 top-k（防同簇占满）；只召回 active、未过期、非 secret-like 条目；向量模型不匹配的条目走关键词分并懒重嵌（每轮上限 20 条） |
| 治理 | 已实现 | candidate/active/superseded/expired + 墓碑状态机；confidence 按来源标定且不可越级（手动 ≤0.95、用户原话 ≤0.85、LLM 抽取/dream ≤0.60）；冲突进面板裁决不自动覆盖；时效条目自动设过期；有害自检（secret-like 永不进召回注入、absolute-rule 禁自动转正）；图谱边悬空清理；审计轨迹 |
| 防 dream 放大 | 已实现 | dream/LLM 抽取/导入/同步等不可信来源**永不直达 active**，只能进 candidate；自动转正须含至少一次本机 trusted 佐证（传输渠道 import/sync 与 test 不计独立佐证，同一幻觉换三条管道回来仍是一份证据）；入境条目 evidence 钳 1、verified 不随远端自报、version 防毒化。**App 内没有 dream 生成器**，dream 只是入境来源枚举 |
| 纠正/忘掉/备份 | 已实现 | 面板确认/拒绝候选、内联纠正（留 history）、忘掉写墓碑（只留 id+hash，不存明文）防同步复活、撤销恢复；导出备份剔凭据字段但**记忆原文是明文**（拿到备份文件即可读全部记忆，须妥善保管；用户把 key 记进记忆则原文随导出），导入走同一套入境钳制；**导出/导入 UI 已上线**（设置→数据与私密→记忆备份：导出走原生 Filesystem DOCUMENTS，Android 11+ 分区存储写失败兜底 CACHE+原生 Share，再兜底系统分享/下载/复制文本，任何一路失败不假报已保存；导入支持选文件/粘贴文本、预览条数与来源、合并/替换二段确认） |
| 容量 | 已实现 | 记忆上限 2000 条（active+candidate）、信封软上限 4 MB，超限按策略回收（用户确认的记忆永不自动删，超限报错明说） |

### BYOK 聊天

| 能力 | 现状 | 说明 |
|---|---|---|
| 模型接入 | 已实现（真 key 列表实测） | Hermes 式供应商目录共 13 家（命名 11：MiniMax 国内/国际、DeepSeek、Kimi 国内/国际、Anthropic、OpenAI、阿里百炼、Z.AI、火山方舟、OpenRouter；自定义 2：OpenAI/Anthropic 兼容）：选供应商+填 key，上游模型列表自动出现点选，不用手填模型名；key 只进本机安全区。目录来源=CCP 注册表实登记（MiniMax 国内/DeepSeek 已实测）+ Hermes 原生 provider profile（命名未实测 9 家在 UI 以「未实测」角标明说，自定义 2 家无角标；说明文案只讲填哪家的 key、不倒内部来源）；OAuth 桌面流手机端未接，一律走 key。**key 绑定来源（R4 P0）**：已保存的 key 只发往已保存地址的 origin——换供应商/换地址未填新 key 时不自动发现、不拿旧 key 去试，留空保存也被拒绝并明说（除非用户显式确认同一把 key 通用）；切家时为上一家填的 key 作废，key 框占位/hint 同步明说「旧 key 不会带过来」。2026-12-21 真 key 实测 MiniMax 国内列表接口 200、11 个模型；当前包 `2fb90501…` 模拟器真 key 全链（发现 11 模型→保存→测试→真聊→召回）通、真机未验（证据分账见顶部与残差） |
| 模型自动发现 | 已实现 | 填 key 后 GET 上游 `/v1/models`（Anthropic 协议 `x-api-key`+`anthropic-version`，OpenAI 兼容 Bearer），只带鉴权必需头；默认按秘书便宜档（flash/mini 类，优先目录推荐档）选好可改选，无便宜档选首个并明说。列表缓存 24 小时（带时间戳、手动刷新、过期保留旧列表并明说；缓存条目只记 key 指纹不记 key 本体，换 key/换账号不吃新鲜缓存掩盖鉴权失败）；**代际+私密复检（R4 P0）**：拉取期间清痕/换配置/新开私密，拉到的列表丢弃不落盘不上屏并明说原因，清痕后配置不以只剩缓存的形态复活；出站拒绝跨源重定向（key 不跟随 redirect 转发）；发现失败按 401/402/404 不支持/429/5xx/空列表/形态异常/超时/断网分类人话报错+手填模型名兜底，不假装空列表。私密模式同闸：只走本地端点、远程 key 不外发、无本地端点拒绝；切换模型不丢 key 与会话 |
| 流式与错误 | 已实现 | SSE 流式渲染；错误分类（鉴权/限流/服务端/网络/超时/流中断）；首字前可重试错误退避重试（尊重 Retry-After），首字后中断不重发、带 partial 供恢复；idle 超时与总超时分离；可取消 |
| 记忆联动 | 已实现 | 规则抽取（「记住…」类）落盘、本地召回 top5 注入系统提示、模型抽取自动记住直接生效（设置可切回逐条确认；冲突/近重仍待裁决），气泡脚注同步状态 |
| 多模态识图 | 已实现（MiniMax 真 key 探活通） | 聊天发图/拍照/截图（一条最多 4 张），图片本地压缩存储可删，BYOK 视觉模型直达（双协议图片块）；供应商目录 13 家标 vision 能力，不支持人话明说换模型，未实测明说可试发；识图结果进记忆候选待确认不直接生效。详见 `docs/vision.md` |
| 私密模式 | 已实现 | 一键切本地模型端点或暂停：远程 key 永不发往本地端点；未设本地端点时**拒绝发送**而非偷偷走远程；记忆写入、同步、派单、主机召回同闸暂停；闸状态无法确认（配置损坏/未水合）时 **fail-closed 拒绝出站并明说原因**，不默认放行 |
| 本地小模型 | 已实现（真机实测） | llama.cpp v1.2.0 CPU arm64 真推理，双档 Gemma 3 1B QAT Q4_0（687MB）/ Qwen3 1.7B Q4_K_M（1.19GB）按需下载不进 APK，ggml-org 非 gated 源钉 sha256、镜像主源+HF 备源自动续传；设置页下载/删除/用它聊天，开启后只走本地不静默回落云端，Qwen 关思考。OnePlus 16 实测 Gemma 41–48 tok/s、Qwen 约 32 tok/s，定位离线兜底短陪聊。详见 `docs/local-llm.md` |

### 贴身秘书

| 能力 | 现状 | 说明 |
|---|---|---|
| 提醒/任务/需要你 | 已实现 + 原生待真机验 | 本地提醒与任务 CRUD、逾期/候选聚合「需要你」、确认队列；原生闹钟/通知/开机恢复代码已写（精确闹钟、BootReceiver），准时触达与重启恢复未真机全验 |
| 快速捕获 | 已实现 + 原生待真机验 | App 内文字捕获；分享菜单接收（`SEND` 文本 / `SEND`+`SEND_MULTIPLE` 图片，分享内容按不可信来源进候选，不直达 active）；原生捕获 drain 已接线（落盘成功才 ack，失败保留重试）。分享全链路未真机验 |
| 语音速记/拍照记事 | 原生待真机验 | 点开启真申请 `RECORD_AUDIO`/`CAMERA` 运行时权限（拒绝可跳系统设置），语音/拍照走系统识别与相机；语音识别是否联网取决于系统服务 |
| 端侧语音对话（spike） | 原生待真机验 | 聊天页按住说话听/想/说三态：sherpa-onnx 端侧识别（Zipformer 中文）+ 合成（Kokoro，七形象音色表），音频不出设备；模型约 169 MB 按需下载（断点续传、蜂窝先确认），不进 APK（运行时 .so 使 APK +约 14.9 MiB，arm64 only）。集成已接线（真桥在场走真实现、无桥 mock 明说演示，回复文本回传朗读、打断停播），JS 层 48 测覆盖；**真机全链未验**（下载/开麦/出声/barge-in/AEC），详见 `docs/voice-spike.md` |
| 桌面小组件/快捷动作 | 原生待真机验 | 小组件 provider 与快捷动作 Activity（capture/voice/photo/today 白名单 + 限频）代码已写并注册；真机添加/刷新/拉起未验 |
| 通知汇总 | 原生待真机验 | 通知监听服务代码已写，需用户在系统设置手动开启；默认只统计每 App 条数、不存内容，内容捕获默认关（开了也只存 allowlist、截断脱敏、7 天删、只存本机）。真机未验 |
| 位置提醒 | 原生待真机验 | 地理围栏代码已写；使用时位置与后台位置分开逐项申请，只做围栏判断不记轨迹。真机未验 |

### 连接中心与主题

| 能力 | 现状 | 说明 |
|---|---|---|
| 连接状态机 | 已实现 | 未配置/配对中/连接中/已连/断连降级/鉴权失败六态，显式转移表 + 守卫；健康度（延迟/版本/最后成功/连续失败）与按形态诊断引导；断连降级回独立助理模式 |
| 配对 | 客户端已实现，主机端点提案 | 粘贴配对内容（`sa-pair://v1?…`，含地址/一次性码/主机指纹，本地比对指纹后才存 token）与手动填地址 + token 现在可走；**扫码未接入**（按钮置灰明说）；`POST /api/pair` 主机未实现，404 明说。连接中心引导文案里的一键安装命令是**占位假设，不是已发布脚本**，不要照抄执行 |
| 派单/任务/需要你/主机召回 | 客户端已实现 | 复用 Workbench 端点，SSE 事件归一化、派单不自动重试（防重复派重活）、GET 有界重试、响应防御式解析 |
| 工具层（A 方案） | 已实现 | 小桃唯一角色、后端纯能力层：后端能力注册成小桃可调用的工具表（派重活/查进度/待确认/查主机记忆），双通道调用（原生 function calling + JSON 意图兜底）、参数校验+权限闸、回执翻译成小桃口吻任务胶囊（原文可展开）、断连队列（排队明示可取消、非幂等不重发）、形象状态联动（忙碌/有事找你/开心/失联）。工具循环本体已吸收 pi-agent-core 1.11.0（精确锁定，steering/follow-up/中止/事件流/并行工具归 pi，传输/权限闸/胶囊/队列自研保留；composer busy 态可插话、工具执行中停止截断下一轮且已派单明说；pi-schema 完整校验器占初版 bundle 66% 已 alias 自研轻校验，pi bundle 实测 33,555B）。平时陪聊、有事扛活；契约见 [`docs/tool-layer.md`](docs/tool-layer.md) |
| 记忆同步 | 客户端已实现，主机端点提案 | 离线队列 + 版本裁决合并 + 墓碑防复活已备；`POST /api/memories/sync` 未实现时 404 留队明说（见通用缺口 ④） |
| 双主题 | 已实现 | 小桃粉白（默认）/ 深空 Nova，design token 单一来源，切换即时生效；无真数据源的卡（天气/亲密度等）一律缺席，不做假卡假开关 |
| 首页信息架构（B 版压缩） | 已实现 | 首屏只留抽屉钮+主题钮、助理形象+问候+日期、一句今日总结、「今天」一张面两行（需要你/今日待办）、输入栏+tabbar；次要信息（模型状态/本地语义记忆/连接主机/我的记忆条数、贴身秘书/设置/切主题/关于/清空对话、快捷提问、隐私脚注）进 308px 左侧抽屉；猜你想问与「···」菜单删除。异常态（离线/模型未配置或未生效/私密暂停/语义降级）顶部细提示明说，正常时零占屏。原型与落地截图见 `report/home-density-ab/` |

## 设计原则与陪伴人设（v1.1 线 D）

全文见 [`docs/design-principles.md`](docs/design-principles.md)，要点：

- **去面板化**：首屏不是仪表盘，只留她的形象+问候、一句今日总结、
  「今天」一张面两行、输入栏+tabbar；无真数据源的卡一律缺席，
  不做假卡假开关；容器套容器（>2 层）按缺陷打回；异常才占屏。
- **简洁压缩 + 信息进侧边栏**：次要信息唯一入口是 308px 左侧抽屉；
  新增首屏元素先回答挤掉谁；同一信息不重复占屏。
- **无滚动条**：全局三引擎隐藏滚动条（滚动保留、噪音清零），
  长列表靠切边暗示可滚，横向滚动默认禁止。
- **技能依据**：ui-ux-pro-max（无障碍/热区/布局/动效条目）、
  apple-design HIG 八原则（Android 只取原则与基础层，不照搬 iOS 惯例）、
  frontend-design 本地适配（Operate 面、身份已定、反模板、证据批评），
  条目级对照表在设计原则文档 §6。
- **暧昧陪伴（用户主动开，默认关）**：两档可调——普通助理（默认）/
  暧昧陪伴，存 `sa_intimacy_mode`；七人设小桃（甜妹撒娇）/澜姐（御姐撩人）/绒绒（兔耳软萌）/夜魅（小恶魔逗弄）/晴晴（清纯日常）/霜序（冷艳）/暖姐（治愈），每形象独立提示词包（性格/语气/称呼/撩法/示例句），暧昧档主动调情、禁客服腔，首页暧昧问候+心跳亲密度条+漂浮爱心，胶囊回执带人设味；
  亲密度随聊天轮次与记住事实增长（普通→亲近→心动→专属解锁称呼，
  本地存 `sa_intimacy_v1`，可查可重置）；硬边界：成年自愿、不写露骨、
  不涉及未成年、不操纵情感依赖（不贬低现实关系/不索金钱/不阻止离开），
  App 不说教、限制只来自用户所选模型；主动早安晚安通知默认关；
  私密清痕删模式+亲密度两键。实现 `src/modules/persona.js`
  （单测 `tests/persona.test.mjs`），AB 文案样例
  `report/avatar-v11/persona-samples.md`。
  **现状明说：七人设已接线 App（personaPrompt 单源），真渲染双主题双档截图在 `report/sao-polish/shots/`；真模型逐形象样例与真机体验以报告为准，未验不宣称。**

## 部署三档与连接配置

| 档位 | 形态 | 成本量级 | 连接方式 | 适合 |
|---|---|---|---|---|
| 一档 · 家里部署 | 家里电脑/NAS/迷你主机跑 super-agent | 零新增成本（电费量级） | 局域网地址直连；出门用 Tailscale 远程（免费档够用） | 大多数人，先在家里用起来 |
| 二档 · 自购云服务器 | 云服务器常开部署 super-agent | 服务器月租量级（轻量云几十元/月起，按配置与流量浮动） | 域名 + HTTPS，强制强鉴权，公网暴露面最小化（只开 443，管理面不暴露） | 要 24h 常开、家里无常开设备的人 |
| 三档 · 只用 App | 独立助理层，零部署 | 零 | 无需连接，之后随时升级一/二档 | 先体验助理的人 |

App 连接配置支持三种地址形态（另有 loopback 仅供开发，手机上填 `127.0.0.1`
指的是手机自己，诊断会明说）：

| 形态 | 例 | 安全规则 |
|---|---|---|
| 局域网地址 | `http://192.168.1.10:8765`、`.local` 名 | http 在 JS 层允许但明说风险：同网段可嗅探，且 Android 原生 cleartext 策略仅放行 localhost，**局域网 http 真机大概率被原生层直接拦截**（浏览器能通不等于真机能通）；推荐改走 Tailscale serve 的 https |
| Tailscale 地址 | `https://<主机名>.<tailnet>.ts.net`、100.64/10 地址 | https 推荐（serve 自带证书）；http 同样有 cleartext 拦截问题 |
| 域名（公网） | `https://agent.example.com` | **强制 https + 强 token（≥16 字符）**，http 一律拒绝；公网 IP 额外警告，建议域名 + 正规证书 |

通用规则：URL 内嵌凭据拒绝（凭据不进 URL/日志）；token 只存本机安全区，
界面永不回显 token 本体。

## 构建与装机

### 环境要求

| 组件 | 要求 | 备注 |
|---|---|---|
| Node.js | `package.json` 未钉 engines；本机实测 Node v24.22.1 / npm 10.9.4 | 依赖：Capacitor 6（core/android/cli 6.2.4 + filesystem/share 6.0.4 记忆备份导出）、onnxruntime-web 1.31.1；typescript 钉 `~5.6.0`（与 Capacitor 6 CLI 兼容，勿升 7.x）；pi-agent-core 钉精确 `1.11.0`、esbuild（devDep）钉精确 `0.28.2`，第三方声明见 `THIRD_PARTY_NOTICES.md` |
| JDK | 17（本机 Temurin 17.0.21） | Gradle 8.2.1 wrapper、AGP 8.2.1 |
| Android SDK | platform 34 + build-tools 34.0.0 + platform-tools | 路径写在 `android/local.properties` 的 `sdk.dir`（该文件不进 git，换机器重写） |
| debug keystore（固定签名） | `~/workspace/toolchain/debug.keystore`（权限 600，不进 git；或环境变量 `SUPER_AGENT_DEBUG_KEYSTORE` 指向它） | 缺失时构建显式失败（不自动生成新证书）；丢失且无副本 = 证书不可再生、已装包无法 `install -r` 升级，见 [`docs/apk-build.md`](docs/apk-build.md)「签名固定」 |
| embedding 模型 | `models/bge-small-zh-v1.5/onnx/model_quantized.onnx` + `vocab.txt` | **`models/` 不进 git**：全新克隆缺模型时构建会警告并降级为哈希向量（语义召回打折，UI 明说）；下载命令见 [`docs/embedding-selection.md`](docs/embedding-selection.md) 复现节 |

本机（小小飞电脑）沙盒拦截 Java 直连 TCP，工具链全部预取在
`~/workspace/toolchain/` 并走离线 Maven，细节与从零复现见
[`docs/apk-build.md`](docs/apk-build.md)；在普通开发机上可用常规
`sdkmanager` + `./gradlew assembleDebug` 联网路径（该路径未在本机验）。

### 命令

```bash
npm install                 # 首次或依赖变更时
npm run build               # src/ + assets/ + 模型 -> dist/（CSS 合并为 bundle.css；
                            # pi-agent 模块 esbuild 打包进整图指纹，体积/Node 内置门禁在构建内）
npm run dev                 # 本地预览 dist/，http://127.0.0.1:5173（先 build）
npm test                    # 门禁全链：node --test tests/*.test.mjs（833 条）+ smoke 守门
                            # + e2e-gate（E2E 唯一门禁：自带 build+15 步+热区量测）
npm run test:e2e            # 非门禁：同份 E2E 15 步手动单跑（调试/刷仓内截图用）；
                            # 不自带 build（先 npm run build）、不跑热区量测、需本机
                            # Chromium+mock 模型，覆写 report/integration-20261221/
                            # 截图；单跑绿≠门禁绿，口径见 scripts/README.md
node scripts/test-memory.mjs  # 辅助：记忆引擎落盘/召回/治理真测
node scripts/test-byok.mjs    # 辅助：BYOK 流式+抽取链路测（本地 mock，非真 key）

npx cap sync android        # 同步 web 资产到 android 工程
# 打 debug APK（二选一）：
~/workspace/toolchain/build-apk-loop.sh                 # 本机离线工具链（见 docs/apk-build.md）
cd android && ./gradlew assembleDebug                  # 普通开发机联网路径
# 产物：android/app/build/outputs/apk/debug/app-debug.apk
# 仓根副本：super-agent-mobile-debug.apk（与构建产物同字节，*.apk 不进 git）
```

### 验签与装机

```bash
# 验签（需 JDK 在 PATH；apksigner 在 SDK build-tools/34.0.0/）
apksigner verify --print-certs super-agent-mobile-debug.apk
# 当前包（R16 修复波集成重打，versionCode 23）：25,897,133 B，
# sha256 2fb90501012c55255ff291335aaca25388db652c0ec61e417adf31a66d78932b
# （当前包模拟器原字节全链+桥面已验，见 report/emu-verify-r17-20261221.md；真机未验）
# 签名证书 SHA-256：1089c5608869d9d61db4bd93c8f2f6c4098da1cd8cc3561e694e4d791bd2fe75
# （Android Debug，已固定不再漂移；keystore 在 ~/workspace/toolchain/debug.keystore，
#   不进 git，工程 signingConfig 显式指向它，缺失时构建显式失败——见 docs/apk-build.md「签名固定」）

adb install -r super-agent-mobile-debug.apk   # 升级安装，保留 App 数据（-r 不卸载不清数据）
# 前提：手机上已是固定证书 1089c560… 的包；若还是旧证书 8a38516a… 的包，
# install -r 会因签名不一致失败，须走下面的一次性数据迁移，不要直接卸载。
```

- **debug 签名说明（自用包口径写死）**：当前交付 debug 包，签名为 Android
  Debug 证书，`debuggable=true`（adb run-as 可读应用数据）、versionCode
  按 git 提交数递增，只适合自用/内测；release 自用包已落地（同证书、
  `debuggable=false`、无混淆），正式分发签名未做，debug/release 自用包
  都不要当正式发布渠道分发。`npm test` 默认链末环自动验签，对不上链红；
  装机前再按 [`docs/apk-build.md`](docs/apk-build.md)「构建后指纹对账」
  核证书 `1089c560…`，对不上停装。keystore 仓外加密备份已登记、
  恢复演练 PASS（登记表见同文档）；用户侧离机托管未做，整机丢失
  仍无兜底。
  签名自 2026-12-21 起固定：keystore 在 `~/workspace/toolchain/debug.keystore`
  （权限 600、不进 git，可用环境变量 `SUPER_AGENT_DEBUG_KEYSTORE` 改指向），
  换机器重打证书不变；keystore 丢失且无副本则证书不可再生、新包无法
  `install -r` 升级已装包；仓外加密备份已在
  `~/workspace/user/super-agent-mobile-keystore-backup/`（细节见
  [`docs/apk-build.md`](docs/apk-build.md)「签名固定」）。
- **旧证书包一次性迁移（8a38516a… → 1089c560…）**：顺序不可换——
  ① 在旧包 App 内导出记忆备份并存到 App 外、确认文件非空；
  ② 卸载旧包（`allowBackup=false`，卸载即清数据）；
  ③ `adb install super-agent-mobile-debug.apk` 装新包；
  ④ 在新包 App 内导入备份恢复记忆，核对无误后重新填 API key / 主机配置
  （备份只含记忆库，不含凭据、聊天记录与秘书/提醒数据）。
  **前置条件明说**：导出/导入 UI 已上线（设置→数据与私密→记忆备份，
  本包起含原生 Filesystem/Share），四步在「旧包本身含导出 UI」时
  可执行。卸载前先在旧包里确认能打开导出入口并导出成功；若手机上
  是无导出 UI 的更早旧包，先别卸载（卸了无 UI 恢复路径），确认现包
  版本/证书后再定迁移方式（手机已装旧包版本/导出能力尚未确认，
  确认前迁移不可执行、数据保全悬空，R6 安全席 E4）。完整步骤见
  [`docs/apk-build.md`](docs/apk-build.md)「旧证书包数据迁移」。
  迁移完成后后续升级同包名 + 同签名，直接 `adb install -r` 保留数据。

## 隐私与数据流向

原则：**App 层不加内容审查、不说教，靠架构保证。** 贴身秘书对用户私密话题
不设防、不评判；内容限制只来自用户所选模型提供方，App 不叠加一层。
设置页有「数据去哪」清单，与下表同源（`dataFlowManifest()`）。

| 数据 | 去向 | 说明 |
|---|---|---|
| 记忆库本体（事实/偏好/墓碑/图谱） | 只留本地 | 原生 Keystore 加密落盘；整库永不上传。连主机同步时只经用户自部署主机（端点提案未实现，见缺口 ④） |
| 当次对话 + 本地召回的记忆片段 | 发给用户所选模型 API | 这是聊天必需的出站面；不配模型则不发；私密模式切本地端点或拒绝发送 |
| 模型 API key / 主机 token | 只留本地安全区 | 使用时仅作 Authorization 发给用户自己配置的端点；日志/错误统一脱敏；导出备份永不含凭据 |
| embedding 推理 | 只留本地 | 端侧模型，文本不发任何服务器 |
| 附件/拍照原文件 | 只留本地 | App 私有目录，**文件本体明文**（未做文件级加密，明说）；发给模型仅限当次用户主动附带 |
| 聊天记录 | 只留本地 | WebView localStorage（上限 100 条），清痕 session 档即清 |
| 用户主动导出的记忆备份 | 用户当场决定（DOCUMENTS 公共目录/系统分享/下载/剪贴板文本） | **明文出设备**：备份 JSON 拿到即可读全部记忆（checksum 只防损坏/篡改，不是加密）；剔凭据字段、墓碑抹明文，但记忆原文照录——把 key 记进记忆则原文随导出。私密模式下显式导出/导入照常放行（当场意志操作），导入不受记忆写入暂停拦截；导出前 UI 明说明文警告与凭据边界（R6 已落地） |
| 遥测/行为分析/广告标识 | 不存在 | 不内置遥测与第三方分析 SDK，无开关因为不存在 |

- **清痕**：两档——`session` 只清对话痕迹；`all`（须显式确认）清记忆库、秘书数据、
  附件、API Key/token、连接配置、同步队列与未知未来键（原生 + localStorage 双面），
  报告三本账（清了什么/残差什么/回读验证结果），任一面无法证实清净时
  `verified=false` 明说，不假报。物理残差明说：闪存覆写不保证物理擦除；
  **已导出的备份文件在 App 外，清痕不清导出文件**（DOCUMENTS/分享目标/下载/云盘/剪贴板副本须自行删除；CACHE 兜底副本随卸载/系统清缓存消失，清痕不承诺删它）；模型提供方服务器日志、已同步到自部署主机的副本同样不在本机清痕范围。
  清痕代码已真接线并有对抗测试，**真机全清未验**。
- **私密模式 fail-closed**：见上「BYOK 聊天」；闸状态读不到就拒绝出站，不默认放行。
- **权限逐项用途**（逐项申请、拒绝有降级，不打包索要）：

| 权限 | 用途 | 拒绝后 |
|---|---|---|
| `INTERNET` | 连用户所选模型 API / 自部署主机 | 聊天与连接不可用，本地记忆照常 |
| `POST_NOTIFICATIONS` | 提醒到点弹通知 | 提醒仍保存，打开 App 显示到期，后台不叫你 |
| `SCHEDULE_EXACT_ALARM`（特殊权限，系统设置开） | 提醒准时响 | 非精确闹钟，可能迟到几分钟 |
| `RECEIVE_BOOT_COMPLETED` | 重启后恢复提醒闹钟 | 重启后打开一次 App 才恢复 |
| `ACCESS_COARSE/FINE_LOCATION` | 位置提醒围栏判断，不记轨迹 | 位置提醒不触发，时间提醒照常 |
| `ACCESS_BACKGROUND_LOCATION` | App 没打开时到达地点提醒（单独申请） | 只有打开 App 时检查位置 |
| 通知监听（特殊权限，系统设置开） | 通知汇总简报 | 无通知汇总，其余功能不受影响 |
| 麦克风/相机 | 语音速记走系统识别/相机委托；端侧语音对话（spike）开麦时真申请 `RECORD_AUDIO` + `MODIFY_AUDIO_SETTINGS`（通话音频/AEC），音频只在端侧推理不上传 | 拒绝后语音入口不可用，打字/分享照常 |

另：`allowBackup=false` + 备份/迁移规则排除记忆与凭据域；cleartext 仅放行
localhost，其余 http 端点在 JS 层警告明说（局域网 http 真机拦截见连接配置表）。

## 未验项与残差（明说）

以下事项在当前包 `2fb90501…` **未完成验证或未实现**，不得读作已交付（分数为 R17 分，四席达标、供应商单列 9.4；当前包模拟器全链+桥面已落地、真机仍悬）：

| 项 | 状态 |
|---|---|
| 真 BYOK key 聊天 | **当前包模拟器原包全链通、真机未验**（分账见顶部）：当前包 `2fb90501…` Pixel 6 AVD 真 key 发现 11 模型→保存→测试→真聊→记忆召回→杀进程重启记忆在、CORS 拦截 0 条（`report/emu-verify-r17-20261221.md`）；仅 MiniMax 国内+DeepSeek-Flash 一链，其余供应商真 key 未逐家验（供应商单列 9.4）；真机真聊未验（真机账仍悬，模拟器不冒充真机）。真 key 由用户自填，未索要、未硬编码 |
| 真主机联调（派单/任务/需要你/主机召回） | 未做。客户端 + mock server 验收完成，当前包 mock 主机桥面实证已落地（probe/tasks/dispatch/flush/tasks/recall bearer 全走原生桥，`report/emu-verify-r17-20261221.md`）；真 Workbench 联调未做，家里主机绑 `127.0.0.1:8765` 的可达卡点未解（见缺口 ②），LAN cleartext 拦截/Tailscale/https/配对扫码/真任务卡片进度未验 |
| 配对端点 `POST /api/pair`、同步端点 `POST /api/memories/sync`、推送唤醒 | **提案未实现**。App 遇 404 明说留队/引导手动兜底；同步游标未闭环 |
| 扫码配对 | 未接入（按钮置灰明说）；粘贴配对内容/手动填写是现行主路径 |
| 一键部署脚本 | 未发布。连接中心引导中的安装命令是占位假设，勿照抄执行 |
| 语音/拍照/分享/小组件/通知监听/地理围栏/精确闹钟/开机恢复 | 原生代码已写并注册，**真机全链路未验**（含权限弹窗、后台触达、锁屏通知） |
| Keystore 加密真落盘、清痕 scope=all 真机全清、私密模式真机出站 | 未真机验（模块 + 对抗测试已覆盖，缺真机证据） |
| embedding 真机延迟/耗电/发热 | 未测。本机数据（单条约 2.2 ms 原生 CPU、WASM 约 87 ms 中位）非真机；原生 ORT 插件是否值得换，触发条件（真机 WASM p50 >150 ms 或加载 >3 s）未判定 |
| 原生 Filesystem/Share 导出（DOCUMENTS / CACHE+Share） | 插件已补装并 cap sync 注册、APK 内插件清单与 dex 类已验，UI 路径 mock 测试覆盖；**真机导出未验**（Android 11+ DOCUMENTS 直写预计被分区存储拒、走 CACHE+Share 兜底，须真机确认分享落盘） |
| 当前包真机 UI 全链路 | 未完成。旧版曾上真机验过冷启动/记→召回/杀进程/飞行模式（`device-verify-20261221/`），不代表当前包；当前包 `2fb90501…` 模拟器原包全链+桥面已落地（`report/emu-verify-r17-20261221.md`，安全席底线满足），但 OnePlus 16 未装当前包，真机性能/耗电/embedding 延迟/厂商 WebView/边缘手势/键盘安全区未测，模拟器不冒充真机 |
| 签名存量 / debug 口径 | E4 能清项已清：debug 自用包 `debuggable=true` 显式、versionCode 按提交数递增（当前 23）、release 自用 signingConfig 落地（同证书、`debuggable=false`、无混淆，非分发签名）；keystore 仓外加密备份已登记（`~/workspace/user/super-agent-mobile-keystore-backup/`）+恢复演练 PASS（恢复件真打 debug 包验签过）；verify-apk 已进 `npm test` 默认链末环 `--require`（非 opt-in，缺包链红明说）。仍悬：手机旧包（`8a38516a…`）版本/导出 UI 未确认、真迁移未执行（确认前迁移不可执行、无导出 UI 不要卸载，红线见 docs）；用户侧离机托管未做。见 [`docs/apk-build.md`](docs/apk-build.md)「签名存量口径」 |
| R17 达标与单列未达 | 四席全达 9.5（体验 9.5 证据确认/工程 9.5/架构 9.5/安全 9.50 证据确认），供应商单列 9.4 未达（仅一链实测+9/13 家未逐家验+真机未装）；R17 新抓全 P3 记账随批修。真机完整账+E4 离机托管/旧包处置+真主机联调仍悬，见顶部残差清单 |
| 原生桥 HttpStream 信任边界 | 桥是任意 http/https URL 出站原语（任意 method/headers/body、响应全量可读、绕 CORS），桥本身无私密/代际闸，全靠 JS 调用方（llm/providers/settings/sync/connect 五处）与「WebView 无注入点」的受信本地代码前提；已登记后端契约四闸表「桥面口径」。R7 取消竞态/无界排队与 R8 桥边角四件已修（墓碑终态+会话随机 id、2MiB 队列界、并发 read 串行链、TOCTOU 复查闸、池 core=8，R9 复验闭环）；残差：取消复查后微秒窗明说不作硬保证、llm/settings/providers 整包读已改逐块帽（R9-1，R10 复验闭环；队列界是窗口界非总量界，总量帽在 JS 调用方）、scrub 超长 key 分段已闭（R9-2）、scrub 与模型 id 碎片线已对齐 ≥31（R10-2，R11 复评实证；西里尔同形字折叠 R11-3 已落地、R12 复评实证；希腊/切罗基同形字扩表 R12-2 已落地、R13 复评实证，亚美尼亚等其它文字同形字未折、枚举边界明说；NFKC 兼容字形（数学粗体/圈字）回显 R13-2 P3 已落地、R14 复评实证真闭；foldEchoChars ASCII 快路 R14 架构 P3 已落地、R15 复评实证真闭）、sync/connect body 逐块帽+timer 罩 body 全程已落地（R10-1，R11 复评闭环，readBodyCapped 外部消费者五处：llm/settings-config/sync/connect-http/connect-dispatch）；R11-1 llm SSE 解析事件总帽、R11-2 dispatch cards 留存有界（`raw` 移除+`CARD_CAP=1000`+`cards_dropped`）已落地、R12 复评实证真闭，真机时序未验；R12-1 llm/dispatch SSE 小 chunk 长行拼接已落地、R13 复评探针实证真闭（2MiB 长行 1KiB chunk 6.5s→6ms）：providers 单源 `SseLineBuffer`（parts+只扫新文本+几何合并）两解析器同源线性化，登记见后端契约 §4 M6 与 connect 契约 §0；raw 事件已收窄 ≤500 字符 preview、`cards_id_truncated` 计数明说（R12-2，R13 实证）；R13 新抓 P3 边角（恰帽行 CRLF 跨 chunk 误拒、constructor.prototype 原型污染口、冻结嵌套读炸）已落地、R14 复评实证真闭；R14 架构 P3（深冻结记忆/迭代遍历+只读视图抽件）已落地、R15 复评实证真闭 |
| sync/connect 已迁桥（R16 架构席销账） | M7 sync（flush/tasks/recall）与 M9 connect（probe/tasks/dispatch/pair）bearer 主路径默认走原生 HttpStream 桥，与 settings 测试连接同通道、不受主机 CORS 头约束，「测试通≠实际通」裂缝已消；注入 fetchImpl 优先，桥不可用（Web）诚实回落全局 fetch 且 `transport` 明说通道，飞书 session 次选因桥无 cookie jar 保留 WebView fetch 明说降级。逐块帽（2MiB）/timer 罩 body/私密闸（私密开零桥 start）/错误分类不回归：桥队列超限映射 oversize、3xx 原样 `http-3xx` 分类不跟随、凭据不跨源转发，对抗套件 `tests/sync-connect-bridge.test.mjs` 16 例（口径见后端契约四闸表「sync/connect 已迁桥」与 connect 契约）。**真主机联调与真机仍未做**，迁桥不等于已通，联调须单独验两面真链路 |
| E1 杀进程窗口 | discover 列表已落盘与私密 save/回滚写之间杀进程，重启可能「私密关+远程列表在盘」，回滚写覆盖不了进程死亡、无自动纠正；窗口毫秒级，真机时序未验。恢复靠重新保存模型配置/重开私密 |
| 导出明文警告 UI | R6 已落地：明文警告+「记进记忆原文的 key 除外」边界+私密导入边界明说+白名单导出/device_id 不外发；真机原生分享落盘未验 |
| 远程仓库 / iOS | 远程仓未建；iOS 未做（需 Mac + 开发者账号，后置） |
| 轻量代码工作台、轻量连接器（GitHub/日历只读） | 路线图 P4/P2，未实现；重活正解是连自部署主机，见 `docs/code-workbench-feasibility.md` |

## 仓库结构与文档索引

```
super-agent-mobile/
  src/
    app.js                 # 仅装配（<120 行守门）
    app/                   # 装配层：assembly/props/counts/update-router/stream-coalesce
    components/            # 前端组件（每件 js+css 一对）：app-shell/home/chat-stream/
                           #   message-bubble/composer/memory-panel/memory-item/
                           #   memory-health/tasks/settings/connect/secretary/
                           #   states/primitives（+ styles/ 主题 token 与 motion）
    modules/               # 后端模块 M1–M12 + errors 共享件：
                           #   storage/embedding/recall/governance/extraction/llm/
                           #   providers(供应商目录+模型自动发现)/
                           #   sync/security/connect(+connect/ 九子模块)/secretary
    memory.js llm.js api.js embed.js secretary.js   # 门面（签名冻结，组装模块）
    index.html style.css
  android/                 # Capacitor Android 工程；原生插件 SecureStore（SQLite+
                           #   Keystore）与 Secretary（提醒/捕获/小组件/通知监听）
  assets/                  # 双主题人物图
  models/                  # bge-small-zh 模型（不进 git，见构建节）
  tests/                   # 46 个 *.test.mjs + integration-e2e.mjs + dom-shim
  scripts/                 # build/dev/smoke/辅助真测/embedding 选型脚本
  docs/  report/           # 契约与路线图 / 评审与验收报告
```

| 文档 | 内容 | 状态 |
|---|---|---|
| [`docs/capability-roadmap-muse-benchmark.md`](docs/capability-roadmap-muse-benchmark.md) | 双层产品定位、部署三档、后端零特供、隐私原则 | 现行 |
| [`docs/design-principles.md`](docs/design-principles.md) | 设计原则：去面板化/简洁压缩/侧边栏/无滚动条、技能依据、暧昧定位与边界、体验评审真机路径清单 | 现行（v1.1 线 D） |
| [`docs/connect-contract.md`](docs/connect-contract.md) | M9 连接契约：状态机、配对协议（提案）、端点盘点、通用缺口四项 | 现行（v2） |
| [`docs/backend-modules-contract.md`](docs/backend-modules-contract.md) | 后端 M1–M12 模块契约、数据模型、治理与入境钳制口径 | 现行（v2） |
| [`docs/frontend-components-contract.md`](docs/frontend-components-contract.md) | 前端 C01–C16 组件契约、双主题 token、AB 截图验收 | 现行（v2） |
| [`docs/context-signals.md`](docs/context-signals.md) | 本地情境信号源（日历/短信/天气/位置）口径与隐私硬线 | 现行 |
| [`docs/apk-build.md`](docs/apk-build.md) | 本机离线工具链、APK 重打与从零复现 | 现行 |
| [`docs/embedding-selection.md`](docs/embedding-selection.md) | bge-small-zh 选型实测（36/20 集）与模型下载复现 | 实测有效；落地形态以本文与后端契约 M2 为准（WASM 推理，非原生 ORT 插件） |
| [`docs/code-workbench-feasibility.md`](docs/code-workbench-feasibility.md) | 手机代码工作台可行性（P4 轻量可选，重沙盒不产品化） | 结论有效，未实现 |
| [`docs/selection.md`](docs/selection.md) | Capacitor vs Tauri Mobile 选型 | 历史记录（结论已落地） |
| [`docs/api-contract.md`](docs/api-contract.md) | 早期接口契约 | 历史版，连接口径以 `connect-contract.md` 为准 |
| `report/review-r1/` … `report/review-r17/` | 双评审 R1–R17 四席报告（体验/工程/架构/可靠性安全，R17 含体验/安全两份证据确认） | 评审记录；R17 对象为评审基线 `d7ebfb5`（分数账见顶部），当前包模拟器全链+桥面已落地（`report/emu-verify-r17-20261221.md`），终局图文报告 `report/final-r17/index.html` |
| `report/integration-20261221/` | 真渲染 E2E 截图（双主题/记忆/秘书/连接） | 验收产物 |
| `device-verify-20261221/` | 旧版真机验收报告与截图 | 历史证据，不代表当前基线 |

## 开发约定

- **拆分**：前端拆组件（C01–C16）、后端拆模块（M1–M12），契约先行冻结，
  跨模块只经契约签名；门面签名不破坏前端。共享层单份（图标/基础件/状态体系/
  动画只许一份实现）、主题单写权、组件 DOM id 用 uid 生成——口径见前端契约 §8。
- **双评审门槛**：前端体验 + 工程、后端架构/状态机 + 可靠性/安全，两席独立评审、
  每席 ≥9.5 才算完工，实现者不自评；用户亲自给过是放行（waiver），不报达标。
  R17 分数账见顶部（四席全达 9.5 达标，供应商单列 9.4 未达；真机完整账仍悬）。
- **验收口径**：真机真数据真链路（记/查/纠正/忘掉、聊天流式、提醒触达、
  杀进程/飞行模式；增强层走完部署→配对→派重活→结果回 App）。模拟截图与
  CI 绿不算完成；未验项明说，阶段完成不冒充任务完成。
- **红线**：无真数据源优雅缺席或明说未接入，禁止假卡、假开关、假进度、假成功；
  错误显式分类，不静默吞错；凭据只进安全区，日志脱敏；不可信记忆永不直达 active。
- **合并跑测**：内层定向测试，全量门禁（`npm test` + E2E + APK 验签）攒到合并波
  一次跑完；门禁强度不降。
