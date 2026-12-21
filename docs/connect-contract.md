# M9 connect 契约（连接 super-agent 后端，一等功能，2026-12-21；v2 R2 修订；R15 收口集成同步；安全冲 9.5 迁桥波同步）

> **v2 修订（评审 R2 后）**：① 1524 行单文件拆分（工厂 + `connect/` 九
> 子模块，导出 API 不变，§8）；② 状态机显式转移表+守卫（§2）；③ 私密闸
> fail-closed 三态（§4.1）；④ LAN http 真机 cleartext 明说口径强化（§1）；
> ⑤ **后端零特供口径**（2026-12-21 16:07 用户拍板，§0.1）：super-agent
> 后端不为 mobile 搞专用适配层，mobile 直接复用 Workbench 前端同一套 API，
> 只补通用缺口且做成任何第三方客户端可用的通用能力。
> 与后端契约 `docs/backend-modules-contract.md` §9.7/§9.9/§9.10 同版。

> 用户拍板：「app 也可以连接 super agent 后端，就很好了」+「起码可以在家里用嘛，
> 不行的话他自己买服务器」。连接从可选同步提升为一等功能，进双评审账
> （后端架构+状态机 / 可靠性+安全两席 ≥9.5，实现者不自评）。
> 双层产品口径见 `docs/capability-roadmap-muse-benchmark.md`：App 独立助理层
> 开箱完整可用；连接自部署 super-agent 解锁重活。**断连诚实降级回独立助理
> 模式，不设功能墙、不假装已连。**
> 落点：`src/modules/connect.js`（工厂组装）+ `src/modules/connect/*.js`
> （constants/state-machine/endpoint/pairing/guide/normalize/private-gate/
> http/dispatch）+ `tests/connect.test.mjs` + 本文档。
> 与 M7 sync 分工：M9 管连接/配对/派单/健康度，M7 只管记忆增量队列与合并；
> M7 经 `configureSync({ connection: connect })` 消费 M9（形状见 §7）。

## 0. 现状与诚实边界（不冒充已通）

