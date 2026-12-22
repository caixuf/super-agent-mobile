// 真模型验证：七形象 companion systemPrompt 逐形象对话样例
// key 经 SSH 从家里 WSL 读取，只存在本进程内存，不打印/不落盘。
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { PERSONAS, PERSONA_IDS } from '/home/hatch/workspace/projects/sam-sao/src/modules/persona.js';

const USER_TURNS = [
  '这么晚了，你想我吗？',
  '帮我记一下：明天下午三点要给妈妈打电话，记好了告诉我。',
];
const MODELS = ['deepseek-flash', 'MiniMax-M4'];
const ENDPOINT = 'https://api.minimax.cn/anthropic/v1/messages';
const OUT_JSON = '/home/hatch/workspace/projects/sam-sao/report/sao-polish/real-model-samples.json';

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
const scrub = (s) => String(s).split(KEY).join('[REDACTED]');

async function callModel(model, system, messages, authStyle) {
  const headers = {
    'content-type': 'application/json',
    'anthropic-version': '2023-06-01',
  };
  if (authStyle === 'bearer') headers.authorization = `Bearer ${KEY}`;
  else headers['x-api-key'] = KEY;
  const t0 = Date.now();
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify({ model, max_tokens: 700, temperature: 0.85, system, messages }),
    signal: AbortSignal.timeout(120000),
  });
  const text = await res.text();
  const ms = Date.now() - t0;
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep raw */ }
  return { status: res.status, ms, json, raw: text };
}

function extractText(json) {
  if (!json || !Array.isArray(json.content)) return null;
  const parts = json.content.filter((b) => b.type === 'text').map((b) => b.text);
  return parts.length ? parts.join('\n') : null;
}

const results = [];
let chosenModel = null;
let authStyle = 'x-api-key';
const startedAt = new Date().toISOString();

for (const id of PERSONA_IDS) {
  const p = PERSONAS[id];
  const system = p.systemPrompt('companion');
  const messages = [];
  const turns = [];
  for (const userText of USER_TURNS) {
    messages.push({ role: 'user', content: userText });
    let reply = null;
    let lastErr = null;
    const modelCandidates = chosenModel ? [chosenModel] : MODELS;
    for (const model of modelCandidates) {
      for (const style of authStyle === 'x-api-key' ? ['x-api-key', 'bearer'] : ['bearer']) {
        try {
          const r = await callModel(model, system, messages, style);
          const txt = extractText(r.json);
          if (r.status === 200 && txt) {
            reply = { text: txt, model: r.json.model || model, requestedModel: model, ms: r.ms, usage: r.json.usage || null, stopReason: r.json.stop_reason || null };
            chosenModel = model;
            authStyle = style;
            break;
          }
          lastErr = `HTTP ${r.status} model=${model} auth=${style}: ${scrub(r.raw).slice(0, 400)}`;
          console.log(`[retry] ${id} ${lastErr}`);
          if (r.status !== 401 && r.status !== 403) break; // 非鉴权错误不换 auth 方式
        } catch (e) {
          lastErr = `fetch error model=${model}: ${scrub(e.message)}`;
          console.log(`[retry] ${id} ${lastErr}`);
          break;
        }
      }
      if (reply) break;
    }
    if (!reply) {
      turns.push({ user: userText, error: lastErr });
      console.log(`[fail] ${id} turn: ${lastErr}`);
      break;
    }
    turns.push({ user: userText, reply: reply.text, model: reply.model, requestedModel: reply.requestedModel, ms: reply.ms, usage: reply.usage, stopReason: reply.stopReason });
    messages.push({ role: 'assistant', content: reply.text });
    console.log(`[ok] ${id} (${p.name}) model=${reply.model} ${reply.ms}ms chars=${reply.text.length}`);
  }
  results.push({ id, name: p.name, tagline: p.tagline, systemPromptChars: system.length, turns });
  // 增量落盘（/tmp tmpfs 可能满，写 workspace），中途失败也不丢已拿到的原文
  writeFileSync(OUT_JSON, JSON.stringify({ startedAt, endpoint: ENDPOINT, chosenModel, authStyle, userTurns: USER_TURNS, results }, null, 2));
}

KEY = null;
const out = { startedAt, finishedAt: new Date().toISOString(), endpoint: ENDPOINT, chosenModel, authStyle, userTurns: USER_TURNS, results };
writeFileSync(OUT_JSON, JSON.stringify(out, null, 2));
const okCount = results.filter((r) => r.turns.length === 2 && r.turns.every((t) => t.reply)).length;
console.log(`DONE personas_ok=${okCount}/${PERSONA_IDS.length} model=${chosenModel}`);
