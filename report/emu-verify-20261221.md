# super-agent-mobile 模拟器验证（2026-12-21 17:55–18:00 CST）

APK：`~/workspace/builds/sam-dd8109c/super-agent-mobile-debug.apk`（25,884,934 B，sha256 9dc30b28…3755，预设版，供应商自动发现未并入此包）
模拟器：家里 WSL（i5-12600KF/23GB，KVM 加速），Android 14 / API 34 google_apis x86_64，Pixel 6 AVD `sam`，4 核/4GB，headless swiftshader。工具链装在家里 `~/sam-emu/`，模拟器保持运行可续测。
本机 VM 无 KVM/虚拟化标志且内存紧，未在本机硬跑。

## 逐项结果

| 项 | 结果 |
|---|---|
| 装机启动 | ✅ install Success，小桃粉白首页正常，本地语义记忆就绪 |
| 填 key | ✅ 设置页选「MiniMax 通道 · DeepSeek Flash」预设（base/model 自动预填），key 从家里 WSL CCP 配置经 WebView 调试注入，未打印/未进日志报告，保存后输入框不回显 |
| 测试连接（原包直测） | ❌ 连接失败「连不上」——真缺陷，见下 |
| 测试连接（CDP fetch 改写后） | ✅ 连接成功 deepseek-flash 可用，耗时 402ms |
| 真聊天 | ✅「记住我喜欢冰美式」→ 回复确认 +「已记住 1 条 · 存在手机本地」 |
| 记忆召回 | ✅「我喜欢喝什么？」→「冰美式」答对 |
| 双主题 | ✅ 小桃粉白 / 深空 Nova 切换正常，截图齐 |

## 真缺陷：Anthropic 协议被 CORS 拦截（真机同样会挂）

- logcat 实锤：`Access to fetch at 'https://api.minimax.cn/anthropic/v1/messages' from origin 'https://localhost' has been blocked by CORS policy: Request header field anthropic-version is not allowed by Access-Control-Allow-Headers in preflight response.`
- MiniMax 预检 allow-headers 含 `Authorization`，不含 `x-api-key`、`anthropic-version`。App 现在 Anthropic 协议用 `x-api-key` + `anthropic-version` 头裸 fetch（无 CapacitorHttp），WebView 里必被拦。
- 实测 `Authorization: Bearer <key>` 单头（无 anthropic-version）对 deepseek-flash 返回 200，响应模型名 DeepSeek-Flash。
- 修复建议（二选一，推荐前者）：① Anthropic 协议改 Bearer 头并去掉 anthropic-version（DeepSeek 官方 Anthropic 端点需同样核 CORS）；② 启用 CapacitorHttp 原生通道绕 CORS（流式需核插件支持）。修复后须重打 APK 在模拟器复测原包直连。
- 本次聊天/记忆验证是在 CDP 注入 fetch 改写（x-api-key→Bearer、删 anthropic-version）下完成的，证明连接/聊天/记忆其余链路全通，但不等于原包可用。

## 小问题

- 设置页 API 地址 hint 仍写「OpenAI 兼容地址，通常以 /v1 结尾」，选 Anthropic 预设时文案不对口。

## 未验

- 真机性能/耗电/embedding 延迟（模拟器测不了）；供应商自动发现（不在此包）；OpenAI 兼容协议真连；连接主机配对。

## 截图

- shots/01-home.png 首页（小桃，未填模型）
- shots/02-settings-connected.png 设置页已连接
- shots/03-chat-memory.png 对话记住+召回
- shots/04-nova-settings.png 深空 Nova 设置页（key 不回显、连接成功 402ms）