| 面 | 状态 |
|---|---|
| 主机已核实端点（2026-12-21 家里实打，401 非 404，main d028f337） | `POST /api/chat/stream {conversation_id,messages,model}` SSE、`GET /api/tasks`、`GET /api/tasks/pending`、`GET /api/memories/recall?q=&limit=&depth=&scope=`、`GET /api/memories/lifecycle`；鉴权 admin token Bearer 或飞书 session cookie(+CSRF) |
| 配对端点 `POST /api/pair` | **提案契约，主机未实现**（§3）。主机返回 404 时客户端显式报错并引导手动配置，绝不假成功 |
| 健康/版本端点 | 主机无 `/api/health`（未核实存在）。探活走已核实的 `GET /api/tasks/pending`；版本读响应头 `x-super-agent-version`（提案）或配对响应，拿不到就是 `null`（明说 unknown，不编造） |
| 家里 Workbench 绑 `127.0.0.1:8765` | 手机直连不通是**预期卡点**：主机只听回环，局域网/Tailscale 地址连过去会被拒。解决二选一（引导文案+诊断见 §6）：① 主机改绑 `0.0.0.0:8765`（或局域网 IP）+ 防火墙放行；② `tailscale serve` 把 127.0.0.1:8765 映射为 tailnet 内 https（推荐，不改绑、不暴露公网）。真主机联调等协调者安排，本模块只用 mock server 验收 |
| TLS 指纹校验 | 原生桥与 WebView `fetch` 均无证书 pinning API 暴露，客户端**不能**在 TLS 层验指纹。指纹的用法是带外一致性校验（§3）：二维码携带主机指纹，配对响应回显指纹，客户端本地比对后才存 token。残差明说：这防「连错主机/被引到另一台主机」，不防能实时转发真主机响应的中间人；公网形态靠 HTTPS 证书体系兜底 |
| sync/connect body 帽（R10-1，已落地） | body 读统一 `readBodyCapped` 逐块帽（connect `JSON_CAP` 2MiB、sync `SYNC_RESPONSE_MAX_BYTES` 2MiB 同口径，helper 登记见后端契约 §4 M11）+ guard timer/共享 abort 竞速罩 headers+body 全程（headers 后不清 timer，body 慢滴/挂死在 timeoutMs 内 settle 分类报错）+ dispatch 错误体 2MiB / 无流式兜底 8MiB（`SSE_FALLBACK_CAP`）逐块帽、流式 `dataLines` 累积总帽 `SSE_EVENT_CAP`=`JSON_CAP`（2MiB 字符口径）；口径细则见 §4「响应 body 帽」。迁桥波后帽口径未回潮（桥队列超限映射 oversize 同分类）；帽与迁桥落地均不等于真主机已通，真主机联调/真机未验不替背书 |
| dispatch 留存/probe 三态（R11-2/R11-3 已落地，R12 复评实证真闭） | dispatch `cards` 留存有界：`normalizeTask`/`normalizeRecallItem` 移除 `raw` 字段、id/status/时间戳等字段截断限型（单卡 ~1KB 量级），张数帽 `CARD_CAP=1000`，超帽新卡不留存+`truncated=true`+结果 `cards_dropped` 计数明说，已留存卡更新不受限；dispatch 默认总时限 1h（`DISPATCH_DEFAULT_TIMEOUT_MS=60*60*1000`，keepalive 重置 idle 逃不掉，显式 `timeoutMs:0` 才无限、signal 取消照旧）。probe body 阶段超时/取消/超帽三态不吞成 connected：取消原样上抛（不回写 connected/不清 lastError）、超时/超帽走 noteFailure 明说状态，body 坏 JSON/读失败仍不判死。GET 重试 sleep 段罩 caller abort，取消不干等 retryAfter |
| dispatch 小 chunk 长行拼接（R12-1 强 P3，已落地、R13 复评探针实证真闭：250KiB 行 256B chunk 1ms） | dispatch `feed` 旧 `buffer += chunk`+逐行 slice 与 llm `SseParser.push` 同型二次方（250KiB 行 1KiB chunk 181ms、256B 289ms；llm 侧 2MiB 长行桥上限 16KiB chunk 367ms、1KiB 6.5s），现两解析器同源 providers `SseLineBuffer`：parts 数组+只扫新到文本找换行+凑齐行 join 一次+parts 几何合并，行帽 256KiB/`SSE_EVENT_CAP` 口径不变（登记见后端契约文首 R12 修复集成同步与 §4 M6）。R12-2 同波落地、R13 实证：cards_dropped/`cards_id_truncated`/truncated 成功与失败（清痕作废除外）同带明说，卡 id 超长截断加全长哈希后缀防同前缀静默覆盖，raw 事件收窄 ≤500 字符 preview+`preview_truncated` 不外发整对象。R13 新抓 P3 边角已落地、R14 复评实证真闭：恰帽行 CRLF 跨 chunk 误拒已修、crafted-id 截断形态同键覆盖记账（主机掌控 id，完整性边角）。R14 架构 P3 已落地、R15 复评实证真闭：readOnlyUiView 深冻结 WeakSet 记忆+迭代遍历并自 C15 容器抽为独立共享件 `read-only-view.js`（connect 只 import+再导出，ctx.ui/p/config 只读口径不变）；R15 收口波未触 connect 本体；其后迁桥波 sync/connect 已迁原生桥（见下行） |
| sync/connect 已迁原生桥（迁桥波，取代 R7 未迁桥账） | M9 connect（probe/tasks/dispatch/pair，bearer 主路径）与 M7 sync（flush/tasks/recall）默认出站走原生 HttpStream 桥，与 settings 测试连接同通道、不受主机 CORS 头约束，「测试通≠实际通」裂缝已消。注入 fetchImpl 优先；桥不可用（Web 环境）诚实回落全局 fetch 且受 CORS 约束，`health.transport`/`syncState.transport` 明说通道；飞书 session 次选因桥无 cookie jar 保留 WebView fetch 明说降级（见下行）。逐块帽/timer 罩 body/私密闸/错误分类不回归（桥队列超限映射 oversize、3xx 原样 `http-3xx` 分类不跟随），对抗套件 `tests/sync-connect-bridge.test.mjs`。**真主机联调与真机仍未做**，迁桥不等于已通，联调须单独验 connect/sync 两面真链路（口径同后端契约四闸表「sync/connect 已迁桥」） |
| 飞书 session 鉴权 | 仅作次选：跨源 cookie 在 Capacitor WebView 大概率被第三方 cookie/CORS 策略拦，CSRF 头名 `X-CSRF-Token` 为假设（待主机侧确认）。桥无 cookie jar 且忽略 `credentials`，该模式保留 WebView fetch（`credentials:'include'`，仍受 CORS 约束，`health.transport` 报 `web-fetch` 明说），不盲迁静默打断；旧配置为飞书 session 时 pair 同随此例外路径，配对成功切 bearer 后探活起走桥。App 主路径是 admin token / 配对长期 token（经桥） |

## 0.1 后端零特供原则（2026-12-21 16:07 用户口径）

用户原话：「super agent 应该不用特别适配 mobile 吧，给前端的接口给
mobile 用都一样」。落实为三条硬口径：

1. **不搞 mobile 专用适配层**：super-agent 后端不新增 `/api/mobile/*`
   之类特供路径、不为 mobile 分叉响应形状。mobile 与 Workbench 前端
   调同一套 `/api/*` 端点、同一鉴权头形态；形状差异在 App 侧防御式
   归一化（§4），不反向要求主机迁就。
2. **只补通用缺口，且做成通用能力**：确有缺口时，提案一律表述为
   「任何第三方客户端可用」（桌面伴侣、CLI、自动化脚本、mobile 同等
   受益），不得写成 mobile 特供。当前通用缺口共四项：设备配对 token、
   服务绑定与 Tailscale 可达、推送唤醒、记忆增量同步游标/墓碑端点。
3. **未实现一律标「提案」**：App 侧对提案端点 404 必须明说并留队/
   引导手动路径，绝不假成功（现有行为见下表「现状」列）。

### 端点清单（mobile connect + M7 sync 实际调用盘点，2026-12-21 只读核代码）

