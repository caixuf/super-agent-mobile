# 工具层契约（A 方案：小桃前台 + 后端纯能力层，2026-12-22 采纳落地）

> 设计稿 `report/role-arch-design/index.html`（用户 2026-12-22 00:32 采纳 A）。
> App 里只有小桃一个角色：后端不露脸、不报名、无名册，是小桃的工具箱。
> 平时没事聊聊不正经的，有事也能扛得住——闲聊陪伴走本地模型，
> 重活经工具层派后台，结果由小桃口吻转述。说话的永远只有手机这边的模型。

## 1. 工具注册表（`src/modules/tool-layer.js`）

| 工具 | 权限 | 后端端点（复用 Workbench，零特供） | 现状 |
|---|---|---|---|
| `delegate_task` 派重活 | dispatch（默认执行、排队可取消） | `POST /api/chat/stream` SSE | 已接 |
| `task_status` 查进度 | read | `GET /api/tasks` | 已接 |
| `needs_you` 待确认 | read | `GET /api/tasks/pending` | 已接 |
| `host_recall` 查主机记忆 | read | `GET /api/memories/recall` | 已接 |
| `memory_sync` | — | `POST /api/memories/sync` | 提案，登记不可调用 |
| `pair_device` | — | `POST /api/pair` | 提案，登记不可调用 |

提案工具不下发给模型、校验明说未实现，不假成功。四缺口
（配对 token/可达性/推送唤醒/记忆增量同步）在 super-agent 侧按
通用能力推进，落地一项接入一项。确认类动作不经模型放行：
后端 pending 机制触发；已核实主机无 App 内审批端点，胶囊带详情+脚注点按去连接页/电脑确认，不做假按钮（审批端点列入四缺口提案）。

## 2. 双通道模型调用

- **原生 function calling**：注册表生成 OpenAI `tools` / Anthropic
  `tools` 规格（`toolsForProtocol`），`llm.chatWithTools` 流式累积
  双协议分片（OpenAI `delta.tool_calls` / Anthropic `tool_use` +
  `input_json_delta`），产出统一 `{text, toolCalls:[{id,name,args}]}`；
  工具结果按协议回喂（`role:tool` / `tool_result` 块），最多 3 轮。
- **JSON 意图兜底**：供应商不支持 tools（400 且提及 tool）时降级
  普通聊天，模型按系统提示约定输出 `{"tool":"…","args":{…}}`，
  `parseJsonIntent` 解析；解析失败当普通聊天，不假装调用。
  流式闸缓冲以 `{`/围栏开头的回复，确认非意图才放行上屏。
- 两通道共用同一注册表、同一参数校验与权限闸，差异只在传输格式。
- 工具循环本体已吸收 pi-agent-core（见 §9）：手写轮次循环退役，
  双通道语义（原生优先、400 降级 JSON 意图、意图不上屏）由
  自定义 streamFn 保持不变。

## 3. 参数校验与权限闸

模型参数一律不可信：未知工具、未知字段、缺必填、类型错、超长
一律拒绝并把原因喂回模型明说，绝不透传未校验参数。只读工具自动
执行；派单默认执行（胶囊可取消排队）；私密模式（含闸未知
fail-closed）暂停派单与主机召回；未连接诚实降级并给连接入口，
auth-failed 不派单引导重新配对。

## 4. 回执翻译与任务胶囊

后端 SSE 事件/任务状态经回执翻译层映射为小桃口吻胶囊消息：
受理「交给我啦」→ 进度（同胶囊原地更新不刷屏）→ 需要确认 /
搞定 / 卡住。转述不篡改：终态附原文，数字与结论以原文为准。
派单异步不阻塞聊天，用户可继续聊别的。

## 5. 断连队列（非幂等纪律）

已配置但断连时派单进本地队列（`sa_tool_queue_v1`，上限 20），
胶囊明示「排队中，连上就办」、可取消；连接恢复自动顺序冲队列。
发出前先落盘标 `sending`，进程被杀不把已发出的当没发重派；
发出后连接中断标 `unknown` 留账明说「可能已受理，不重复派」，
绝不自动重发非幂等派单。

