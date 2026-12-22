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