| 端点 | App 调用方 | 用途 | 分类 | 现状 | 鉴权 |
|---|---|---|---|---|---|
| `POST /api/chat/stream` | connect `dispatch()` | 派单/聊天，SSE 卡片进度 | 复用 Workbench 现有端点 | 已核实存在（家里实打 401 非 404） | admin token Bearer / 飞书 session(+CSRF)；配对 token 落地后同为 Bearer，不改端点 |
| `GET /api/tasks` | connect `listTasks()`；`watchTask()` 轮询按 id 找单任务 | 任务列表/单任务进度（无单任务端点，轮询是 App 侧本地行为） | 复用 Workbench 现有端点 | 已核实存在（401 非 404） | 同上 |
| `GET /api/tasks/pending` | connect `pendingTasks()`；`probe()` 探活计时 | 「需要你」列表；兼探活（不另设健康端点依赖） | 复用 Workbench 现有端点 | 已核实存在（401 非 404） | 同上 |
| `GET /api/memories/recall?q=&limit=&depth=&scope=` | connect `recallHost()`；M7 旧签名 `fetchHostRecall()` | 主机记忆召回 | 复用 Workbench 现有端点 | 已核实存在（401 非 404） | 同上 |
| `GET /api/memories/lifecycle` | **无调用方**（仅出现在 connect `constants.js` HOST_ENDPOINTS.verified 与 sync.js 已核实清单） | —（App 未用） | 复用候选，未调用 | 文档既有核实记录（main d028f337）；App 不依赖它，不得据此宣称已接通 | 同上（推定，未实打鉴权面） |
| `POST /api/pair` | connect `pair()`（`auth:false`，一次性码交换，§3） | 第三方客户端配对换长期 token | **通用缺口提案**（任何第三方客户端可用，非 mobile 特供） | **提案，主机未实现**；App 遇 404 显式报错 `connect/endpoint-missing` 并引导手动填地址+token，不假成功 | 无长期凭据；一次性配对码本身即凭据（短时效/单次/限次，§3） |
| `POST /api/memories/sync` | M7 sync `flushSync()/syncNow()` | 记忆增量同步：ops 上行 + remote items/tombstones 下行 | **通用缺口提案**（任何持有本地记忆库的客户端可用，非 mobile 特供） | **提案，主机未实现**；App 遇 404 队列留存+退避+错误明说「提案端点未实现」，不假成功 | Bearer（优先取 M9 connect 鉴权头）；401 停队 |
| `GET /api/health` | **无调用方**（仅 connect `constants.js` HOST_ENDPOINTS.proposed 清单） | —（探活已复用 `/api/tasks/pending`） | 提案，未调用，非必需缺口 | **提案，主机未核实存在**；不列入四项通用缺口，若主机将来做也应是通用健康端点，App 不得先行依赖 | 未定（提案） |

本地行为（不出站、无端点假设）：连接状态机/健康度/订阅、手动配置与
解除配对（只删本地安全区配置，不通知主机——主机侧吊销见下）、部署
引导与诊断文案、响应归一化、私密模式闸、断连降级。`watchTask` 轮询
与自动重连退避也是本地行为，只是复用上表端点。

### 通用缺口四项（现状与通用形态；未实现一律提案）

**① 设备配对 token（提案，`POST /api/pair`，§3 协议细节）。**
现状：主机只有 admin token / 飞书 session 两种鉴权，第三方客户端
只能借用 admin token（权限过大、无法单独吊销）或手动填入。通用设计
要点（只定口径，不冒充已落地实现）：

- **一客户端一凭据**：每个第三方客户端（mobile、桌面伴侣、CLI…）
  配对后拿到独立 token，主机侧可逐个列出（名称/平台/创建时间/最近
  使用）并单独吊销，吊销不影响其他客户端与 Workbench 本身。
- **作用域最小化**：配对 token 默认不等于 admin；作用域应可限定到
  客户端实际需要的端点面（如 chat/tasks/memories 读写分开），
  管理面（改配置、管其他凭据）默认不给。具体作用域词表由主机侧
  定，App 不预设 mobile 专属作用域。
- **过期与轮换**：token 应有过期时间（配对响应 `expires_at` 已在
  提案形状内，§3；注意 App 侧当前未持久化/未使用该字段，属待补
  闭环，不宣称已支持过期处理）；过期/吊销后主机回 401，App 走既有
  `auth-failed` 明说重新配对，不静默重试。
- **一次性码纪律**：配对码短时效（建议 ≤5 分钟）、单次使用、尝试
  次数上限+限流（§3 已定客户端侧校验）；码与 token 都不进日志/URL。
- **同头复用**：配对 token 与 admin token 同走 `Authorization: Bearer`，
  现有 Workbench 端点零改动即可接受——这是「零特供」的关键，主机
  只在鉴权层多认一种凭据，不为任何客户端开新路径。
- 过渡期：手动填 admin token 保留为兜底（引导文案明说这是借用
  管理员凭据），配对落地后引导默认走配对。

**② 服务绑定与 Tailscale 可达（部署口径，非新端点）。**
现状：家里 Workbench 绑 `127.0.0.1:8765`，手机直连不通是预期卡点
（§0/§6）。口径：这是主机部署配置问题，不是 mobile 适配问题——
任何局域网/tailnet 内的第三方客户端都面对同一绑定。解决二选一
（通用，对所有客户端生效）：① 主机改绑 `0.0.0.0:8765`（或局域网
IP）+ 防火墙放行，此时必须有鉴权（配对 token ① 优先，admin token
兜底），不得裸奔；② `tailscale serve` 把 `127.0.0.1:8765` 映射为
tailnet 内 https（推荐：不改绑、不暴露公网、自带证书顺带解决
Android cleartext 拦截，§1）。App 侧只做形态分类+诊断引导，不要求
主机为 mobile 单独开端口或单独绑定。

