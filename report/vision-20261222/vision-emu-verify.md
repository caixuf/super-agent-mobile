# 小桃 vision 模拟器验收（2026-12-22 上午）

## 包

- 正式构建 debug APK（基线 b4f0f73 + 当时未提交 vision 改动，dist 快照
  09:45 CST）：32,301,925 B，sha256
  `881a0e8142ebd4de5b8dbf12449cbbb19bd19374f4097d63c6b9b8ac678cd332`，
  versionCode 30 / versionName 1.1.0，包名 top.caixuf.superagent，
  debug 证书 `1089c560…bd2fe75`（apksigner 实测）。
  产物：`android/app/build/outputs/apk/debug/app-debug.apk`。
  构建口径：npm run build（models 软链 sam-avatar 补 embedding 模型）+
  cap sync + gradle-inprocess assembleDebug（build-apk-loop.sh 写死
  super-agent-mobile 路径，未用）。BUILD SUCCESSFUL 6m11s。
- **正式包未能传到家里 WSL**：zstd 补丁（基远端残包 sam-v11.apk，
  经核为本地 v1.1.0 包 28,096,123 B 精确前缀）4,228,779 B，
  sha256 `796741bc973ce84b1a96d29207599795830ba229853cb7753d718ce9ef405d6d`，
  本地往返还原 sha 一致；隧道上传多次断流（原 proxy_connect.py
  非阻塞 sendall 崩、并行 8 路全灭、rsync 续传到 1,966,080 B 后
  反复 server not responding），超过任务 25 分钟上限后放弃死等。
  远端残片 `~/sam-emu/vision-from-v11trunc19.patch.zst`（1,966,080 B）。
- 模拟器实际安装的是**模拟器专用重包**：以远端已有 sam-tool.apk
  （versionCode 28）为壳，仅替换 assets/public 下 JS/CSS/html 为
  vision dist（65 文件），zipalign + 同一 debug keystore 重签，
  25,884,580 B，sha256
  `f3dd51d7135f55fcd9ca06d6ac4124e7aafc352e7fb39f77782a5a26623456c7`，
  zstd 补丁 463,875 B 传家里还原 sha 一致后 `install -r -d` Success。
  原生层/图标/splash/图片资产为 tool 包旧件，**不冒充正式包**；
  vision 的 JS/CSS 逻辑与正式包同源同快照。

## 环境与占用

- 家里 WSL Pixel 6 AVD `sam`（emulator-5554），沿用在跑实例，
  未 pm clear（数据被 pi 线在 10:57 前后清过：验收时未填模型 API、
  0 条记忆，非我所清）。
- 多线抢模拟器实录：tool 线 09:36 收尾；proactive 线 10:43:22
  覆盖安装（versionCode 35）跑到 10:45；pi 线 10:57:43 覆盖
  （versionCode 34）跑到 11:06；我方 11:09:49 装回重包完成验收。

## 逐项结果（截图 emu/）

| 项 | 结果 | 证据 |
|---|---|---|
| 聊天页发图入口 | ✅ 图片钮在输入栏（＋ 与输入框之间），aria「发图片（相册或拍照）」 | 01-chat-image-entry.png |
| 点图片钮弹层 | ⚠️ DOM 打开（从相册选图/拍照两项，盲点坐标可达相册），但截图里弹层**不可见** | 02-attach-menu.png |
| 系统相册选图 | ✅ 真相册 Photo Picker 多选模式，点选测试图 + Add (1) 确认 | 02b-picker.png / 02c-picker-selected.png |
| 选图预览条 | ✅ 缩略图 + 「图片只存手机本地，发送时发给你配置的模型」；DOM chip 1 张 natural 900x620；⚠️ 删除 × 钮过大遮住大半缩略图；意图 chips 本快照无 | 03-preview.png / 03b-preview-caption.png |
| 发图气泡 | ✅ 气泡内图片 220x152 CSS px 完整展示 + 文案；⚠️ 「删除」钮为大号深色圆遮图片右下角 | 04-bubble.png |
| 回复 | 未配模型 API 时明说「图我收到了，存在手机本地了。识图要走你配置的视觉模型…」+ 脚注「图片已存手机本地，可在气泡里删除」；真模型识图未验（无 key 注入） | 05-reply.png |

## 缺陷（只报告，未改代码；均为 09:45 快照，源码 09:48–09:50 后
又有编辑，可能已修，须以最新源码复验）

1. attach 弹层 DOM 打开但视觉不可见（02 截图无弹层），用户只能盲点。
2. 预览条删除 × 钮尺寸过大，遮住大半缩略图（03）。
3. 气泡图片「删除」钮大号深色圆常驻遮图（04）。

## 未完成 / 残差

- 正式 APK 未传到家里、未在模拟器安装；重包验收不等于正式包验收。
- 真视觉模型识图回复未验（模拟器数据被清、未配 key；未注入任何 key）。
- 拍照入口未验；多图（≤4）未验；大图/HEIC 未验。
- 源码在构建后被 vision 线继续编辑（composer/message-bubble/
  vision/llm/chat-stream/security 等 09:48–09:50 CST，另 README/
  docs/vision.md），本验收对应 09:45 快照，最新版需重打复验。
- 截图前已抹 password 输入；截图无凭据。
