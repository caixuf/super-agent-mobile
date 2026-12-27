# 小桃局域网借能力链路真调试（2026-12-27 13:51–14:07 CST，阶段报告）

结论：**链路层已打通到 tailnet，借能力只读三件真回执齐，delegate 真派单
已受理并回进度、终态卡在后端模型 429 限额（见下）；真机 App 内闭环顺延明说**——手机
Tailscale 节点离线 15 天、LAN 服务层未暴露，且不抢屏。未碰
guanguan/emily，未重启任何网关，未看聊天记录。

## 链路状态（实测，非推断）

| 面 | 结果 |
|---|---|
| 手机（OnePlus，v1.6.27 vc93，今晨装）LAN | `192.168.31.135`，ping 主机 `192.168.31.79` 通，avg 15ms |
| 主机 LAN 8765 | 手机 curl `192.168.31.79:8765` = 000 不通：Workbench 只绑 WSL `127.0.0.1:8765`（pid 780，12-25 起），WSL NAT 无 LAN 转发；Windows interop exe 无执行位，portproxy 路走不通 |
| 手机 Tailscale | 节点 `16`（100.83.94.66）offline last seen 15d |
| **已打通：tailnet TCP serve** | 家里 WSL `sudo tailscale serve --bg --tcp=8765 tcp://127.0.0.1:8765` 已启用（可逆：`tailscale serve --tcp=8765 off`）。`http://100.112.189.30:8765` / `caixuf-wsl.tailf57a00.ts.net:8765`，tailnet only。HTTPS serve 未启用（tailnet 未开 Serve 功能，需用户点启用链接），TCP serve 不需证书，App cleartext 已放行 |
| tailnet 可达实证 | 本机经 tunnel proxy 打 `100.112.189.30:8765/api/tasks/pending` → 401 unauthorized（服务真到、鉴权门真在），0.70s；家里本机同路 401 |
| 配对 `POST /api/pair` | 带 admin token 实打 **404 api_not_found**：主机仍未实现，提案状态不变。App `pair_device` available=false 明说不可用，不假成功 |
| 记忆同步 `POST /api/memories/sync`、`GET /api/health` | 带 token 实打均 404，同上。过渡期只能手动填地址+admin token（借管理员凭据，连接中心文案已明说） |

## 借能力真回执（mobile 代码原样 × 真后端，token 只在家里注入）

`scripts/tool-layer-host-verify.mjs` 在家里 WSL 跑当前仓代码：

| 工具 | 结果 |
|---|---|
| probe（`GET /api/tasks/pending`） | connected，latency 9ms |
| `needs_you` | ok，count 0 |
| `task_status` | ok，count 10 |
| `host_recall('super-agent')` | ok，count 37 |
| `delegate_task` 轻探针（只回复一句） | 第一轮被验证脚本假 storage 桩拦下（queue-storage，见修复）；修后走 tailnet 地址重跑：**accepted=true，accepted→progress×6 回执真到**，终态 unknown——后端模型 HTTP 429 `GoUsageLimitError`（OpenCode Go 月限额，3d9h 后重置），重试 3 次仍限流。App 正确落 unknown 不重复派（防双派纪律实证）。链路通、派单通，差后端模型额度 |
| `pair_device` / `memory_sync` | 注册表 available=false，模型不可见、调用明说提案未实现（与主机 404 一致） |

A 方案口径核对：工具注册表六件（delegate_task/task_status/needs_you/
host_recall 可用 + memory_sync/pair_device 提案不可用），后端只回
事实、说话的只有小桃；连接中心/工具层无后端 bot 形象、无后端会话
露出。后端零特供：全程复用 Workbench `/api/*`，未新增 mobile 端点。

## 修复（本线）

1. `scripts/tool-layer-host-verify.mjs`：storage 假桩（get 恒 null）
   在账本回读校验落地后必让 delegate 以 queue-storage 拒绝——真主机
   联调工具自己坏了。改 Map 真存真读；加 pair_device/memory_sync
   明说不可用检查；delegate 未受理时不再空等 240s；分段打印。
2. 并行线同仓推进中：run_code 注册表新增后 `tests/tool-layer.test.mjs`
   期望清单已由该线提交补齐（5c88720/d879702），本线未重复提交。
   本地 `tool-layer+connect` 98/98 绿（并行提交前实测）。

## 卡点与砍法（真机闭环差什么）

1. **手机开 Tailscale**（用户动作，1 分钟）：节点离线 15 天。开后
   App 连接中心填 `http://100.112.189.30:8765` + admin token，
   probe→host_recall→delegate 轻任务真机验，截图留证。
   这是当前最短路，不依赖 LAN 暴露。
2. LAN 直连（192.168.31.79:8765）要 Windows 管理员
   `netsh interface portproxy add v4tov4 listenport=8765 connectaddress=127.0.0.1 connectport=8765`
   + 防火墙放行，或 WSL 改 mirrored 网络（需重启 WSL，扰动大，不推荐）。
   注意 LAN 暴露的是 admin token 服务面，同网段可嗅探明文 token，
   tailnet 路更稳，LAN 只作备选。
3. delegate 终态卡后端模型额度：家里 bot1 当前模型 OpenCode Go 月限额
   已满（429，约 3.4 天后重置）。换模型/等重置后复测终态即可，
   mobile 链路与派单受理已证通；不要在 App 侧加重试（非幂等防双派）。
4. 配对/记忆同步端点仍是后端通用缺口提案，未落地前手动 token 兜底。

## 复现

家里 WSL：`set -a; . ~/.config/superagent/workbench/workbench.env; set +a`
后 `SAM_HOST_BASE=http://100.112.189.30:8765 node scripts/tool-layer-host-verify.mjs`
（需 mobile 仓代码在家里）。本报告不含任何凭据。