**③ 推送唤醒（提案，未定端点名，App 侧零调用）。**
现状：主机无推送/唤醒通道，App 靠轮询 `GET /api/tasks/pending` 与
`watchTask` 轮询 `/api/tasks` 获知「需要你」/任务终态；App 在后台
被系统冻结时及时性无保证，文案须明说，不假装实时。通用形态
（提案）：主机提供与客户端类型无关的事件订阅——客户端注册一个
唤醒通道（移动推送 token / WebPush / webhook 回调，均为传输层
选择，不进业务协议），主机在「需要你」新增、任务终态等事件时只发
**最小唤醒载荷**（事件类型+任务 id，不带内容），客户端被唤醒后
回现有端点（`/api/tasks/pending`、`/api/tasks`）拉详情。订阅的
注册/注销/过期应与配对凭据①绑定（吊销凭据即注销订阅）。在主机
实现前 App 不预埋任何推送端点假设；实现后 mobile 与其他客户端
同等接入，不做 mobile 专属事件格式。

**④ 记忆增量同步游标/墓碑（提案，`POST /api/memories/sync`）。**
现状：主机无记忆同步端点；App 侧 M7 已有离线队列+合并引擎，提案
形状为请求 `{schema:1, device_id, ops:[{op_id,type:'upsert'|'forget',
item?/tombstone,version,at}]}`、响应 `{accepted_op_ids,
remote:{items,tombstones,edges,lamport}, server_lamport}`，404 时
留队明说不假成功。通用形态要点：这是「任一持有本地记忆库的客户端
与主机双向增量同步」的通用能力，墓碑（forget 传播、防复活）与
version 裁决规则对所有客户端一致，不为 mobile 定制合并语义。
**游标未闭环（明说）**：当前提案响应带 `server_lamport`，但 App
请求体未回传游标（无 `since`/cursor 字段），即增量下行范围目前
只能靠主机全量/自定窗口；提案增补方向是请求带上次游标、响应回
新游标（字段名与语义由主机侧定），App 侧补齐前不得宣称「增量
游标同步已通」。`device_id` 为客户端自报标识（区分同步来源），
不应被主机当作 mobile 专属字段处理。

## 1. 部署三档与连接形态（引导按档分流）

| 档位 | 形态 | 成本 | 连接方式 |
|---|---|---|---|
| 一档 家里部署 | 家里电脑/NAS/迷你主机 | 零新增成本（电费量级） | 局域网地址直连；出门 Tailscale 远程（免费档够用） |
| 二档 自购云服务器 | 云服务器常开 | 服务器月租量级（轻量云几十元/月起，按配置与流量浮动，引导页明说） | 域名+HTTPS，强制强鉴权，公网暴露面最小化 |
| 三档 只用 App | 独立助理层零部署 | 零 | 无需连接，随时可升级一/二档 |

地址形态 `form`（由 base URL 分类，`classifyEndpointForm`，二维码声明须与分类一致）：

| form | 判据 | tier | 安全规则 |
|---|---|---|---|
| `lan` | 私网 IPv4（10/8、172.16/12、192.168/16）、`.local` mDNS、单标签内网名、ULA/链路本地 IPv6 | 1 | http JS 层允许+warning 明说：同网段可嗅探 token 与内容，且 **Android 原生 cleartext 策略仅放行 localhost，局域网 http 在真机大概率被原生层直接拦截（浏览器能通不等于真机能通）**；解决路径：tailscale serve 的 https（推荐）/主机 HTTPS 反代/Tailscale 地址。与 M6 llm 本地端点 warning 同口径；https 允许（自签证书会被 fetch 拒，诊断明说） |
| `tailscale` | `*.ts.net`、CGNAT 100.64/10、Tailscale IPv6 `fd7a:115c:a1e0::/48` | 1 | https 推荐（serve 自带证书）；http JS 层允许+warning 明说：WireGuard 隧道内加密，但 Android cleartext 仅放行 localhost，真机大概率被原生层直接拦截，解决路径 tailscale serve 的 https |
| `domain` | 公网域名或公网 IP | 2 | **强制 https + 强 token（≥16 字符，配对下发与手动填入同口径）**；公网 IP 额外 warning（建议域名+正规证书）；http 一律拒绝 |
| `loopback` | localhost/127/8/::1 | 1（开发） | 允许+强 warning：手机上填 127.0.0.1 指的是手机自己，不是家里主机（主机绑回环的卡点见 §6） |

通用：URL 内嵌 userinfo 拒绝（凭据不进 URL/日志）；query/fragment 剥离+warning；
非 http(s) 拒绝。校验复用 M8 `validateEndpoint/classifyHost`，形态分类为 M9 增量。

## 2. 连接状态机（冻结词表，与 M7 sync 门控对齐）

```
                 pair()                交换成功+探活ok
  unpaired ─────────────▶ pairing ─────────────────────▶ connected
     ▲                        │ 失败(网络/码无效/指纹不符/404)  │  ▲
     │                        └────▶ 回到配对前状态 ────────┘  │ 探活/调用成功自愈
     │ unpair() / disconnect({forget:true})                    │
     │                                            调用网络失败/5xx/超时
  auth-failed ◀── 401/403（任一调用）── connected ──────────▶ offline（断连降级）
     │  ▲                                                        │  ▲
     └──┴── probe() 手动重试 / 重新配对 / 手动改配置 ── connecting ─┘
                    configureManual()/connect()/probe() 进入 connecting
```

