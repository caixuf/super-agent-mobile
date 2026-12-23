# v1.4.1 家里模拟器复测（2026-12-23 09:04–09:13 CST）

环境：家里 WSL Pixel 6 AVD（emulator-5554，boot_completed=1，1080×2400，x86_64，RAM 4GB，一直在跑）。
通路：Tailscale 隧道代理 SSH（CONNECT 助手）+ 家里 Windows 客户端 files.download 传包到 D:\glimmer-test\xiaotao-v141.apk，WSL /mnt/d 取包。
装包：sha256 871f12816052bde62c92fa8d01848147e877c87f41ee1b0270a7faa500a07471 与本地逐字一致；`adb install -r` Success；dumpsys versionCode=48 / versionName=1.4.1，firstInstall 2026-12-21 数据保留。
自动化：WebView CDP（adb forward 9222）真点击真填表 + adb 真 tap/长按，截图 20 张回仓 shots/（家里 D:\glimmer-test\emu141\ 同份）。

## 三修复复测

| 修复 | 结果 | 证据 |
|---|---|---|
| ① 本地模型页按钮巨型竖药丸 | **PASS** | shots/06-local-model.png 目视正常横药丸；CDP 量 rect（CSS px）：「开启离线兜底」127×46、「删除」127×46、「下载」67×46（v1.4.0 高约 160dp+，现 46） |
| ② 操控手机徽章停留自动刷新 | **PASS** | 停留在操控手机页，adb 系统层切换：关（enabled_accessibility_services 清空 + accessibility_enabled=0）→ 徽章 1.89s 变「未开启」（shots/10-phone-off-auto.png）；再开 → 1.37s 变「已开启」（shots/11-phone-on-auto.png）。全程未退出页面，2s 内双向都刷 |
| ③ 自升级超前文案 | **PASS** | shots/05-update-checked.png：当前版本 v1.4.1，真查 GitHub 后显示「你装的 v1.4.1 比 GitHub 最新版 v1.3.6 还新，不用升。」 |

## 能验的附加项

| 项 | 结果 | 证据 |
|---|---|---|
| 冷启动首页/我的/设置 | PASS | shots/01-home.png、02-my.png、03-settings.png，糖糖形象与历史数据都在 |
| 本地离线兜底开启 | PASS | shots/08-local-enabled.png：Gemma 3 1B 已下载·文件校验通过，点「开启离线兜底」→「离线兜底已开启 · 平时走云端大模型」+ toast |
| 断网本地生成 | **FAIL（模拟器必现原生崩溃）** | 飞行模式+关 Wi-Fi/数据后发消息，兜底路由正确触发（「云端连不上，先用手机本地小模型顶一下」），LocalLlm load gemma3-1b-qat-int4 后生成中进程崩：09:07:39 与 09:09:05 两次 APP CRASH(NATIVE)，Fatal signal 6 (SIGABRT) in tid local-llm-engin，backtrace 经 libndk_translation（x86_64 模拟器跑 arm64 原生库的转译层）；回复为空带「重试」（shots/14-after-crash-chat.png）。两次复现、非偶发。**真机 arm64 未验**，不能断言真机也崩；但模拟器上离线生成不可用。期间 LMK 因低内存杀过其他进程（模拟器 RAM 仅 4GB） |
| 操控真代操作（聊天全链） | 未验成（云端模型服务端错误） | 聊天发「替我打开系统设置看看」，模型只生成半句「好，替你打开系统设置看看～」后「（连接中断）模型服务暂时不可用（服务端错误）」，没弹确认卡、没打开设置（shots/17-phone-act.png）。当前云端端点为局域网模型服务，服务端错误非 App 操控层证据 |
| 操控真代操作（JS 工具层直调） | PASS（原语层） | CDP 调 `__xiaotaoPhoneControl.execute('phone_open_link',{link:'settings_display'})` → ok:true「已打开「显示设置」」；topResumedActivity=com.android.settings/.Settings$DisplaySettingsActivity（shots/18-settings-opened.png）；无障碍 snapshot 读到设置页节点（Display/Brightness/…）；审计有 open_link 显示设置 ok 记录。注：这是绕过模型与确认卡的工具层直调，只证明深链+无障碍读屏原语通，不等于聊天全链通 |
| 语音页打开 | PASS | shots/20-voice.png：麦钮打开「糖糖在听 · 按住下面的按钮，说句话试试 · 松开发送 · 上滑取消 · 按住说话」 |
| 语音按住说话 | **FAIL（模拟器原生崩溃）/ 真识别未验** | adb 真长按「按住说话」3s → 09:12:46 Fatal signal 11 (SIGSEGV) in tid voice-prepare，APP CRASH(NATIVE)，前台跌回上一 Activity（shots/21-voice-after-hold.png）；与 v1.4.0 08:53 同型崩溃。此时 RECORD_AUDIO granted=false，崩在权限弹窗出现之前。模拟器无麦，真识别/出声本就验不了，明说未验 |

## 缺陷清单（本轮新确认/仍在）

1. **本地离线生成在 x86_64 模拟器必现 SIGABRT 崩溃**（local-llm-engine 线程，ndk_translation 转译层），兜底路由对、生成崩。真机 arm64 必须实测才能定性是模拟器转译问题还是引擎本身问题。
2. **语音按住说话在模拟器必现 SIGSEGV 崩溃**（voice-prepare 线程，v1.4.0 已有同型记录，本轮复现），且崩在麦克风权限请求之前。真机待验。
3. 聊天操控全链被云端（局域网）模型服务端错误打断，确认卡→代操作全链本轮没验成（工具层原语已验通）。

## 未验

本地离线生成真机 arm64、语音真识别/出声（模拟器无麦）、聊天操控确认卡全链（模型服务端错误）、自升级真下载安装（需更高版 Release）、真机 AB。

## 现场恢复

飞行模式已关、Wi-Fi/数据已开（airplane_mode_on=0 复核）、无障碍服务保持开启、App 已拉回前台、版本 1.4.1/code48。未改代码、未发 Release。
