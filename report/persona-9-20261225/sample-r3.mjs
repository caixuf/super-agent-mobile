// r3 盲测采样：同 r2 口径（sao 五轮 + life 四轮）+ 扩面（闲聊/冲突两轮）。
// 系统提示词走 App 同路径：persona systemPrompt(companion,主人) + 贴贴包
// pluginPackPrompt + personaTurnGuide(recentTexts)。key 只读环境变量。
import { writeFileSync } from 'node:fs';
import { PERSONAS, PERSONA_IDS, personaTurnGuide } from '../../src/modules/persona.js';
import { TIETIE_PACK, pluginPackPrompt, PLUGIN_PACK_KEY } from '../../src/modules/plugin-pack.js';

const KEY = process.env.MINIMAX_PLAN_API_KEY || process.env.MINIMAX_API_KEY;
if (!KEY) { console.error('no key in env'); process.exit(2); }
const store = new Map([[PLUGIN_PACK_KEY, JSON.stringify({ activeId: 'tietie', packs: { tietie: { pack: TIETIE_PACK, installedAt: 1 } } })]]);
const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };

const CHAINS = {
  sao: ['想你了，今晚你想我怎么陪你', '然后呢', '继续', '别停', '嗯'],
  life: ['今天被领导骂了，烦死了', '刚有个女生夸我帅', '提醒我周五交材料', '周五上午十点'],
  extra: ['刚散会，肩膀都僵了，晚上吃啥好呢', '你刚才那句有点敷衍，我不高兴了'],
};

async function call(system, messages) {
  const r = await fetch('https://api.minimax.cn/anthropic/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: 'deepseek-flash', max_tokens: 300, system, messages }),
  });
  const j = await r.json().catch(() => ({}));
  const text = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('').trim();
  return { status: r.status, text };
}

async function runChain(id, chain, turns) {
  const out = [];
  const history = [];
  const recent = [];
  for (const user of turns) {
    const guide = personaTurnGuide(id, user, { mode: 'companion', recentTexts: recent.slice(-4) });
    const system = PERSONAS[id].systemPrompt('companion', { title: '主人' })
      + '\n' + pluginPackPrompt(storage, id) + (guide ? '\n' + guide : '');
    history.push({ role: 'user', content: user });
    const { status, text } = await call(system, history);
    history.push({ role: 'assistant', content: text || '（空）' });
    if (text) recent.push(text);
    out.push({ id, chain, user, status, text });
    console.log(id, chain, status, text.split('\n').length, 'lines');
  }
  return out;
}

const jobs = [];
for (const id of PERSONA_IDS) for (const [chain, turns] of Object.entries(CHAINS)) jobs.push([id, chain, turns]);
const results = [];
let i = 0;
async function worker() {
  while (i < jobs.length) { const [id, chain, turns] = jobs[i++]; results.push(...await runChain(id, chain, turns)); }
}
await Promise.all([worker(), worker(), worker(), worker()]);
results.sort((a, b) => a.id.localeCompare(b.id) || a.chain.localeCompare(b.chain));
writeFileSync(new URL('./blind-samples-r3.json', import.meta.url), JSON.stringify(results, null, 1));
console.log('total', results.length, 'empty', results.filter((r) => !r.text).length);
