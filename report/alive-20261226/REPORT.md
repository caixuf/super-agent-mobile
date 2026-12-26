# 活起来主动陪伴 v1.6.24（2026-12-26，用户拍板进化方向）

设计要点：现有 proactive/greeting 闸门已完整（频率/静默/上限/可关），
缺口不在「发不发」在「像不像活人」——记得昨天、心情有起伏、
她有自己的日子。本轮只补事实层，台词仍全走 BYOK 大模型，
模板仅离线兜底（source 明说口径不变），不新增打扰通道。

## 落地（main 3009346，src/modules/alive.js 新模块）

1. 主动找人升级：未完话题钩子（aliveHook）优先于普通记忆钩子
   接入 assembly recentHook——承诺/没做完/情绪挂账/计划四类，
   同条不连带两次，敏感/纯指令过滤；频率上限/静默/可关仍归
   greeting+proactive 既有闸。
2. 记得昨天：openThreadsFrom 捞近 7 天挂账（了结话销账），
   聊天注入 openThreadGuidance（跨天/久别才回扣，热聊不插话，
   禁连环追问施压）；主动开口钩子带「昨天他说过…」。
3. 情绪起伏：dailyMoodFor 每日心情基线（同人同天确定性、
   天天人人不一样，愉悦±0.2/唤醒±0.18 克制范围），情绪引擎
   PAD 向当日基线衰减；能量档（低/中/高）进聊天指导决定
   话密度，蔫的日子短句慢回，不永远亢奋。
4. 生活轨迹：lifeNowFor 八形象结构化作息（与档案 schedule
   同口径，夜魅夜班/暖姐三班倒等），首页 hero 下一行
   「她正在… · 今天…」；aliveFacts（此刻生活+今日心情）
   喂 greeting/proactive 生成事实。

## 验证

- 新增 tests/alive.test.mjs 7 条；emotion 旧基线断言按新行为更新。
- npm test 全量 PASS（单测+smoke+e2e-gate 17 步+verify-apk），exit 0。
- 循环导入实锤并断环：alive 不 import line-gen（line-gen→
  plugin-pack→proactive→alive），本地轻量质量过滤。
- v1.6.24/code90 APK 61,645,280B sha256 4fd4fb51…，
  aapt2 核 versionCode90/versionName1.6.24，orbit 帧 504，
  新代码（没聊完指导文）在包内实证。

## 残差明说

- 真机未装未验：手机不在家。回家覆盖装后验：首页生活动态行、
  跨天回扣真聊、主动开口带未完话题、蔫/有劲两档语气。
- 真模型样本未跑（OpenDesign key 只在手机本地，MiniMax 欠费）。
- 未发 Release（公开仍 v1.6.2），手机现装 v1.6.22，
  v1.6.23 台词包被本包取代一并装。
- 三席 8.6/8.5/8.5 未达 9.0 不变，本轮未复评不预支分数。
