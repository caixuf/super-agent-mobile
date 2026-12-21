# 选型：Tauri Mobile vs Capacitor

结论：**Capacitor**。桌面端已有 Tauri 2 壳继续用，移动端独立仓用 Capacitor，两边共享的是后端 API 和设计语言，不是同一套壳。

| 维度 | Tauri 2 Mobile | Capacitor |
|---|---|---|
| 定位 | 桌面优先，移动 2024-10 随 v2 稳定，仍较新 | 移动优先，Ionic 团队，多年成熟 |
| 渲染 | 系统 WebView（Android Chromium / iOS WKWebView） | 同左 |
| 原生桥 | Rust 命令 + 插件 | JS 桥 + Kotlin/Swift 插件 |
| 插件生态 | 核心插件为主，移动端仍在补齐 | 推送/相机/生物识别/文件等最全 |
| 工具链 | Rust + Android SDK/NDK，编译慢、坑多 | Node + Android Studio，常规 Web 流程 |
| 桌面复用 | 与现有 Tauri 桌面同 Rust 核（加分） | 无（桌面已有 Tauri，不需要） |
| 我们的需求 | 只需聊天/任务/推送/语音，Rust 核用不上 | 插件全覆盖，事半功倍 |

事半功倍点：前端就是普通 Web（Vite/TS），设计稿 CSS 还原、真机截图 AB 迭代都走 Web 流程；原生能力缺什么装什么插件；后端复用 Workbench API，移动端不重写业务。

风险/未验：Android 真机（OnePlus 16）APK 未打（本机无 Android SDK）；推送需 FCM/厂商通道另接；iOS 需 Mac + 开发者账号，后置。
