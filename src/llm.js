// BYOK 模型接入：用户自己的模型 API（OpenAI 兼容 /chat/completions）
// 独立 App 的定义是不依赖自家主机；LLM 走用户 API，记忆库本体不出手机，
// 发给模型的只有当次对话 + 本地召回的记忆片段。
const KEY = 'sa_llm_v1';
export const llm = {
  get cfg() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } },
  get configured() { const c = this.cfg; return !!(c.base && c.key && c.model); },
  save(cfg) { localStorage.setItem(KEY, JSON.stringify(cfg)); },
  clear() { localStorage.removeItem(KEY); },
};

export async function chatStream(messages, onDelta) {
  const { base, key, model } = llm.cfg;
  const res = await fetch(`${base.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, messages, stream: true }),
  });
  if (!res.ok || !res.body) throw new Error(`模型 API 返回 ${res.status}`);
  const reader = res.body.getReader(); const dec = new TextDecoder();
  let buf = '', full = '';
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n'); buf = lines.pop();
    for (const line of lines) {
      const t = line.trim();
      if (!t.startsWith('data:')) continue;
      const data = t.slice(5).trim();
      if (data === '[DONE]') continue;
      try {
        const j = JSON.parse(data);
        const d = j.choices?.[0]?.delta?.content || '';
        if (d) { full += d; onDelta(d); }
      } catch { /* keepalive */ }
    }
  }
  return full;
}

// 用用户模型做记忆抽取（dream 整理层）；失败静默降级到规则层
export async function extractByLLM(userText, assistantText) {
  if (!llm.configured) return [];
  const { base, key, model } = llm.cfg;
  try {
    const res = await fetch(`${base.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model, stream: false,
        messages: [
          { role: 'system', content: '从对话中抽取值得长期记住的用户事实/偏好/关系，每条一句话。只输出 JSON 数组，形如 ["..."]，没有就输出 []。不要抽取一次性闲聊。' },
          { role: 'user', content: `用户：${userText}\n助理：${assistantText}` },
        ],
      }),
    });
    if (!res.ok) return [];
    const j = await res.json();
    const text = j.choices?.[0]?.message?.content || '[]';
    const m = text.match(/\[[\s\S]*\]/);
    const arr = m ? JSON.parse(m[0]) : [];
    return Array.isArray(arr) ? arr.filter(x => typeof x === 'string' && x.trim()) : [];
  } catch { return []; }
}
