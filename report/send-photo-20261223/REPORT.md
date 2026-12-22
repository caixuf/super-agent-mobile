# 她发照片（边角补齐线1，2026-12-23）

缺陷：真机聊天说「发一张照片」，她回「拍不了发不了」。根因：本地指令
chat-tools 没有发照片工具，消息落到模型口头拒绝；生图适配器
（MiniMax H3-Image）与气泡图片渲染都已在，缺中间链路。

## 改动

- `src/modules/chat-tools.js`：新白名单工具 `send_photo {scene?, count≤4}`。
  解析：发一张照片/发张自拍给我/你发你的照片给我看看/能发一张照片吗/
  发一张穿红裙的照片/发张照片，在海边/给我看看你的照片；否定、疑问、
  引用、假设、过去叙述、朋友圈、我的照片不触发（误触发防护同源扩展）。
  执行：费用确认闸（¥0.143/张明示）→ 当前形象参考图 + 人设身份
  prompt（同一张脸）→ 生图 3:4 → 图片 dataUrl 随回执返回；不支持/
  失败人话明说原因与是否可能已扣费，不回「拍不了」。
- `src/app/assembly.js`：生图 cfg 选源——当前聊天模型不支持生图
  （如本地 glimmer）时从已保存模型档案找 MiniMax 国内 key；私密模式
  fail-closed 不变。参考图：当前形象（生成图 dataUrl 直用，预设
  assets 图 fetch 转码缓存）。确认弹窗专属文案（走 MiniMax、费用、
  只存本地）。回执契约扩展 `{text, images}`。
- `src/components/chat-stream.js`：带图回执落本地图片仓
  （visionStore，与用户发图同仓可删），助理气泡真显图；存不进明说。
- `src/modules/persona.js`：PERSONAS 补导出 identity——此前
  moments scenePrompt 一直拼出「undefined，名字…」，顺带修好。
- `src/modules/system-prompt.js`：工具行加发照片，明说不许回
  「拍不了/发不了」。
- `tests/send-photo.test.mjs` 新增 8 测；`tests/chat-tools.test.mjs`
  白名单清单同步。

## 验证

- 全量 `node --test tests/*.test.mjs`：1214 测，1213 pass / 1 skip / 0 fail
  （基线 1206 + 新增 8）。
- `scripts/smoke.mjs` PASS；`scripts/e2e-gate.mjs` PASS（Chromium
  真渲染七屏+热区）。
- Chromium 真渲染全链路（dist 真 App，种假 MiniMax 配置，拦截
  `/v1/images/edits` 返回预设图 b64 冒充生成结果——真 key 生图
  未在此环境调用）：输入「发一张照片」→ 确认弹窗费用明示
  （shots/01-confirm-cost.png）→ 确认 → 请求实证 model=
  MiniMax-H3-Image、area=1K、aspect=3:4、参考图 1 张、prompt
  含人设身份+同一张脸 → 气泡出图+回执费用明示
  （shots/02-photo-in-chat.png）。

## 残差

- 真 MiniMax key 生图未验（本环境无用户 key；edits 通道此前仅
  mock 覆盖，generations 2026-12-21 已真探活）。真机/模拟器装包
  后说「发一张照片」即是终验。
- 未打包发版（按任务口径只本地 commit）；模拟器未装新包，
  Chromium 真渲染替代。
- 「再来一张」无上下文不触发（防误发）；说「再发一张照片」可。