| state | 中文 | mode | 语义与守卫 |
|---|---|---|---|
| `unpaired` | 未配置 | `standalone` | 无配置。派单/任务/召回抛 `connect/not-configured` 且不发请求；独立助理层完整可用 |
| `pairing` | 配对中 | `standalone` | 一次性码交换中。并发 pair/configure 抛 `connect/busy`；失败回配对前状态，旧配置不毁 |
| `connecting` | 连接中 | `standalone` | 探活中（并发 probe 合并为同一 in-flight）。未证实前不宣称已连 |
| `connected` | 已连 | `host-enhanced` | 最近一次探活/调用成功。健康度含延迟/版本/最后成功 |
| `offline` | 断连降级 | `standalone` | 已配置但主机不可达（网络/超时/5xx/手动断开）。调用仍尝试（恢复路径），失败抛分类错误；自动重连退避（可关），auth 失败不自动重试 |
| `auth-failed` | 鉴权失败 | `standalone` | 401/403。派单/任务/召回**快速失败不发请求**（防拿坏 token 刷主机），须重新配对/改配置；`probe()` 允许手动重试 |

健康度 `health()`：`{state, mode, form, tier, base, host_name, host_version,
latency_ms, last_ok_at, last_probe_at, last_error:{code,message,at}|null,
consecutive_failures, next_retry_at, fingerprint_short, auth, has_token,
transport, storage_backend, warnings[], private_mode_paused,
private_mode_unknown, private_gate_reason, rejected_transitions}`。
`transport` 为当前出站通道明说（迁桥波，R16 P3 收单源）：
`native-bridge`（不受 CORS 约束）/`web-fetch`（桥不可用回落
或飞书 session cookie 例外，受主机 CORS 约束）/`injected`
（测试/组装注入 fetchImpl）/`none`（未配置或桥与 fetch 皆无，
不拿「若出站将走的通道」冒充当前通道）。判定单源：
`outbound(init)` 同时产出 fetchImpl 与 transport，health 用
`buildFetchInit(cfg)` 构造与真实请求同源的等价 init 喂同一
函数，不再 health 按 `cfg.auth`、通道按 `init.credentials`
双判定源。连接中心健康卡呈现该通道（飞书模式明说仍受 CORS
约束），不只藏 API 面。`subscribe(fn)` 订阅状态/健康
变更（快照副本，监听器异常不打断状态机）。配置代际（generation）守卫：
配置变更后旧在途请求的结果不许回写状态（防竞态把新连接打回 offline）。

**转移表（v2 显式声明，`CONNECT_TRANSITIONS` 导出，守卫强制）**：

| from | 允许去向 | 说明 |
|---|---|---|
| `unpaired` | unpaired / pairing / connecting / offline | 扫码、手动配置探活、水合采纳未证实；**直达 connected/auth-failed 非法**（没配置不许宣称已连/鉴权失败） |
| `pairing` | pairing / connecting / unpaired / offline / connected / auth-failed | 成功经 connecting 探活定状态；失败回配对前状态（旧配置不毁） |
| `connecting` | connecting / connected / offline / auth-failed / pairing / unpaired | 探活定状态、重新配对、解除 |
| `connected` | connected / connecting / offline / auth-failed / pairing / unpaired | 调用失败降级、401、改配置、重新配对、解除 |
| `offline` | offline / connecting / connected / auth-failed / pairing / unpaired | 调用成功自愈可直达 connected |
| `auth-failed` | auth-failed / connecting / offline / pairing / unpaired | 恢复必须经 connecting（probe/改配置/重新配对）；**迟到在途成功不许直写 connected** |

同态自转移合法（重复确认同一状态）。非法转移处理：同步生命周期调用
`setState` 抛 `connect/bad-transition` 明说且状态不变；异步在途回写
（noteSuccess/noteFailure）拒绝转移、记 `last_error` 与
`health.rejected_transitions` 计数并 emit，不掩盖请求本身的结果。
`isLegalConnectTransition(from,to)` 导出供测试/装配层判定。

## 3. 扫码配对协议（提案，主机侧待实现；通用第三方客户端配对，非 mobile 特供）

本节协议是 §0.1 通用缺口①的客户端侧形状：任何第三方客户端都可扫码/
输入一次性码换独立 token，`device:{id,name,platform,app_version}` 是
客户端自报身份（字段应可扩展、非 mobile 必填集），主机不得据此为
某一客户端类型开特供路径。扫码只是 mobile 的输入方式，协议本身与
输入方式无关（手动输码、深链同等有效）。

二维码 payload（规范编码 URI，JSON 等价编码同字段亦可解析）：

```
sa-pair://v1?base=<urlencoded base>&code=<一次性配对码>&fp=sha256:<64 hex>
            &form=lan|tailscale|domain&name=<主机名>&exp=<unix 秒>
{"v":1,"type":"super-agent-pair","base":"...","code":"...","fp":"sha256:...",
 "form":"lan","name":"...","exp":1735689600}
```

- `base` 必填，过 §1 形态校验；`form` 声明与分类不一致 → 拒绝（主机 bug 或篡改，fail-closed）。
- `code` 一次性配对码，6–64 位 `[A-Za-z0-9_-]`；主机侧须短时效（建议 ≤5 分钟）、
  单次使用、尝试次数上限。`exp` 过期（容忍 60s 时钟偏差）客户端先行拒绝不发请求；
  有效期 >1 小时 warning。
- `fp` 主机指纹：`sha256:<hex>` 或 base64url(32B)，归一化为 hex 存储。
  **客户端不在配对请求里发送 fp**（防拦截者学到后伪造回显），只在本地比对。
- 未知 `v` 拒绝并明说版本不支持；多余字段忽略（向前兼容）。

