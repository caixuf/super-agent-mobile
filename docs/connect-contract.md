# M9 connect 契约（连接 super-agent 后端，一等功能，2026-12-21）

> 用户拍板：「app 也可以连接 super agent 后端，就很好了」+「起码可以在家里用嘛，
> 不行的话他自己买服务器」。连接从可选同步提升为一等功能，进双评审账
> （后端架构+状态机 / 可靠性+安全两席 ≥9.5，实现者不自评）。
> 双层产品口径见 `docs/capability-roadmap-muse-benchmark.md`：App 独立助理层
> 开箱完整可用；连接自部署 super-agent 解锁重活。**断连诚实降级回独立助理
> 模式，不设功能墙、不假装已连。**
> 落点：`src/modules/connect.js` + `tests/connect.test.mjs` + 本文档。
> 与 M7 sync 分工：M9 管连接/配对/派单/健康度，M7 只管记忆增量队列与合并；
> M7 经 `configureSync({ connection: connect })` 消费 M9（形状见 §7）。

## 0. 现状与诚实边界（不冒充已通）

| 面 | 状态 |
|---|---|
| 主机已核实端点（2026-12-21 家里实打，401 非 404，main d028f337） | `POST /api/chat/stream {conversation_id,messages,model}` SSE、`GET /api/tasks`、`GET /api/tasks/pending`、`GET /api/memories/recall?q=&limit=&depth=&scope=`、`GET /api/memories/lifecycle`；鉴权 admin token Bearer 或飞书 session cookie(+CSRF) |
| 配对端点 `POST /api/pair` | **提案契约，主机未实现**（§3）。主机返回 404 时客户端显式报错并引导手动配置，绝不假成功 |
| 健康/版本端点 | 主机无 `/api/health`（未核实存在）。探活走已核实的 `GET /api/tasks/pending`；版本读响应头 `x-super-agent-version`（提案）或配对响应，拿不到就是 `null`（明说 unknown，不编造） |
| 家里 Workbench 绑 `127.0.0.1:8765` | 手机直连不通是**预期卡点**：主机只听回环，局域网/Tailscale 地址连过去会被拒。解决二选一（引导文案+诊断见 §6）：① 主机改绑 `0.0.0.0:8765`（或局域网 IP）+ 防火墙放行；② `tailscale serve` 把 127.0.0.1:8765 映射为 tailnet 内 https（推荐，不改绑、不暴露公网）。真主机联调等协调者安排，本模块只用 mock server 验收 |
| TLS 指纹校验 | WebView `fetch` 无证书 pinning API，客户端**不能**在 TLS 层验指纹。指纹的用法是带外一致性校验（§3）：二维码携带主机指纹，配对响应回显指纹，客户端本地比对后才存 token。残差明说：这防「连错主机/被引到另一台主机」，不防能实时转发真主机响应的中间人；公网形态靠 HTTPS 证书体系兜底 |
| 飞书 session 鉴权 | 仅作次选：跨源 cookie 在 Capacitor WebView 大概率被第三方 cookie/CORS 策略拦，CSRF 头名 `X-CSRF-Token` 为假设（待主机侧确认）。App 主路径是 admin token / 配对长期 token |

## 1. 部署三档与连接形态（引导按档分流）

| 档位 | 形态 | 成本 | 连接方式 |
|---|---|---|---|
| 一档 家里部署 | 家里电脑/NAS/迷你主机 | 零新增成本（电费量级） | 局域网地址直连；出门 Tailscale 远程（免费档够用） |
| 二档 自购云服务器 | 云服务器常开 | 服务器月租量级（轻量云几十元/月起，按配置与流量浮动，引导页明说） | 域名+HTTPS，强制强鉴权，公网暴露面最小化 |
| 三档 只用 App | 独立助理层零部署 | 零 | 无需连接，随时可升级一/二档 |

地址形态 `form`（由 base URL 分类，`classifyEndpointForm`，二维码声明须与分类一致）：

