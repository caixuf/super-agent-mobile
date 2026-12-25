# 小桃 App 真机能力闭环取证（2026-12-25 13:41–13:52 CST）

只取证不改代码。驱动方式：公司 Windows SSH → adb forward WebView devtools → CDP 只驱动 composer/路由；
只读自己新发测试消息的回执与落库元数据，未读存量聊天（气泡只计数，基线 73 条），未截图，未装包/卸载。

## 环境（实测）

| 项 | 值 |
|---|---|
| 设备 | OnePlus 16，adb `device` 在线（公司电脑 USB） |
| App | top.caixuf.superagent v1.6.3 / code69，lastUpdate 2026-12-25 13:34:57，firstInstall 2026-12-21（保数据） |
| 当前形象 | 糖糖 |
| 权限 | POST_NOTIFICATIONS granted；SCHEDULE_EXACT_ALARM appop allow；插件 capabilities exactAlarm=true，permissionStatus 全 granted |
| standby bucket | 10（ACTIVE）；不在 deviceidle 电池白名单 |
| 落库 | 原生 SecureStore 加密键 `sa_secretary_v1`（不在 localStorage）；基线 reminders=0，bytes=31150 |

## 闭环 1：带时间提醒「2分钟后提醒我喝水」13:43:23 发

| 步 | 结果 | 证据 |
|---|---|---|
| 回执 | ✅ 约 2s，人话且时间准 | 「记好了，12/25 13:45 提醒你『喝水』」类回执（糖糖口吻） |
| 落库 | ✅ | reminders 0→1，status=scheduled，source=chat，created 13:43:25.405，nextFire 13:45:25.401（+120.0s），rule once at=1798177525401 |
| 原生闹钟挂载 | ✅ | dumpsys alarm：RTC_WAKEUP，origWhen=1798177525401 与 nextFire 毫秒一致，action secretary.FIRE → ReminderReceiver |
| 到点触发（后台） | ❌ 未弹通知 | 13:44 App 被切后台；13:45:25 到点后无 NotificationRecord；闹钟 whenElapsed 被系统 +259200000ms（恰好 3 天）推迟，windowLength=89942（非精确窗口） |
| 回前台对账 | ⚠️ 状态推进、无聊天气泡 | 13:48 拉前台 onForeground tick → status=due，pendingDelivery=true；聊天无新气泡（deliveries 无消费方，tick 返回值被丢弃）；秘书页显示「喝水 · 已逾期」（需要你区 + 事项区） |

## 闭环 2（复现）：「1分钟后提醒我站起来活动」13:49:04 发，全程前台

- 回执 ✅ 约 2s，时间准（13:50）；落库 ✅ reminders=2，nextFire 13:50:05.903。
- 闹钟 ✅ 挂载（origWhen 一致），windowLength=44952。
- 到点 ❌ 同样无通知，whenElapsed 同样被 +259200000ms 推迟（13:50:32 实测）。
- 13:51:23 回前台 tick 后两条均 status=due + pendingDelivery=true。

判定：JS 层真落库、真挂原生闹钟（非假回执）；但本机 ColorOS 对该 App 的闹钟做 3 天级 deferral
（exactAlarm=true 仍出现非零 windowLength + 整 3 天推迟，App 不在电池白名单），到点通知这一环真机不成立。
回执未带任何降级提示（chat-tools 只在 in-app-only 时加注，native-inexact 的 warning 被吞）。

## 闭环 3：缺时间「提醒我喝水」13:51:35 发

- 回执 ✅ 追问且明说没设上：「补个时间我就设，『喝水』几点呀？还没设上呢。」
- 落库 ✅ 零新增：reminders 仍 2，存储 bytes 不变（32521）。

## 结论（给能力席）

| 环节 | 真机成立？ |
|---|---|
| 意图解析（相对时间/缺时间追问） | ✅ 3/3 |
| 工具落库（SecureStore sa_secretary_v1） | ✅ 2/2，字段完整 |
| 原生闹钟挂载 | ✅ 2/2，origWhen 毫秒对齐 |
| 到点通知触发 | ❌ 0/2（OEM 3 天 deferral，非 JS 假报） |
| 到期 in-app 呈现 | ⚠️ 秘书页已逾期可见；聊天无到期气泡；前台常驻无周期 tick，靠回前台对账 |
| 回执诚实性 | ⚠️ 落库属实，但未提示闹钟可能被系统推迟 |

与上一轮「假回执 7/8、落库触发 0/8」（绕 App 模型直出）不同：App 路径落库 2/2 真成立，
断点在系统闹钟触发层 + 到期呈现层，不在工具执行层。

## 残差 / 遗留

1. 两条测试提醒（喝水/站起来活动）留在秘书页「已逾期」，待用户点完成清理；缺时间追问的 pending 状态 10 分钟内过期。
2. 修复方向（未做）：引导进电池白名单/自启动、回执透传 native-inexact warning、到期聊天气泡消费 deliveries、前台周期 tick。
3. 测试期间用户本人在手机上并发使用 App（切后台/聊天），第二条已在前台复现 deferral，排除纯后台因素。
4. trace.log 为原始轮询日志（已剔除并发用户消息行）；drive.py/cdp.py 为驱动脚本。
