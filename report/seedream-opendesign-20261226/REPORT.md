# OpenDesign Seedream 生图便宜档接入 + 便宜云 TTS 调研（2026-12-26）

背景：MiniMax 欠费生图/云朗读断档，用户拍板接 OpenDesign 中国站
Seedream 便宜档，禁 pro/旗舰默认；Kokoro 判太垃圾，调研便宜云 TTS
替代（只调研不注册不花钱）。

## Seedream 接入（已落地代码+mock 验）

- 供应商目录 `opendesign-cn` imageGen 改 supported：模型钉死
  `seedream-5.0-flash`（便宜档，不走 5.0-pro/5.5），adapter=seedream，
  预估 ¥0.12/张（1K；公开口径 flash 约 $0.0171/张折算，实际以
  OpenDesign 账单为准，确认卡明示预估）。
- 接口：OpenAI Images 形态 POST {base}/images/generations
  （base=https://api.opendesign.cn/v1）；文生图与参考图锁脸同接口，
  参考图走 `image` 数组（Seedream 原生口径，flash 上限 10 张，
  本模块沿用 16 上限校验、超限上游拒绝人话）；size 钉 1K 控费；
  response_format=url 后立即下载转 dataURL 落本地，下载不带 key。
- 费用确认卡先行不变：chat-tools 确认闸与 avatar-picker 费用条
  改按当前供应商单价估算（estimate(count,cfg)），OpenDesign 约
  ¥0.12/张、MiniMax 约 ¥0.143/张各算各的。
- 失败人话降级：401/402/429/404/5xx/超时分类沿用，文案按供应商
  点名（402 指 OpenDesign 后台充值）；零自动重试防重复扣费。
- 设置切回 MiniMax：供应商选择不变，当前选谁生图走谁；聊天切
  不支持生图的模型时从已保存档案找支持生图的 key（MiniMax/
  OpenDesign 均可）。朋友圈场景生图走当前 cfg，OpenDesign 当前
  模型下自动可用。
- 测试：tests/image-gen.test.mjs 新增 2 条（能力/费用/请求形态/
  参考图/下载不带 key/402 人话），定向 13/13；全量 npm test 见终局账。

## 残差（明说）

- 真生成试点未跑：OpenDesign key 只在手机本地，手机不在家里网内，
  装机真生成待手机回网；接口形态据公开文档（OpenAI Images +
  Seedream image 数组）与 2026-12-25 真 key 清单实测，未真扣费验证。
  若中国站网关 edits 需 multipart 或字段不同，真机首跑报错人话可见，
  再按上游原因调整。
- 单价为公开口径折算预估，中国站套餐实际扣额度口径未核控制台。

## 便宜云 TTS 调研（替代 Kokoro，只调研）

用户量级：陪聊朗读约每日数千字、每月约 10 万字内。

| 候选 | 价格（公开口径） | 月 10 万字 | 接入成本 | 备注 |
|---|---|---|---|---|
| MOSS-TTS-2.0-Pro-Preview（模思） | ¥0.2/万字 | 约 ¥2 | 新注册+key，API 形态待核 | 2026-12 预览版，盲听第一档；正式版未发 |
| 阿里百炼 Qwen-Audio-3.1-TTS-Flash | 约 ¥0.2/万字（官方微博口径） | 约 ¥2 | 百炼 key（与 Token Plan 不通用） | 按 Token 计费口径需核 |
| 火山引擎豆包语音 TTS | 约 ¥1.3/千字（第三方汇总） | 约 ¥130 | 方舟/豆包语音开通+实名 | 音质稳、中文强，贵一档 |
| 阿里云语音合成（精品音色另计） | 约 ¥2/万字 | 约 ¥20 | 阿里云开通 | 老牌稳定 |
| OpenAI gpt-4o-mini-tts | 约 $0.015/分钟 | 约 $10+ | 海外支付 | 语气可指令控制，中文一般 |
| MiniMax 云 TTS（现状） | Token Plan 额度内 | 欠费断档 | 已接 | 充值恢复即回，音色已调好 |

建议：先等 MiniMax 充值恢复（零接入成本、音色现成）；若长期替代，
MOSS 或百炼 Qwen-Audio Flash 二选一试点（月成本约 ¥2 量级），
需用户点头注册/开通后接 cloud-tts 同形态适配。OpenDesign 清单
无 TTS 模型（2026-12-25 实测 35 个无语音），不能复用其 key 朗读。
价格为公开汇总口径，未逐家核官方定价页，签约/开通前以官网为准。
