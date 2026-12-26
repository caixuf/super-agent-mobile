# v1.6.22 装机验（2026-12-26）

- 打包：main e30d714（七形象72帧 + Seedream接线），SA_VERSION_CODE=88 SA_VERSION_NAME=1.6.22，APK 61,638,106B sha256 a6f5308f9938d43174bc5684578e1baaa5930053a4cff870f3ffdfe8e02a6ef8，包内 orbit 帧 504=7×72。
- 传输：scp 走 DERP 约1MB/6min 不可用，改 Muse 存储链接家里并行16分片下载 81s，sha256 对账一致。链接 2026-12-28 过期。
- adb：无线调试被系统更新关，用户重开后 mdns 自动发现 192.168.31.135，device 状态。
- 装机：install -r Success，versionCode 86→88、versionName 1.6.20→1.6.22，firstInstallTime 2026-12-21 23:42:55 不变（保数据，贴贴包未动）。
- 截图：shot-home.jpg 首页糖糖亲密度999；shot-interact.jpg 互动页「单图2.5D·当前装扮无多视角」——环绕帧仅默认装扮，当前装扮回落单图，界面明说。
- 未验（残差）：拖动环绕手感/帧率、部位命中、Seedream真生图（约¥0.12确认卡）、聊天OpenDesign eco真回。卡点：用户切抖音/Muse前台使用、随后锁屏，CDP 后台无响应；误抓截图已删。解锁并切默认装扮后补验。
- 未发 Release（公开仍 v1.6.2）。
