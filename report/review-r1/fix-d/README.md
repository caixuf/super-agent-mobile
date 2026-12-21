# R1 前端体验修复线 D（组件层）

范围：只改 `src/components/*.css` 与对应组件 js（未碰 app.js/app-shell），截图在本目录。
复验：`npm run build && node report/review-r1/fix-d/shoot.mjs`（dist 真渲染，430×932，双主题，mock 模型抽取候选）。
全量：`npm test` 355 pass + smoke PASS；`node tests/integration-e2e.mjs` 9 步 PASS，控制台零 error。
不自评、不提交。

## AB 对照（评审量测 → 修复后实测）

| 项 | R1 | 修复后 |
|---|---|---|
| 连接 hero | 压扁成一条粉带 | 高 338px 完整呈现（`.connect>*{flex:none}` + hero min-height） |
| 扫码 CTA | 主按钮必然报错 | 粘贴配对内容为主 CTA（primary），手动填次之；扫码降级 ghost 且默认置灰明说未接入（`scanAvailable===true` 才点亮，只注入 onScanPair 不点亮） |
| 主机双入口 | 设置表单与连接中心并列 | 设置只展示状态+「去连接中心配对」，旧同步表单折进「高级」；连接中心明说唯一入口 |
| 首页首屏 | chips 2×2 大 pill，四宫格第二行被 composer 切 | chips 单行横滑小 pill（高 46），四宫格底 726 < composer 顶 795，完整进首屏；横向溢出 0 |
| 聊天空白 | 短对话顶对齐，下方约 40% 空白 | 底部锚定（list margin-top:auto），列表底距输入栏 16px |
| 候选提示 | 只有角标悄悄变 | 气泡脚注「学到 N 条新记忆 · 待你确认」可点跳面板，产生后贴底滚动保证可见；规则已记住也合并脚注 |
| 记忆祈使前缀 | 「记住我喜欢喝冰美式」原样落盘+注入 | 落盘入口（规则/候选/手动）剥前缀存「我喜欢喝冰美式」；旧条目展示/召回注入同步清洗 |
| 撤销来源 | 误标「手动添加」 | 面板本机标注表兜底明示「撤销恢复」（实测忘掉→撤销后标注正确）；根治见残差 |
| 黑话上屏 | 墓碑/防复活/bge-small-zh/dream/召回 | 已忘掉记录/不会被带回来/本地语义模型/自动整理/搜索·找到；组件 js grep 零命中（注释除外） |
| 热区 <44 | 复制钮 53×25、脚注 29、modeBar 32 | 复制钮/脚注实高 44（量测元素盒）；modeBar chip 在 app-shell，归 C 线未动 |
| composer 草稿 | 隐藏填入切回上半截裁切 | 隐藏时不写死高度，ResizeObserver/focus/update 重算；实测隐藏填长草稿切回 h=scrollH=116 无裁切 |
| composer spinner | 淡粉低对比 | 忙碌保留品牌渐变底 + 白色 spinner，aria-label「正在生成回复」 |
| 记忆面板比例 | 召回/记住 67px 巨型正圆、segmented 61 | 按钮 76×48 圆角 14、segmented 52；真凶是 grid 行拉伸+缺 box-sizing，一并修 |
| 双角标 | 候选同时计记忆/日程角标 | 首页「需要你」卡去叠加角标（大数字即总数，候选只在记忆卡角标计一次），气泡分项与总数对账；tab 角标在 app-shell 归 C 线 |
| 二级屏返回 | 只能点 tab | 连接/秘书加返回钮（onBack→onGoto('me')→hash 兜底），热区 44 |
| Nova hero | 带卡框深色版小桃、爱心孤行 | 去边框/阴影/卡面，星云光晕+星点外扩融合页面底，星球图径向渐隐；名字+爱心不拆行 |

## 残差（不在 D 线范围，需其它线/后续）

1. tab 双角标（记忆 1 + 日程 1 同一候选）与 modeBar chip 32px 热区：app-shell，归 C 线。
2. 撤销恢复来源根治：`src/memory.js` 把「撤销恢复」映射 manual；后端需给 `undo-restore` 独立来源枚举并设可信（否则撞已忘掉记录被拒恢复）。D 线本机标注表仅兜底展示，同步到其它设备仍误标。
3. 祈使前缀根治：`src/modules/extraction.js` 规则层仍返回整句；D 线在组件落盘入口剥离，其它入口（秘书捕获等）若直达 memory.add 仍会带前缀。
4. 主机配置两套存储（connect 配对 vs sync 同步地址）未合并，只做呈现收敛；连接中心配对后日程主机任务仍读 sync 配置，合并归后端/app 线。
5. Nova 任务卡图文密度（设计稿招牌）未补；hero 无边界化已做，卡面层次仍弱于设计稿。
6. 真机键盘顶起/安全区/扫码桥未验（无头环境），与 R1 同口径不计达标证据。
