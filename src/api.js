// 后端适配层：只认这里，接口变动只改这里。未配置后端时明确走演示模式。
export const backend = {
  get base() { return localStorage.getItem('sa_base_url') || ''; },
  get token() { return localStorage.getItem('sa_token') || ''; },
  get configured() { return !!this.base; },
};

export async function sendChat(text, onDelta) {
  if (!backend.configured) {
    const demo = `（演示模式，未连后端）收到啦：「${text}」。在「我的 → 后端连接」填上 super-agent 地址，我就能真干活了 ♡`;
    for (const ch of demo) { onDelta(ch); await new Promise(r => setTimeout(r, 12)); }
    return { demo: true };
  }
  const res = await fetch(`${backend.base.replace(/\/$/, '')}/api/chat/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(backend.token ? { Authorization: `Bearer ${backend.token}` } : {}) },
    body: JSON.stringify({ message: text }),
  });
  if (!res.ok || !res.body) throw new Error(`后端返回 ${res.status}`);
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n'); buf = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      try { const j = JSON.parse(line.slice(5)); onDelta(j.delta || j.text || j.content || ''); }
      catch { onDelta(line.slice(5)); }
    }
  }
  return { demo: false };
}
