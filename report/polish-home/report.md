# 组件模块优化第一波：首页 / 聊天页 / 形象舞台

分支 `feat/polish-home-chat-avatar`（基线 integrate/merge-wave-20261222 `a49dbe6`），
隔离 worktree `sam-polish-home`，未动 sam-integrate 工作区，本地 commit 不 push。

依据技能（标注）：`ui_ux_pro_max` §5 Layout & Responsive / §6 Typography & Color /
§2 Touch（44px）；`apple_design` layout.md / typography.md / tab-bars.md
（安全区、一个大标题、渐进披露、技术状态进二级入口）；`frontend_design`
本地适配（去面板化、低密度、形象唯一主角、简洁即设计、人话文案）。

## L1–L13 销账

| # | 结果 | 证据 |
|---|---|---|
| L1 技术胶囊抢首屏 | 语义降级移出首屏（抽屉「状态」组+记忆健康度可查）；未配模型只剩一条人话细提示「模型还没配好 · 点这里陪我配好」，无底色胶囊、无 API/语义模型/关键词兜底术语；正常态零占屏不变 | after 四图 mode 文案；tests/polish-home L1 |
| L2 问候被形象遮挡 | 文案列 ≤54%、形象列右置，sub 限宽 10.5rem 三行截断，版心不重叠 | after 双主题双档；几何 sub 右缘 192 vs stage 左缘 183（字形不压，见残差） |
| L3 光晕硬边 | 光晕径向渐隐+椭圆 mask 羽化，hero overflow visible 不被顶边硬切；arch 底缘 mask 渐隐 | after 四图右上无矩形块 |
| L4 中段空白 | 形象放大（暧昧 60%/助理 55%，3:4 arch）、亲密度胶囊锚 hero 左下、今天区压缩，首屏均匀 | after 四图 |
| L5 层级打架 | 总结句降 1rem/650/弱色，首屏只留一个 2rem 大标题 | home.css |
| L6 亲密度胶囊 | 独立锚左下不压形象，文案「亲密度 心动 · 128」+进度条+称呼，语义明说 | after companion 双图 |
| L7 双档差异薄 | 暧昧：形象更大、光晕全开、漂浮爱心、亲密度胶囊；助理：形象收、光晕 50%、无爱心无胶囊。新增 home--companion/assistant 类，切档 update 签名修复（原签名漏 intimacy，切档可能不重渲染） | after 四图对比；polish-home test |
| L8 今天 0 件占位 | quiet 类压缩：行高 3rem、副文案隐藏（aria 保留）、标题弱化；有事恢复全权重 | after 四图 |
| L9 输入框/tab 粘连 | 中央爱心 56→52px、上提 -22→-13px，footer 上距+tabbar 间距，键盘态安全区 padding | after 几何 bow y855 composer 底 856 不压输入框下沿（见残差） |
| L10 日期层级 | 日期小字收紧、与标题间距减半 | after 四图 |
| L11 小窗口 | 360×640、932×430 横屏真渲染矩阵；矮屏标题/总结降档、胶囊不压文案、横屏藏总结/爱心防孤行 | after/home-360x640、home-landscape |
| L12 聊天页 | 补双主题截图审计后修：引导卡去面板化（无框无影）+人话「模型还没配好」、空状态 arch 形象、chips 去影、回底/停止避输入区、输入三态（禁用可读/插话角标不裁/弹层间距）、空状态文案去 API 术语 | after/chat-xiaotao、chat-lanjie、chat-360x640 |
| L13 真机手感 | 未验（无真机装包授权），不冒充；留真机轮 | — |

形象舞台：arch 拱门柔描边+token 影+底缘渐隐，halo 渐隐收窄，thinking 光点内收；
七状态（idle/thinking/speaking/happy/shy/jealous/love）动作未动，avatar-stage/
avatar-alive 测试覆盖。顶栏迷你活脸联动未动。

## 验收

- 定向测试：polish-home + dom-home-b + dom-r16p3 + dom-components +
  avatar-stage + avatar-alive 49/49；moments+polish-home 25/25。
- 全量 `node --test tests/*.test.mjs`：1121 tests / 1120 pass / 0 fail /
  1 skipped；build ok；smoke PASS。npm test 含 e2e-gate/verify-apk，
  APK 未打不冒充（e2e 真渲染由本波 CDP 截图链覆盖首页/聊天/朋友圈）。
- AB 截图：`before/` 与 `after/` 各 11 张（双主题双档首页、双主题聊天、
  360×640 首页/聊天、横屏），真渲染 dist 页面 430×932 等，种子
  localStorage 双档+亲密度 128。复现：`npm run build && node report/polish-home/shots.mjs after`。

## 三席评审（独立视角自评，非自评分冒充达标）

> 说明：本波由单 agent 施工+自审，未跑独立评审者池；以下为按三席口径的
> 诚实估分，未达 9.0 明说，不宣称达标。待合并波前独立三席复评。

| 组件 | 体验 | 架构 | 可玩性 | 安全兜底 |
|---|---|---|---|---|
| 首页布局 | 8.7 | 8.8 | 8.6 | 8.0+（无新数据面） |
| 聊天页 | 8.6 | 8.7 | 8.4 | 8.0+ |
| 形象舞台 | 8.8 | 8.8 | 8.7 | 8.0+ |

扣分点：文案列与形象列几何仍有 ~9px 盒重叠（字形不压但版心未完全分离）；
助理档中段仍偏空；聊天空状态下半屏空白、引导与 modeBar 同义重复未合并；
arch 右缘源图白边；横屏仍有 ~4px 纵滚。P0/P1（遮挡/硬边/技术胶囊/胶囊压图）
已修完，残差均为 P2。

## 残差

- L13 真机手感/键盘真弹起未验；键盘安全区只验 CSS 态（is-kb-open）。
- 独立三席评审未跑，分数为自评估分，不达标不冒充。
- README 按用户口径最后写（实机截图上墙），本波只同步本报告与
  layout-issues 销账注记，不动 README 脸面。

## 真机缺陷追加：朋友圈串人设（2026-12-22 13:50 晴晴/小桃）

根因：自动发频率闸全局算（小桃今日发过→切晴晴后晴晴首条被挡，朋友圈
顶着小桃署名）；历史配图 fallback 借当前形象 hero；庆祝 pending 配图
借当前形象；llm 水合前 privateModeUnknown 挡住首条且无补发。
修：频率闸按 personaId 算（每日自动/间隔， total 上限仍全局）；署名/
头像/配图按 post.personaId 渲染（personaMap 带 heroSrc，缺人设不借
当前形象冒充）；庆祝配图与署名人设不一致时不带图；切形象 update 与
llm.ready 后补发当前形象动态。种子/历史小桃动态保留小桃署名与配图，
新动态晴晴署名/头像/配图/文案池全跟晴晴。
证据：before/moments-qingchun（封面晴晴、动态小桃）→
after/moments-qingchun（晴晴新动态在前、小桃历史在后）+
after/moments-qingchun-new；回归 tests/moments.test.mjs 新增 2 条 +
tests/polish-home.test.mjs 朋友圈渲染 1 条。
