# R2 真机复验（进行中，卡锁屏）
- 2026-12-21 16:24-16:35 CST。手机 USB 连公司电脑 caixuf2，本机 VM adb 无设备；经 Tailscale SSH 公司 Windows(20247) + 公司 WSL 调 Windows adb.exe（公司机无 adb，临时下载 platform-tools 37.0.3 到 C:\tmp\pt-r2）。
- 设备 3B16AM004X700000 PYB110 Android17/SDK37，device 状态。
- APK sha256 b61a4f4d... 三处一致（本机/公司机副本），25,889,400 B；签名指纹 8A38516A... 与手机已装 v1 一致。
- adb install -r Success 6.7s；firstInstallTime 2026-12-21 15:04:19 保留，lastUpdateTime 16:30:32。未卸载未清数据。
- 冷启动 am start -W: LaunchState COLD TotalTime 578ms WaitTime 595ms（锁屏后启动，UI 未可见，需解锁后复测+截图）。
- 升级前 run-as: 无 databases 目录（v1 数据在 app_webview localStorage）。升级启动后 16:30 新建 databases/sa_secure_store.db 12288B + wal 115392B + shm 32768B；文件头 SQLite format 3 明文头（字段级 AES-256-GCM 设计，v 列 base64 密文）；WAL 内 sa_mem_v1 键名命中（grep -c 10 行），sa_llm/sa_sync/sa_theme 0。旧数据回迁已发生，内容完整性待解锁后 UI 核计数。
- 通知渠道 secretary_reminders 秘书提醒 importance=4 已建；App 通知权限 granted=false（importance NONE，未授权）。
- 小组件 provider SecretaryWidgetProvider 已注册 appwidget（min 46081x28161, updatePeriod 1800000ms）。
- SCHEDULE_EXACT_ALARM appop: No operations / Default mode default；POST_NOTIFICATIONS/定位均 granted=false。
- 分享入口 ShareCaptureActivity SEND text/plain + SEND/SEND_MULTIPLE image/* 已在 Activity Resolver Table。
- logcat: App pid 3610，error 级 0 条（-t 5000 全局 E 中 caixuf/superagent 命中 0），chromium ERROR/CONSOLE 无。
- 卡点: 手机安全锁屏 showing=true，wm dismiss-keyguard+上滑无效，屏幕已回 Dozing。UI 项（双主题截图/记忆链路/force-stop 后数据计数/清痕弹窗）待用户解锁并保持亮屏后继续。

## R3 新包装机试聊线（2026-12-21 17:01-17:14 CST，卡：手机未连 USB）
- 基线 027983f，APK 25,835,766 B，sha256 f3320182...24c67，本机实测一致。
- 经 Tailscale SSH 公司机 caixuf2（用户 20247）通；adb（C:\tmp\pt-r2\platform-tools）devices 为空，kill-server 重启后仍空。
- Windows PnP 现存设备无 VID_22D9/VID_18D1、无 Android/ADB/OnePlus 设备——手机当前没插在公司机 USB 上（不是锁屏问题，是物理未连接），17:06-17:14 轮询 7+ 次均无设备。
- 新包已预置公司机 C:\tmp\sa-mobile-027983f.apk，certutil SHA256=f3320182...24c67 与本机一致；手机插回后可直接 install -r（保留数据）。
- 未做：install/冷启动/双主题截图/记忆链路/force-stop 计数/清痕弹窗/设置选 MiniMax 国内填 key 试聊——全部等手机 USB 插回公司机+解锁亮屏+用户本人填 key。未清数据、未卸载、未动既有记忆/待办/设置。