## 6. 形象状态联动

`deriveAvatarState` 推导：需要确认 > 后台忙（含排队）> 聊天思考 >
刚完成开心 > 失联 > 待机。多任务只表达在忙/有事找你两档，
细节进胶囊列表，不把形象做成仪表盘。壳层副标题同步人话状态；
断连不装忙，明说「和电脑失联了，先陪你聊」。

## 7. 与 Workbench / 生产的关系

只加不改：Workbench 与飞书 bot 原样，同一套 `/api/*`、同一任务
引擎；小桃 token 作用域最小化（配对 token 落地后独立可吊销）。
生产（guanguan）默认不开配对入口，能力 API 先家里内测验证，
成熟后随镜像进生产，零感知。

## 8. 验收

- 自动化：`tests/tool-layer.test.mjs` 25 测（注册表/校验/双通道/队列/
  非幂等/形象/llm 双协议流式累积/并发冲队列防双派/sending 残留转
  unknown/cards 全失败不报 done/connect-offline 回队列，零真 key）。
  全量单测当时 860 条（pi 吸收后 875 条，三席修复后 885 条
  全过，见 §9）。
  全量单测 861/861（模拟器验收后新增 cleanRawText 测；三席复评修复波后工具层单测 25/25）。
- **真主机联调已通**（2026-12-22 家里内测主机本机跑
  `scripts/tool-layer-host-verify.mjs`，token 主机 env 注入不落盘）：
  probe connected 8ms、needs_you/task_status/host_recall（36 条）ok、
  delegate accepted→progress→done，原文含「工具层联调成功」。
  联调抓出并修复两处真契约：recall 图谱形状 `{nodes:[{statement}]}`
  归一化；dispatch 省略 `conversation_id`（自造随机 id 主机 404，
  空值主机自动建主会话并回 `X-Conversation-Id`）。
- 三席初评 7.3/8.0/7.4，第一波复评（修复波1后）体验 8.1/架构 8.6/
  可玩性 7.6；终评（第二、三波后）体验 8.7/架构 8.8/可玩性 8.5，
  安全 8.0 兜底通过。模拟器验收后独立三席复评（2026-12-22）：
  **体验 8.8 / 架构 8.9 / 可玩性 8.6，未达 9.0 不冒充**。复评必须改
  已修：直派持久账本（发出前落盘 sending、终态清账、unknown 留账）、
  error 事件锁存终态不报 done、flush requeue 存储失败停冲、
  原型链字段/布尔整数校验、终态原文默认折叠点按展开、胶囊底色
  与闲聊气泡拉开。未闭环：cleanRawText/折叠/底色修复后 APK 重打
  被并行线 Gradle 锁排队未完成，终态截图仍是修复前包（图内 [mem]
  日志头为修复前证据），重打+重拍后须再复评才可冲 9.0；连接页
  面板化、难状态（排队/需要确认/卡住）截图、真机 Tailscale 路径
  仍欠。
- **模拟器端到端已通**（2026-12-22 09:36，用户明确同意安装验收；
  家里 WSL Pixel 6 AVD，`sam-tool.apk` vc28 sha256 `885521e8…7511b`
  与构建包一致，保留数据覆盖安装未 clear；`adb reverse 8765` 连真
  主机，脚本 `scripts/emu_tool_verify.py`，截图
  `report/tool-emu-20261222/shots/`）：连接页填真主机地址+token
  保存并连接 → 对话派单「只回复工具层模拟器联调成功」→ 小桃受理
  转述 → 胶囊「小桃在处理」+ 顶栏「忙碌中 · 在帮你办后台的事」
  → 胶囊「搞定啦：工具层联调测试」+ 原文 +「后台办完 · 原文在上」
  + 顶栏「刚办完一件事」。形象状态联动与胶囊三态均有截图证据，
  截图无凭据（token 框已抹）。验收抓出两处并已修：验收脚本首版把
  地址填进配对内容框（脚本已按 `connect-1-address` 精确定位重写）；
  后端原文带 `[mem] … recalled N memories` 日志头端给用户
  （`cleanRawText` 清洗，正文不动，单测钉住）。
