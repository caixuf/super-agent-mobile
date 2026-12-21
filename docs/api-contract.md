# 后端 API 复用契约

移动端只认这一层适配（`src/api.js`），后端接口变动只改适配层。

- 配置：`localStorage.sa_base_url`（如 Tailscale 地址 `http://100.x.x.x:8765` 家里 / `:8787` 公司、guanguan），`sa_token` 鉴权头。
- 聊天：`POST {base}/api/chat/stream`，SSE 流式（主仓已有此端点，2026-12-15 验收记录）。请求体字段以主仓当前实现为准，联调时对齐，未联调前不冒充。
- 任务/状态：走 Workbench 只读 API（任务列表、需要你确认），端点联调时逐个核对后写入本表。
- 降级：未配置 base 或请求失败 → 本地演示回复，UI 明说「演示模式，未连后端」，绝不假装真回复。
- 安全：token 只存设备本地；生产 guanguan 只读/派单走既有鉴权，不在移动端硬编码任何凭据。