交换（提案端点）：

```
POST /api/pair
{ "code": "...", "device": {"id":"<持久 device_id>","name":"...","platform":"android","app_version":"..."} }
→ 200 { "token":"<长期 token>", "token_type":"bearer",
        "host":{"name":"...","version":"...","fingerprint":"sha256:..."},
        "expires_at": <ms|null> }
→ 401/403 码无效或已用；410 码过期；429 尝试过多；404 端点未实现（旧主机）
```

客户端顺序（不可交换）：解析校验 → 交换 → **比对响应指纹与二维码 fp**（不符抛
`connect/fingerprint-mismatch`，token 不落盘）→ domain 形态验 token 强度 →
token 经安全区落盘 → 探活定状态（探活失败配置保留，状态 offline/auth-failed 明说）。
配对请求**不自动重试**：响应丢失时码可能已被消费，重发只会误报码无效；
错误文案引导重新生成二维码。长期 token 只存 M8 secureStore
（键 `connect_cfg_v1`，原生 Keystore 加密 / 浏览器明说 plain），
`connect.cfg` 只回显 `{base,form,tier,host_name,has_token,...}`，永不回显 token 本体。

手动配置 `configureManual({base, token, auth:'bearer'|'feishu-session', csrfToken?, model?})`
与配对同校验同落盘；旧版 `sync_cfg`（M7/旧 api.js 配置）水合时若无 M9 配置则
自动采纳为手动配置（不删旧键，M7 兼容），形态分类后校验不过则 warning 不采纳。

## 4. 主机能力面（复用 Workbench 已核实端点，零特供，见 §0.1 端点清单）

```js
connect.dispatch({text|messages, conversationId?, model?, onEvent?, signal?,
                  timeoutMs?, idleTimeoutMs?})
  → POST /api/chat/stream {conversation_id, messages:[{role,content}], model?}
  → {text, conversation_id, cards:[], events:<n>}   // onEvent 实时回调
connect.listTasks()    → GET /api/tasks         → {tasks:[归一化], count}
connect.pendingTasks() → GET /api/tasks/pending → {tasks:[归一化], count}  // 需要你
connect.recallHost(q, {limit?, depth?, scope?})
                       → GET /api/memories/recall → {items:[归一化], count}
connect.watchTask(id, {onUpdate?, intervalMs?, signal?, timeoutMs?})
                       → 轮询 /api/tasks 至终态（无单任务端点，防御式归一化）
connect.probe() / connect.connect() → 健康度快照（探活 = GET /api/tasks/pending 计时）
connect.pair(payload) / configureManual(cfg) / disconnect({forget?}) / unpair()
connect.health() / connect.state / connect.mode / connect.cfg / connect.configured
connect.ready / connect.subscribe(fn) / connect.diagnose() / deploymentGuide()
```

- **出站通道（迁桥波）**：probe/tasks/dispatch/pair 默认走原生
  HttpStream 桥（与 llm/providers/settings 测试连接同通道，
  不受主机 CORS 头约束）；通道按请求解析，注入 fetchImpl
  优先不变，桥不可用（Web 环境）诚实回落全局 fetch 且
  `health.transport` 明说。飞书 session 次选因桥无 cookie
  jar 保留 WebView fetch（`credentials:'include'`）明说降级。
  原生不跟随重定向，3xx 原样回 JS 分类 detail `http-3xx`
  （fetch 回落时 `redirect:'error'` 生效），token/派单内容/
  配对码/Idempotency-Key 不跨源转发。桥错误只带异常类名+
  固定文案，`networkDetail` 据类名细分 refused/dns/tls/reset
  供诊断。真主机联调仍未做，迁桥不等于已通。
- 派单 SSE 事件归一化：文本增量（`delta/content/text/choices[0].delta.content`
  等常见形状）→ `{kind:'delta', text}`；卡片/任务进度（`type:card|task|progress`
  或带 `card/task` 对象）→ `{kind:'card', card:{id,title,status,progress,...}}`
  并累积进结果 `cards`（同 id 后到覆盖）；未知 JSON → `{kind:'raw', preview, preview_truncated}`（preview ≤500 字符收窄，R12-2③，不外发整对象）；
  `[DONE]`/注释行/keepalive 容忍，`\r\n` 与多行 `data:` 容忍。
- 派单**不自动重试**（非幂等，防重复派重活）；带 `Idempotency-Key` 头（提案，
  主机可忽略，将来支持后才谈安全重试）。流中断抛 `connect/stream-broken` 带
  `partial` 已生成文本；用户取消抛 `connect/aborted` 带 partial 且不改连接状态；
  idle 超时（默认 120s，派重活首字慢）与总超时分离——总超时默认 1h 封顶（`DISPATCH_DEFAULT_TIMEOUT_MS`，R11-3②），显式 `timeoutMs:0` 才无限。
- GET 类（任务/需要你/召回）幂等：网络/5xx 默认重试 1 次退避，401/4xx 不重试。
- 响应防御：JSON 逐块帽 `JSON_CAP` 2MiB、SSE 单行帽 `SSE_LINE_CAP` 256KiB / 单事件累积总帽 `SSE_EVENT_CAP`=`JSON_CAP`（2MiB 字符口径）/ 累计文本 `TEXT_CAP` 200,000 字符 / 事件数 `EVENT_CAP` 10000 / cards 留存张数帽 `CARD_CAP=1000`（超帽 `truncated=true`+`cards_dropped` 计数，R11-2）；
  任务/召回形状容错（数组或 `{tasks|items|results:[...]}`），归一化字段截断限型、**不保留 `raw`**（R11-2 移除、R12 复评实证，前端只读归一化字段）。R12-1 已落地、R13 复评实证真闭：dispatch `feed` 行切分走 providers 单源 `SseLineBuffer` 线性化（口径见 §0 登记行）；id 超长截断哈希后缀+`cards_id_truncated` 计数、失败 partial 同带明说账（R12-2，R13 实证）。
