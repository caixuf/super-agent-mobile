// 可选同步通道（连主机只是增强，不是使用前提）
// 已一手核实家里 super-agent 真实端点（2026-12-21，main d028f337）：
//   POST /api/chat/stream        {conversation_id, messages:[{role,content}], model} SSE
//   GET  /api/tasks              任务列表（Workbench 只读）
//   GET  /api/tasks/pending      待处理/需要你
//   GET  /api/memories/recall?q=&limit=&depth=&scope=   主机记忆召回
//   GET  /api/memories/lifecycle 记忆生命周期
//   鉴权: admin token（Authorization: Bearer）或飞书 session cookie(+CSRF)
//   注意: 家里 Workbench 现绑 127.0.0.1:8765，手机直连需主机改绑/Tailscale serve，属可选同步前置。
const KEY = 'sa_sync_v1';
export const sync = {
  get cfg() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } },
  get configured() { return !!this.cfg.base; },
  save(cfg) { localStorage.setItem(KEY, JSON.stringify(cfg)); },
  clear() { localStorage.removeItem(KEY); },
};
function headers() {
  const { token } = sync.cfg;
  return token ? { Authorization: `Bearer ${token}` } : {};
}
export async function fetchHostTasks() {
  const { base } = sync.cfg;
  const res = await fetch(`${base.replace(/\/$/, '')}/api/tasks`, { headers: headers() });
  if (!res.ok) throw new Error(`主机返回 ${res.status}`);
  return res.json();
}
export async function fetchHostRecall(q) {
  const { base } = sync.cfg;
  const res = await fetch(`${base.replace(/\/$/, '')}/api/memories/recall?q=${encodeURIComponent(q)}&limit=10`,
    { headers: headers() });
  if (!res.ok) throw new Error(`主机返回 ${res.status}`);
  return res.json();
}