- 评审口径（2026-12-22 用户定）：体验/架构/可玩性三席，
  安全 8.0 兜底守硬伤（未成年/违法/未同意真人肖像三条硬线不变）。

## 9. pi-agent-core 吸收（2026-12-22 用户拍板直接吸收）

分工：**pi 管工具循环**——steering/follow-up 队列、中止、事件流、
并行工具执行、工具参数 schema 校验；**自研保留**——记忆/人设/
权限闸/胶囊/断连队列/形象联动/BYOK 双协议+原生桥。

- 依赖：只引 `@earendil-works/pi-agent-core` **1.11.0 精确锁定**
  （`package.json` dependencies + lockfile）；pi-ai/pi-coding-agent
  不作直接依赖、不进供应商实现。tree-shaking 口径须明说
  （2026-12-22 三席评审纠正）：吸收初版 bundle 83,990B 里
  **pi-schema 完整校验器占 55,617B（66%）**，pi-agent-core 本体
  17,069B、pi-ai transcript/validation 小件 2,635B、自研适配层
  8,475B——「只打循环所需子集」不等于校验器便宜。瘦身已落地：
  构建 esbuild alias 把 `@earendil-works/pi-schema` 与
  `.../formats` 指到自研轻校验 `src/modules/pi-schema-lite.js`
  （3,994B，只支持注册表扁平 schema 子集：object/string/integer
  + required/additionalProperties/maxLength/minimum/maximum 等，
  子集外关键字如 format/$ref **fail-closed 报错**不静默放行；
  执行前 tool-layer 按注册表再验一遍，轻校验放宽不构成透传
  通道）。pi-schema 本体进 bundle 即构建红，防 alias 失效静默
  胖回去；将来工具 schema 用到新关键字须先扩轻校验补测，或撤
  alias 回完整校验器。供应商 SDK（openai/anthropic/google/aws）
  与 pi-coding-agent 同样被构建门禁禁止混入。MIT 版权声明见
  `THIRD_PARTY_NOTICES.md`，bundle 头带版权横幅。
- 适配层 `src/modules/pi-agent.js`（唯一 import pi 的模块）：
  自定义 streamFn 接现有 `llm.chatWithTools`/`chatStream`
  （HttpStream 原生桥绕 CORS，不走浏览器 fetch 直连供应商、
  不发 pi 归因头）；pi transcript 与双协议消息形状互转；
  JSON 意图只认 user 轮次且缓冲不上屏；供应商不支持 tools
  （400 提及 tool 且零 delta）降级 JSON 意图，并按供应商配置键
  （protocol|provider|base|model，绝不含 key）会话级缓存，
  同配置后续消息直接走 JSON 意图不再每轮吃 400，换配置重试
  原生，进程重启清零；模型错误编码进 pi 事件流但原始 SaError
  code/partial 透传 UI。
- 执行：工具表由注册表 `availableToolSchemas()` 同源生成；
  `delegate_task` 非幂等标 `sequential`（整批串行防双派竞态），
  只读工具 `parallel` 并发、结果按源序回喂。执行仍走
  `toolLayer.execute`（权限闸/胶囊/断连队列单源不变）。
  防打转上限不变：3 轮/4 调用/派单 1 次（beforeToolCall 拦截、
  finishTurn 截断；steering/follow-up 排队时不截断、注入时计数
  重置）。
- steering/follow-up/中止（2026-12-22 三席 P1 已修）：
  composer busy 态开插话——无字 spinner 明说生成中、有字发送钮
  变插话钮（「插话」角标+占位「生成中…插话一句，下一轮就听」），
  submit 经装配层转 `chat.steerOrQueue()`：pi 循环在跑走
  steering 下一轮生效，无循环（纯聊天/循环未起）排队回完续跑，
  都不静默丢。气泡顺序先行解决：插话气泡即时上屏脚注「插话 ·
  下一轮生效」，pi 注入时切新助手段，持久化与 history 恒为
  user→助手段→插话→回复段（DOM 真 mount 测断言三处同序）；
  停止后未注入插话脚注明说「没赶上 · 你已停止，这条没发」，
  不偷偷续跑。工具执行中中止：适配层自持 aborted 标志穿透
  工具阶段，finishTurn 截断下一轮、beforeToolCall 拦截同批
  后续工具、streamFn 入口拒绝新模型请求（不指望传输层查
  signal）；工具本身跑完，已派单事实经错误账
  `delegateDispatched`+新胶囊双源判定，停止文案明说「后台任务
  已经派出去了/已排队」，不装没派。
