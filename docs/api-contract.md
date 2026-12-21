# 接口契约（v2 独立 App）

## 本地（权威端在手机）
- 记忆：src/memory.js — add/recall/list/correct/forget/approve/stats，墓碑防同步复活
- 抽取：规则层本地跑；模型抽取进候选，面板确认后转正（未验证不直接 active）
- 聊天：src/llm.js BYOK OpenAI 兼容 POST {base}/chat/completions（stream SSE），
  系统提示注入本地召回 top5；key 只存本机 localStorage

## 可选主机同步（已一手核实 2026-12-21，家里 main d028f337，端点实打 401 非 404）
- POST /api/chat/stream {conversation_id, messages:[{role,content}], model} SSE
- GET /api/tasks / GET /api/tasks/pending
- GET /api/memories/recall?q=&limit=&depth=&scope=
- GET /api/memories/lifecycle
- 鉴权：admin token Bearer 或飞书 session cookie(+CSRF)
- 前置缺口：家里 Workbench 绑 127.0.0.1:8765，手机直连需改绑/Tailscale serve（可选同步才需要）
