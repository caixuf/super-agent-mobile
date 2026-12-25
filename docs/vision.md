# 多模态识图（P0-②，2026-12-22）

聊天发图 / 拍照 / 截图，BYOK 视觉模型直达。盘点依据：
`report/capability-inventory/index.html` 派单 2。

## 怎么用

- 输入栏图片钮 → 从相册选图（可多选）或拍照 → 预览条可移除 → 发送。
  一条消息最多 4 张；不打字直接发图默认问「看看这张图」。
- 图片先在手机本地压缩（长边 ≤1568px、jpeg），只存手机本地
  （`sa_vision_images_v1`，上限 60 张 / 约 6MB dataURL，超帽淘汰最旧），
  气泡里可点「删除」彻底删本地图。
- 发送时图片经原生流式桥直达用户自己配置的模型供应商，App 不经手
  任何中转。私密模式同聊天口径：未设本地端点拒绝出站。
- 识图结果进**记忆候选**（来源标「识图」），不走自动记住：图片内容
  是模型转述、可能看错，用户在记忆面板确认后才生效进召回。

## 供应商 vision 能力

目录 16 家全标 `vision`（`src/modules/providers.js`），
`visionSupport(providerId, model)` 三档：

| 档 | 含义 | 行为 |
|---|---|---|
| `true` | 已真 key 探活或官方明示 | 直接发 |
| `'unknown'` | 未实测 | 可试发，界面/文档明说未实测，失败人话回执 |
| `false` | 已知纯文本模型（如 embedding） | 不发，人话明说换视觉模型 |

真 key 探活（2026-12-22，家里 WSL CCP 的 MiniMax key，key 未打印
未落盘）：MiniMax 国内 Anthropic 端点 `POST /anthropic/v1/messages`
带 `image` base64 块，测试图（红正方形+蓝圆形+文字
VISION-PROBE-42，1024×640 jpeg）：

| 模型 | 结果 | 耗时 |
|---|---|---|
| MiniMax-M3.1-Flash | 200，准确识出形状/颜色/文字 | 3.0s |
| MiniMax-M4 | 200，准确 | 1.8s |
| deepseek-flash（MiniMax 通道） | 200，准确 | 1.8s |

其余供应商未逐家真 key 实测，目录 note 明说。

## 协议转换（llm.js）

内部 canonical part `{type:'image', mediaType, data}`（base64 本体）：

- Anthropic：`{type:'image', source:{type:'base64', media_type, data}}`
- OpenAI：`{type:'image_url', image_url:{url:'data:<media>;base64,...'}}`

校验：只收 jpeg/png/webp/gif，单图 base64 ≤4M 字符，一条消息 ≤4 张，
非法/超量在发请求前明说拒绝。历史轮次只带文本（当前轮带图），
省 token 不重复发图。

## 未验 / 残差

- 真机相册/拍照全链未验（模拟器截图见 `report/vision-20261222/`）。
- 其余 13 家供应商识图未逐家真 key 实测（目录标 unknown）。
- HEIC 原图在 WebView 解码失败时回落原图发送，供应商可能拒收，
  错误人话回执兜底。
