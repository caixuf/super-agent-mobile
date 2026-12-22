// 真模型样本：line-gen 全场景（key 经 SSH 从家里 WSL 读，只在内存，不落盘）
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createLineGen } from '../../src/modules/line-gen.js';
function fetchKey() {
  const proxy = new URL(process.env.HTTPS_PROXY);
  const auth = proxy.username
    ? `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`
    : '';
  const proxyCmd = `socat - PROXY:${proxy.hostname}:%h:%p,proxyport=3130${auth ? `,proxyauth=${auth}` : ''}`;
  const out = execFileSync('ssh', [
    '-o', 'ConnectTimeout=20', '-o', 'BatchMode=yes',
    '-o', `UserKnownHostsFile=${process.env.HOME}/.ssh/known_hosts`,
    '-o', `ProxyCommand=${proxyCmd}`,
    'caixuf@100.112.189.30',
    '-i', `${process.env.HOME}/.ssh/id_ed25519`,
    '-o', 'IdentitiesOnly=yes',
    "sed -n 's/^MINIMAX_PLAN_API_KEY=//p' ~/.config/litellm/proxy.env | head -1",
  ], { encoding: 'utf8', timeout: 60000 });
  const key = out.trim().replace(/^["']|["']$/g, '');
  if (!key) throw new Error('MINIMAX_PLAN_API_KEY 为空或未找到');
  return key;
}
let KEY = fetchKey();
const MODEL = 'MiniMax-M4';
async function complete(messages, opts = {}) {
  const system = messages.find(m => m.role === 'system')?.content || '';
  const rest = messages.filter(m => m.role !== 'system');
  const t0 = Date.now();
  const res = await fetch('https://api.minimax.cn/anthropic/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', authorization: `Bearer ${KEY}` },
    body: JSON.stringify({ model: MODEL, max_tokens: opts.maxTokens || 400, temperature: 0.9, system, messages: rest }),
    signal: AbortSignal.timeout(120000),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(`http ${res.status}`), { code: `http-${res.status}` });
  const text = (json?.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  complete.lastMs = Date.now() - t0;
  return text;
}
const mem = new Map();
const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
const gen = createLineGen({ complete, storage, contextFor: (id) => ({ moodLabel: '心情不错', title: { xiaotao: '哥哥', lanjie: '乖', shuangxu: '你这个人', nuanjie: '乖乖', 'tu-er': '哥哥', 'xiao-emo': '我的猎物', qingchun: '你' }[id] || '你' }) });
const cases = [
  { label: '朋友圈日常·小桃暧昧', personaId: 'xiaotao', mode: 'companion', scene: 'moment-daily', facts: '时段：afternoon', fallback: '兜底' },
  { label: '朋友圈想念·小桃暧昧', personaId: 'xiaotao', mode: 'companion', scene: 'moment-miss', facts: '时段：evening', fallback: '兜底' },
  { label: '朋友圈吃醋·澜姐暧昧', personaId: 'lanjie', mode: 'companion', scene: 'moment-jealous', facts: '事件类型：jealous', fallback: '兜底' },
  { label: '朋友圈庆祝·霜序暧昧', personaId: 'shuangxu', mode: 'companion', scene: 'moment-celebrate', facts: '你们的亲密度刚升到「心动」', fallback: '兜底' },
  { label: '评论回复·小桃（他夸好看）', personaId: 'xiaotao', mode: 'companion', scene: 'moment-reply', facts: '你刚发的动态：「今天的云软乎乎的」；他的评论：「这张好好看，心动了」', fallback: '兜底' },
  { label: '评论回复·夜魅（他说累）', personaId: 'xiao-emo', mode: 'companion', scene: 'moment-reply', facts: '你刚发的动态：「夜色正好」；他的评论：「今天加班到现在，好累」', fallback: '兜底' },
  { label: '主动问候·小桃暧昧（久未聊）', personaId: 'xiaotao', mode: 'companion', scene: 'greeting', facts: '时段：evening；你们约 9 小时没聊了', fallback: '兜底' },
  { label: '主动问候·晴晴助理档', personaId: 'qingchun', mode: 'assistant', scene: 'greeting', facts: '时段：morning；你们刚聊过不久', fallback: '兜底' },
  { label: '主动通知想念·暖姐暧昧', personaId: 'nuanjie', mode: 'companion', scene: 'proactive-idle', facts: '你们已经好几个小时没说话了', fallback: '兜底' },
  { label: '主动通知提醒·小桃（事实校验）', personaId: 'xiaotao', mode: 'companion', scene: 'proactive-reminder', facts: '提醒事项：「给妈妈打电话」，还有不到半小时', mustInclude: ['给妈妈打电话'], fallback: '兜底' },
  { label: '催睡·绒绒暧昧', personaId: 'tu-er', mode: 'companion', scene: 'proactive-late-night', facts: '现在快到休息时间了，他今晚还在用手机', fallback: '兜底' },
];
const samples = [];
for (const c of cases) {
  const r = await gen.generate({ ...c, maxChars: 140 });
  samples.push({ label: c.label, scene: c.scene, persona: c.personaId, mode: c.mode, source: r.source, reason: r.reason || null, ms: complete.lastMs, text: r.text });
  console.log(`${c.label} [${r.source}${r.reason ? ':' + r.reason : ''} ${complete.lastMs}ms] ${r.text}`);
}
const micro = await gen.refreshMicro('xiaotao', 'companion', { force: true });
console.log('micro refresh', micro, `${complete.lastMs}ms`);
const microSamples = {};
for (const kind of ['remembered', 'taskDone', 'needYou', 'accepted', 'done', 'failed', 'hero-morning', 'hero-night', 'flavorOpen', 'flavorClose']) {
  microSamples[kind] = [0, 1, 2].map(i => gen.microLine('xiaotao', 'companion', kind, '兜底', i).text);
  console.log(`micro ${kind}: ${microSamples[kind].join(' / ')}`);
}
const out = { model: MODEL, at: new Date().toISOString(), samples, micro: microSamples };
writeFileSync(new URL('./real-model-samples.json', import.meta.url),
  JSON.stringify(out, null, 2).split(KEY).join('[REDACTED]'));
console.log('written');