- **响应 body 帽（R10-1 已落地，集成回核）**：JSON_CAP
  是逐块帽不是读后判——`readJson`、错误体、pair/probe/tasks
  全部经 `readBodyCapped` 逐块计数（帽 `JSON_CAP` 2MiB，
  CL 预检超帽零读 cancel，超帽断流并明说分类错误，不静默
  截断当成功；sync recall/flush 同口径帽
  `SYNC_RESPONSE_MAX_BYTES` 2MiB，登记见后端契约 M7）；
  guard timer/共享 abort 竞速罩 fetch 头 + body 读取全程，
  headers 返回后不清 timer，body 慢滴/挂死在 timeoutMs 内
  settle（GET 重试口径不变，超时不无限重试）；dispatch
  错误体逐块帽 `JSON_CAP` 2MiB、无流式兜底逐块帽 8MiB
  （`SSE_FALLBACK_CAP`，禁止整包 `res.text()` feed），
  流式 `dataLines` 累积总帽 `SSE_EVENT_CAP`=`JSON_CAP`
  （2MiB 字符口径，单行 `SSE_LINE_CAP` 256KiB 之外另设，
  永不发空行的 data: 行不许无限累积，超限明说拒绝带
  partial；idle 120s 被 chunk 重置不构成总长界）。无 reader
  的 fake/旧环境 `res.json()` 兜底序列化超帽仍拒绝，明说
  不冒充有界。迁桥波本口径未回潮：桥队列界 2MiB 是窗口界
  非总量界，生产者快过消费者先于逐块帽断流时队列超限标记
  映射回 oversize 同分类（dispatch 为 stream-broken
  `oversize-body` 带 partial），不误报 read-failed/network；
  挂死/取消经 abort→cancel 原生同口径 settle。帽与迁桥
  落地均不等于真主机已通，真主机联调/真机未验照旧记账。
- `model` 未知时省略字段（不发 `null` 赌主机容错）；`conversation_id` 缺省生成
  并回传供续聊。messages 校验：非空、role 合法、content 字符串、总量上限。

### 4.1 私密模式闸（fail-closed，v2）

单一真相源 `llm_cfg.privateMode`（M6 落盘），与 M6/M7 同闸，失败方向为关：

| 判定 | 条件 | dispatch/recallHost |
|---|---|---|
| `on` 确认开启 | 已水合、配置可解析、privateMode=true（或注入判定返回 true） | 拒绝，`gov/rejected` detail=`private-mode-paused` |
| `off` 确认关闭 | 已水合、配置可解析（或确无配置）、privateMode≠true（或注入返回 false） | 放行 |
| `unknown` 无法确认 | 未水合/水合失败/配置解析失败/形状非法/privateMode 非布尔/读抛错/注入判定抛错或返回非布尔 | **拒绝并明说原因**，`gov/rejected` detail=`private-mode-unknown`，绝不默认放行 |

`health.private_mode_paused` 对 on/unknown 均为 true，另以
`private_mode_unknown`+`private_gate_reason` 区分；`connection.privateMode`
对 unknown 返回 true，M7 sync 同闸暂停（队列留存）。探活/任务列表为
无内容读不在此闸；pair/configureManual 为用户显式配置动作不在此闸
（token 只发用户当场确认的主机地址）。

## 5. 错误码（M9 增量，提议协调者并入 errors.js 冻结枚举）

`connect/not-configured`、`connect/auth`、`connect/offline`、`connect/timeout`、
`connect/server`、`connect/bad-response`、`connect/busy`、`connect/aborted`、
`connect/stream-broken`（带 partial）、`connect/pairing-invalid`、
`connect/pairing-expired`、`connect/pairing-rejected`、
`connect/fingerprint-mismatch`、`connect/endpoint-missing`、`connect/weak-token`、
`connect/bad-transition`（状态机非法转移，v2 新增，现定义于
`connect/constants.js`，提议协调者并入 errors.js 冻结表）；私密闸拒绝复用
`gov/rejected`（detail=`private-mode-paused|private-mode-unknown`，§4.1）；
端点不安全复用 `security/insecure-url`。错误 message 中文可读、过 M8 `redact`
且精确抹除当前 token/配对码；`detail` 字段给机器可读细分
（`refused|timeout|dns|tls|http-404|...`，供诊断分流）。

## 6. 诊断与引导（按形态分流，`diagnose()` / `deploymentGuide()`）

`deploymentGuide()` 返回三档结构化数据（成本量级明说、步骤、形态）供前端渲染；
`diagnose()` 按当前 form + 最近错误 detail 给 `{form, tier, likely_causes[], steps[]}`：

- **lan 不通**：手机与主机是否同一 Wi-Fi/网段 → 主机是否只绑 127.0.0.1
  （改绑 0.0.0.0 或 `tailscale serve`，见 §0）→ 防火墙 → 主机 IP 是否被 DHCP
  换掉（建议固定 IP/mDNS 名）→ 路由器 AP 隔离 → http 被 Android cleartext 拦
  （改 https/serve）。
