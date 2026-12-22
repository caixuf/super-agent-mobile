# 她的朋友圈

只属于你们两个人的动态流（2026-12-22 落地，分支 `feat/moments`，
基线 `feat/sao-polish`）。设计稿：`report/moments-design/design.md`。

## 功能

- 入口：左侧抽屉「她的朋友圈」/「我的」菜单 / hash `#/moments`（二级屏）。
- 她发动态：日常/心情/想念/庆祝四类，配当前形象图；文案走 BYOK
  大模型按人设+情绪+场景现生成（line-gen，2026-12-22 模板干掉），
  本地文案池仅离线/失败兜底并标「离线兜底文案」明说。
- 触发：自动（每天至多 1 条、距上条 ≥8h、23:00–07:00 不发、开关可关，
  开 App/回前台/进朋友圈屏时检查）；「让她发一条」按钮；
  聊天「发条朋友圈 / 发条朋友圈庆祝一下 / 发条朋友圈：正文」。
- 互动：点赞（亲密度 +1，每条只计一次，取消不扣）、评论（她即时
  回复，亲密度 +2/条、每日封顶 6 防刷）、删除（确认后删）。
- 亲密度升级自动记 pending 庆祝动态，频率闸满顺延补发不丢。
- 手动/聊天触发每天至多 5 条、距上条 ≥1 分钟；闸住人话明说不假成功。

## 私密与存储

- 私密模式：不发新动态、她不回评论；已有动态可看可删。
- 存储：localStorage `sa_moments_v1`（动态+评论+点赞+配置），上限
  100 条滚动淘汰；只存本地不出手机；清痕 scope=all 全清
  （`ALL_LOCAL_KEYS` 已登记 + 装配层内存失效）。
- 亲密度加分经装配层落 `persona.js` 单源，本模块不直写。

## 代码

- `src/modules/moments.js`：纯逻辑（文案池/频率闸/私密闸/互动/存储），
  注入 storage/now/onGain，Node 可测。
- `src/components/moments.js` + `moments.css`：封面+去面板化时间流，
  token 单源无 hex。
- `src/modules/chat-tools.js`：`post_moment` 白名单工具（误触发防护同源）。
- 测试：`tests/moments.test.mjs`（12 例）；真渲染截图
  `report/moments-design/shots/`（`shoot.mjs app` 复现）。

## 残差

- 文案大模型生成已落地（line-gen 全 App 台词层：动态/评论/问候/
  主动通知/微台词预生成缓存）；兜底文案带 source 明说。
- 配图用形象图，不额外生图；九宫格/视频动态未做。
- 未合 main：与 tool-layer/pi/emotion/sao 分支在 assembly/props/
  chat-tools 有冲突面，合并波对账。
- 真机未验（真渲染截图替代，不冒充真机）。
