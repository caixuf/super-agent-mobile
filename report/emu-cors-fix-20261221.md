# CORS 缺陷修复 + 模拟器原包复测（2026-12-21 18:27 CST）

新 APK：仓根 `super-agent-mobile-debug.apk`，25,892,867 B，
sha256 `129756ef81ce8e6bf1a720024ee2f23e5f7f0ce6ccd1af10324d161cc4b5097f`，
签名证书 `1089c560…` 对账通过。模拟器家里 WSL Pixel 6 AVD `sam`
（angle_indirect；swiftshader_indirect 下 qemu RenderThread segfault
两次，换 GPU 模式后稳定，与 App 代码无关）。

## 修复方案（两条路都做了，主次分明）

1. **原生流式桥（主通路，根治）**：自有 Capacitor 插件
   `HttpStream`（`android/.../HttpStreamPlugin.java`，
   HttpURLConnection 不跟重定向、分块 base64 事件回传）+
   JS 适配层 `src/modules/native-http.js`（fetch 形态：
   reader 分块/text/json/abort 取消原生）。llm 聊天、providers
   模型发现、设置页测试连接默认出站走原生桥，绕 WebView CORS。
   CapacitorHttp 官方通道评估后不用：`request()` 整包缓冲无
   流式、patch fetch 同样缓冲，启用丢流式增量与 idle 超时
   语义且全局 patch 所有 fetch。
2. **Bearer 单头（Web 兜底）**：`providers.js authHeaders`
   单一真相源——Anthropic 兼容默认 `Authorization: Bearer`
   （MiniMax cn/io 预检只放行 Authorization/Content-Type/Accept，
   实测 Bearer 对 deepseek-flash 列表/流式/最小消息均 200；
   DeepSeek Bearer 返回 402 余额=鉴权接受）；仅 Anthropic
   官方端点保留 x-api-key+anthropic-version+官方直连头。
   OpenAI/方舟预检连 Authorization 都不放行，只能靠原生桥。
3. 设置页 API 地址 hint 按协议对口（Anthropic 预设显示
   「Anthropic 协议地址」文案）。
4. 测试钉子：`tests/native-http.test.mjs`（authHeaders 头集合
   矩阵 + 原生桥适配/abort/error），llm/providers 既有头断言
   改 Bearer 口径。全量 538/540 过，2 红为 R6 在途 CSS 热区
   （dom-shared，connect/home.css 未提交改动，非本线；
   dom-r4o 单跑绿）。

## 原包复测逐项（无 CDP fetch 改写，`__corsPatch=false` 实证）

装机 `install -r` Success → pm clear → 启动 → CDP 仅做 UI
操作（点选/填 key，key 从家里 CCP 注入未打印）：

| 项 | 结果 |
|---|---|
| 原生桥在场 | ✅ `Capacitor.Plugins.HttpStream` 存在，native=true |
| 选 MiniMax 国内 + hint | ✅ base 自动填，hint 为 Anthropic 协议文案 |
| 填 key 自动发现 | ✅ 11 模型列表自动出现（DeepSeek-Flash 首位） |
| 选 DeepSeek-Flash + 保存 | ✅ 已接模型 DeepSeek-Flash |
| 测试连接 | ✅ 连接成功 · DeepSeek-Flash 可用 |
| 真聊天流式 | ✅「记住我喜欢冰美式」回复 + 已记住 1 条 |
| 记忆问答 | ✅「我喜欢喝什么？」答冰美式 |
| logcat CORS 拦截 | ✅ 0 条 |

截图：`cors-fix-shots/01-discovery.jpg`、`02-test-connection.jpg`、
`03-chat-memory.jpg`、`04-memory-recall.jpg`。

## 未验 / 残差

- 真机（OnePlus 16）未装此包复测；原生桥真机行为与模拟器
  同代码路径，但性能/耗电未测。
- Anthropic 官方/OpenAI/Kimi/方舟等未实测供应商的真 key
  连通（目录仍标未实测）；原生桥绕 CORS 已由 MiniMax 全链路
  证明，鉴权口径各家未逐家验。
- connect 主机同步出站仍走全局 fetch（局域网 Workbench
  CORS 风险未在本轮处理）。
- 工作区含 R6 打磨线未提交改动，本包由工作区构建；
  本线改动文件：native-http.js、HttpStreamPlugin.java、
  MainActivity 注册、providers/llm/settings/settings-provider
  接线、tests 三文件。未 commit，等集成收口。
