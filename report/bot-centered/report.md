# bot 为中心审计+修复（2026-12-22）

口径：`docs/bot-centered.md`。每形象一个 bot 实体，关系状态归 bot，
记忆底座与能力层共享，无会话中心概念。

## 审计结果

已 bot 为中心（未动）：聊天线程 `sa_chat_v1` v2 分线程、亲密度
`sa_intimacy_v1`、情绪 `sa_emotion_v1`、朋友圈署名/自动发闸/
庆祝与事件队列、吃醋事件（默认关）。记忆/工具/识图/语音/秘书
为共享底座，符合口径。

查出串账并已修（6 处）：

1. 相处模式全局一份 → `sa_intimacy_mode` v2 按 bot 分账，
   旧全局值迁移归当时当前 bot。
2. 自定义人设文本全局 → `personaTexts` 按 bot 分账，形象页切 bot
   输入框换她的那份。
3. 系统提示词覆盖全局 → v2 按 bot 分账，设置页明说只对当前形象。
4. 主动问候频率闸全局（她问候过挡另一位）→ 问候账按 bot；
   切 bot 时新 bot 按自己的账问候（闸内防刷）。
5. 主动发 lastChatAt/久未聊/退避/想念去重全局 → 按 bot；
   提醒等共享信号去重与每日上限/间隔保留全局（用户级防打扰）。
6. 朋友圈未读全局（角标「她发了 N 条」可能数的是别人）→
   未读/已读按 bot，角标只数当前 bot。

## 验证

- 新增 `tests/bot-centered.test.mjs` 7 条钉子全绿。
- 全量 `node --test tests/*.test.mjs`：1147 条，1146 pass / 0 fail
  （借 sam-integrate node_modules；本 worktree 无依赖时 7 个 DOM/pi
  文件因缺 pi-agent-core 无法加载，与本次改动无关）。
- `scripts/build.mjs` 通过；`scripts/smoke.mjs` FAIL 一项为既有
  问题：app.js 恰 120 行撞装配层 <120 线（HEAD 即如此，本次未动
  app.js）。未跑 e2e-gate/verify-apk，未真机验证。
- 截图（dist 真页面 CDP，种子：小桃暧昧档+本时段已问候+专属人设，
  澜姐助理档+未问候）：
  - `lanjie-greeting-own-account.png`：小桃问候过不挡澜姐主动问候卡。
  - `lanjie-mode-persona-own.png`：澜姐相处模式停在普通助理，
    不带走小桃暧昧档（探针 personaInput=""，专属人设不顶她）。