- **tailscale 不通**：手机 Tailscale 是否在线 → 主机是否在 tailnet 在线 →
  `tailscale serve` 是否开启 → ACL 是否放行 → MagicDNS 名是否写对。
- **domain 不通**：DNS 解析 → 证书过期/链不全 → 反代与云防火墙/安全组 →
  鉴权 token 是否轮换（公网面只开 https+强 token，管理面不暴露）。
- **auth-failed（任意形态）**：token 错误/已轮换/配对被主机撤销 → 重新扫码配对
  或手动更新 token；飞书 session 过期则重新登录（App 内不推荐此路径）。
- **loopback 填错**：127.0.0.1 在手机上是手机自己，改填局域网/Tailscale 地址。

检测边界明说：浏览器 fetch 的网络错误不区分 refused/timeout/DNS/TLS，
`detail` 只能在运行时暴露 cause code 时细分；原生桥错误带异常
类名（ConnectException/UnknownHostException/SSLException/
SocketException），`networkDetail` 据此细分 refused/dns/tls/
reset，桥面诊断分流比 Web 回落面更准，但仍是排查清单排序
依据、不是断言根因。真机/真主机验证归协调者联调，本模块
mock 覆盖全状态机与错误路径（含桥通道对抗套件）。

## 7. 与 M7 sync 的注入形状（已对齐 sync.js 现有消费面）

```js
configureSync({ connection: connect })
// connect 提供：getState()->state 词表（§2，sync 门控 unpaired/connecting/
//   pairing/offline/auth-failed）、configured、getBase()、getAuthHeaders()、
//   onAuthFailure()（M7 收到 401 时上报，M9 置 auth-failed 统一恢复）
```

依赖：`errors.js`（SaError）、`security.js`（secureStore/redact/validateEndpoint/
classifyHost）；R10-1 起另依赖 `providers.js`（M11）的
`readBodyCapped`/`cancelResponseBody`，R12-1 起 dispatch 另用
同源 `SseLineBuffer`（同边扩面、无新边）——具体为 `connect/http.js`
与 `connect/dispatch.js` 两处 import（R11 对账登记，后端契约
§5 依赖图 connect/* 行同步；helper 寄居 M11、外部消费者五处
清单与 P3 记账见后端契约 §4 M11，迁出时同步改本行）。迁桥波
另依赖 `native-http.js`（M12）：工厂组装层 `resolveOutboundFetch`
解析默认通道，http/dispatch 引队列超限标记映射 oversize
（后端契约 §5 同步登记）。M7 sync 同波迁桥（`syncState.transport`
明说通道），与 connect 共用同一桥、互不 import。
工厂 `createConnect(deps)` 供测试注入
（secureStore/fetchImpl/now/random/timers/autoProbe/autoReconnect）；
单例 `connect` 为默认环境组装。无环：connect 不 import sync/memory/llm。

## 8. 文件拆分（v2，R2 P1-11）

原 `connect.js` 1524 行单文件（上帝模块、无转移表）拆为工厂组装 +
九个职责子模块，**对外导出 API 不变**（仅新增 `CONNECT_TRANSITIONS`/
`isLegalConnectTransition` 导出与 `CONNECT_ERR.BAD_TRANSITION` 码）：

| 文件 | 职责 |
|---|---|
| `connect.js` | 工厂组装：状态/健康度（含 transport 通道明说）/订阅、重连退避、探活、配置生命周期（手动/配对/解除/断开）、任务面、水合、公共面与单例；出站通道按请求解析（桥优先/Web 回落/飞书 cookie 例外，迁桥波） |
| `connect/constants.js` | 错误码别名、主机端点清单、内部上限 |
| `connect/state-machine.js` | 状态词表、显式转移表、转移守卫 |
| `connect/endpoint.js` | 地址形态分类与端点校验（含 LAN http 明说） |
| `connect/pairing.js` | 配对 payload 解析/编码、指纹归一化（纯函数） |
| `connect/guide.js` | 部署三档引导、按形态诊断（纯函数） |
| `connect/normalize.js` | 任务/召回防御式归一化（纯函数） |
| `connect/private-gate.js` | 私密闸三态判定（fail-closed） |
| `connect/http.js` | HTTP 基础层：鉴权头/超时取消（timer 罩 body 全程，R10-1）/错误分类（桥异常类名细分+队列超限映射 oversize，迁桥波）/GET 有界重试/body 逐块帽（readBodyCapped） |
| `connect/dispatch.js` | SSE 派单：事件归一化、partial、idle/总超时、错误体/兜底逐块帽+dataLines 总帽（R10-1）；桥队列超限映射 oversize-body 带 partial（迁桥波） |

子模块不持有连接状态：http/dispatch 经 ctx 回调工厂的
noteSuccess/noteFailure（代际+转移表守卫在工厂内）。依赖无环：
子模块依赖 errors/security/constants 与彼此的纯函数层，
其中 http/dispatch 另依赖 `providers.js`（M11）的
`readBodyCapped`/`cancelResponseBody`（R10-1 新增边，R11
对账登记；dispatch 另用 `SseLineBuffer`，R12-1 同边扩面；
旧表述「只依赖 errors/security/constants」作废），迁桥波
另依赖 `native-http.js`（M12）队列超限标记，工厂组装层
依赖其 `resolveOutboundFetch`。
connect 不 import sync/memory/llm（§7）。
