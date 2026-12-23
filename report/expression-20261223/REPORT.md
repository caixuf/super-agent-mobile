# 小表情吸收（muse-talk 机制）2026-12-23

用户拍板「不错不错，这些小表情好好学习」。上游
nyosegawa/muse-talk Apache-2.0，静态审查后只学机制重写：
未抄代码/素材/日语语音栈，未进 muse-talk-body 不透明
`body.data`。出处已记 THIRD_PARTY_NOTICES.md。

## 落地三件

| 件 | 实现 |
|---|---|
| 逐句情绪段 | `src/modules/expression.js` 十情绪（neutral/happy/laugh/shy/surprised/sad/angry/thinking/troubled/sleepy）；本地按句分类，强线索才切、无线索 neutral 克制不夸张；不让模型输出标签污染拟人短句/历史/朗读 |
| 表情交叉淡入 | 舞台新增六小表情状态（laugh/surprised/sad/angry/troubled/sleepy）动作+腮红+光晕；`speaking` 叠加层与 state 正交，逐句表情时声波律动不被盖；`statesSrc` 图集全量预加载+双图层交叉淡化（已有机制补预加载） |
| 时间场景 | 首页光晕昼（6–16）/黄昏（16–19）/夜（其余）随真实时间切；日期旁小钮循环手动覆盖（跟随→白天→黄昏→夜里）存本地 `sa_scene_override_v1` |

接线：聊天流式每句情绪变了才切脸（定稿末句再对一次）；
TTS 朗读逐句回调切脸（voice-facade onSegment）；首页大图与
顶栏小图同吃 store `avatarExpression` 一账；表情 ttl 2.6s
过期回落不常驻。

## 验证

- 新增 `tests/expression.test.mjs` 8 钉子（分类克制/合并钳制/
  derive 优先级/舞台叠加+预加载/场景边界/覆盖存取）。
- 全量 **1467/1467 + smoke + e2e-gate PASS**（含七屏热区
  ≥44px 真渲染量测；场景钮首版宽 41.4px 被量测抓出已修）。
- 真渲染截图 `home-scene.png`（e2e 首页，日期旁「· 白天」）。

## 残差明说

1. **逐情绪立绘资产未备**：八形象暂无十表情图集（生图额度
   2026-12-23 已耗光），当前靠动作/腮红/光晕区分小表情；
   资产到位后喂 `statesSrc` 即真换脸交叉淡入，不改逻辑。
   建议后续用形象固定化管线逐形象批量生成九表情。
2. 分类是本地启发式，不是模型自报情绪；漏切/误切靠强线索
   词表克制，真机聊天样本待用户摸一圈反馈再调词表。
3. 未打包未发 Release（随下一版走，9.0 口径不变）；真机
   表情手感/场景夜里观感待验。