| form | 判据 | tier | 安全规则 |
|---|---|---|---|
| `lan` | 私网 IPv4（10/8、172.16/12、192.168/16）、`.local` mDNS、单标签内网名、ULA/链路本地 IPv6 | 1 | http 允许+warning（同网段可嗅探；Android cleartext 仅放行 localhost，真机可能被原生层拦，推荐 https/Tailscale serve）；https 允许（自签证书会被 fetch 拒，诊断明说） |
| `tailscale` | `*.ts.net`、CGNAT 100.64/10、Tailscale IPv6 `fd7a:115c:a1e0::/48` | 1 | https 推荐（serve 自带证书）；http 允许+warning（WireGuard 隧道内加密，但 cleartext 策略同上） |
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
storage_backend, warnings[]}`。`subscribe(fn)` 订阅状态/健康变更（快照副本，
监听器异常不打断状态机）。配置代际（generation）守卫：配置变更后旧在途
请求的结果不许回写状态（防竞态把新连接打回 offline）。

## 3. 扫码配对协议（提案，主机侧待实现）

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

## 4. 主机能力面（已核实端点）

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

- 派单 SSE 事件归一化：文本增量（`delta/content/text/choices[0].delta.content`
  等常见形状）→ `{kind:'delta', text}`；卡片/任务进度（`type:card|task|progress`
  或带 `card/task` 对象）→ `{kind:'card', card:{id,title,status,progress,...}}`
  并累积进结果 `cards`（同 id 后到覆盖）；未知 JSON → `{kind:'raw', data}`（截断防爆）；
  `[DONE]`/注释行/keepalive 容忍，`\r\n` 与多行 `data:` 容忍。
- 派单**不自动重试**（非幂等，防重复派重活）；带 `Idempotency-Key` 头（提案，
  主机可忽略，将来支持后才谈安全重试）。流中断抛 `connect/stream-broken` 带
  `partial` 已生成文本；用户取消抛 `connect/aborted` 带 partial 且不改连接状态；
  idle 超时（默认 120s，派重活首字慢）与总超时（默认不限）分离。
- GET 类（任务/需要你/召回）幂等：网络/5xx 默认重试 1 次退避，401/4xx 不重试。
- 响应防御：JSON 2MB 上限、SSE 单行 256KB/累计文本 200k 字符上限；
  任务/召回形状容错（数组或 `{tasks|items|results:[...]}`），归一化保留 `raw`。
- `model` 未知时省略字段（不发 `null` 赌主机容错）；`conversation_id` 缺省生成
  并回传供续聊。messages 校验：非空、role 合法、content 字符串、总量上限。

## 5. 错误码（M9 增量，提议协调者并入 errors.js 冻结枚举）

`connect/not-configured`、`connect/auth`、`connect/offline`、`connect/timeout`、
`connect/server`、`connect/bad-response`、`connect/busy`、`connect/aborted`、
`connect/stream-broken`（带 partial）、`connect/pairing-invalid`、
`connect/pairing-expired`、`connect/pairing-rejected`、
`connect/fingerprint-mismatch`、`connect/endpoint-missing`、`connect/weak-token`；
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
`detail` 只能在运行时暴露 cause code 时细分；诊断给的是按形态排序的排查清单，
不是断言根因。真机/真主机验证归协调者联调，本模块 mock 覆盖全状态机与错误路径。

## 7. 与 M7 sync 的注入形状（已对齐 sync.js 现有消费面）

```js
configureSync({ connection: connect })
// connect 提供：getState()->state 词表（§2，sync 门控 unpaired/connecting/
//   pairing/offline/auth-failed）、configured、getBase()、getAuthHeaders()、
//   onAuthFailure()（M7 收到 401 时上报，M9 置 auth-failed 统一恢复）
```

依赖：`errors.js`（SaError）、`security.js`（secureStore/redact/validateEndpoint/
classifyHost）。工厂 `createConnect(deps)` 供测试注入
（secureStore/fetchImpl/now/random/timers/autoProbe/autoReconnect）；
单例 `connect` 为默认环境组装。无环：connect 不 import sync/memory/llm。