- 构建：esbuild **0.28.2 精确锁定**（devDependency）。现有零依赖
  构建最小改造——`scripts/build.mjs` 只把 `modules/pi-agent.js`
  一件 esbuild bundle+tree-shaking+minify 替换转译产物进整图
  指纹，其余 54 模块指纹图/改名/smoke 对账不变。构建门禁：
  版本锁定与已装一致、bundle <200kB、无 Node 内置/全局
  （`node:`/`process.`/`Buffer`/`require(`）、无供应商实现混入，
  任一不过构建红。两次构建产物 sha256 一致（可复现）。
- 体积实测（2026-12-22 本机，三席修复后）：pi bundle
  **33,555 B**（吸收初版 83,990B，**-50,435B**；构成
  pi-agent-core 17,044B + 自研适配层 9,663B + 轻校验 3,994B +
  pi-ai 小件 2,626B + 横幅）；dist JS 全量 1,218,551 B
  （pi 吸收前基线 e245382 为 1,179,242B，净增量 +39,309B，
  含插话/中止 UI 代码；吸收初版 1,259,716B，-41,165B），
  远低于 200kB 硬线。模拟器真链截图另线。
- 验收：`tests/pi-agent.test.mjs` 21 测（原 15 测 + 工具执行中
  abort 双路/anthropic 原生循环端到端/nativeUnsupported 配置
  缓存/轻校验子集与 fail-closed/bundle alias 产物真拦截），
  `tests/dom-steering.test.mjs` 4 测（composer 插话态/气泡分段
  三处同序/纯聊天排队续跑/停止明说已派出）。全量单测见 §8
  更新数；smoke PASS（55 模块全可达、157 边对账）。e2e-gate
  与 verify-apk 口径同 §8（存量环境问题/无 APK，明说）。

- 残差修复（2026-12-22 用户放行）：胶囊 done 闭环——主机
  `/api/chat/stream` 关流时最后一张卡常仍 running，流后按卡 id
  对账 `listTasks` 有界轮询（默认 20 次×3s，私密暂停即停）到
  done/failed/needs-you 再落胶囊，预算耗尽诚实 unknown，不假
  done。五项复评残差：校验差分对齐（lite 与 validateToolCall
  同矩阵同判：必填非空白、maxLength 原文长、integer 不强转
  boolean/数组、可选空串同丢）、anthropic input_json_delta
  多片拼接测、双插话保序测、插话记忆规则抽取（疑问/私密不抽）、
  400 分类收窄（须明说 tools 不支持/未知才降级缓存，普通 400
  文案含 tool 不误降级）。验收 `tests/pi-residual.test.mjs` +
  `tests/dom-steering.test.mjs` 双插话例。

## 本地代码沙箱 run_code（2026-12-27）

选型与落地报告：`report/code-executor-20261227/REPORT.md`（Worker
零体积胜 QuickJS/Pyodide/Chaquopy 的量化对比在报告里）。
要点：模型工具 `run_code` + 本地指令 `draw_with_code`（画个爱心/
运行代码围栏）共用 `src/modules/code-executor.js`——Worker 沙箱
（无 DOM/网络/存储、全局去能、参数遮蔽、2s 超时 terminate）、
记录式 canvas 命令回宿主真 canvas 回放出 PNG 进气泡，dataUrl
不进模型上下文，私密暂停不拦本地沙箱。测试
`tests/code-executor.test.mjs`（Node worker 真跑同一份源码）。
真机 Blob Worker 表现待装机验（报告残差明说）。
