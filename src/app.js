import { memory, extractByRules, embedState } from './memory.js';
import { warmupEmbed } from './embed.js';
import { llm, chatStream, extractByLLM } from './llm.js';
import { sync } from './api.js';

const $ = s => document.querySelector(s);
const now = new Date();
$('#dateChip').textContent = `☀ ${now.getMonth() + 1}月${now.getDate()}日 星期${'日一二三四五六'[now.getDay()]}`;
$('#taskDate').textContent = `${now.getMonth() + 1}月${now.getDate()}日 · 本地待办`;

function tab(name) {
  document.querySelectorAll('main').forEach(m => m.classList.toggle('on', m.id === `screen-${name}`));
  document.querySelectorAll('nav button[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
  if (name === 'memory') renderMemory();
}
document.querySelectorAll('nav button[data-tab]').forEach(b => b.onclick = () => tab(b.dataset.tab));
document.querySelectorAll('[data-goto]').forEach(el => el.onclick = () => tab(el.dataset.goto));

// ---- 双主题 ----
const themes = {
  xiaotao: { name: '小桃 ✓', sub: '在线 · 随时陪你', title: '下午好呀，<br>我是小桃 ♡', heroSub: '今天也要一起把生活<br>变得更美好哦～', img: 'assets/xiaotao-card-crop.jpg', avatar: 'assets/xiaotao-avatar.jpg', ph: '和 小桃 说点什么…', icon: '🌙' },
  nova: { name: 'Nova', sub: '超级智能体 · 在线', title: '晚上好，<br>我是 Nova', heroSub: '你的星际智能助手<br>本地记忆引擎已就绪', img: 'assets/nova-hero-crop.jpg', avatar: 'assets/nova-hero-crop.jpg', ph: '输入你的想法，与 Nova 对话…', icon: '🌸' },
};
function setTheme(key) {
  document.body.dataset.theme = key; const t = themes[key];
  $('#botName').textContent = t.name; $('#botSub').textContent = t.sub;
  $('#heroTitle').innerHTML = t.title; $('#heroSub').innerHTML = t.heroSub;
  $('#heroImg').src = t.img; $('#avatar').src = t.avatar; $('#input').placeholder = t.ph; $('#themeBtn').textContent = t.icon;
  localStorage.setItem('sa_theme', key);
}
const flip = () => setTheme(document.body.dataset.theme === 'nova' ? 'xiaotao' : 'nova');
$('#themeBtn').onclick = flip; $('#menuTheme').onclick = flip;
setTheme(localStorage.getItem('sa_theme') || 'xiaotao');

// ---- 模式条：独立本地模式明说，不假成功 ----
function refreshMode() {
  const online = navigator.onLine;
  const parts = [];
  parts.push(llm.configured ? `🤖 已接模型 ${llm.cfg.model}` : '🤖 未填模型 API（我的→模型 API）· 本地记忆可正常记/查');
  if (!online) parts.push('✈ 离线：记忆召回本地可用，聊天需联网');
  parts.push(embedState.ready ? '🧠 本地语义记忆就绪' : (embedState.error ? '🧠 语义模型未加载·关键词兜底' : '🧠 语义模型加载中…'));
  if (sync.configured) parts.push('🔌 主机同步已配置（可选增强）');
  $('#modeBar').textContent = parts.join('　');
  const s = memory.stats();
  $('#memCount').textContent = `已记住 ${s.active} 条 · 不出手机`;
}
window.addEventListener('online', refreshMode);
window.addEventListener('offline', refreshMode);

// ---- 本地待办 ----
const TKEY = 'sa_tasks_v1';
function loadTasks() {
  try { return JSON.parse(localStorage.getItem(TKEY)) || null; } catch { return null; }
}
let tasks = loadTasks() || [
  { t: '10:00', b: '产品评审会', s: '会议室 A', done: true },
  { t: '15:00', b: '客户沟通', s: '线上会议 · 提前10分钟提醒', done: false },
  { t: '18:30', b: '健身打卡', s: '带水杯', done: false },
];
function renderTasks() {
  localStorage.setItem(TKEY, JSON.stringify(tasks));
  $('#taskList').innerHTML = tasks.map((x, i) =>
    `<label class="task ${x.done ? 'done' : ''}"><input type="checkbox" data-i="${i}" ${x.done ? 'checked' : ''}><time>${x.t}</time><span><b></b><small></small></span></label>`).join('');
  document.querySelectorAll('#taskList .task').forEach((el, i) => {
    el.querySelector('b').textContent = tasks[i].b;
    el.querySelector('small').textContent = tasks[i].s;
  });
  document.querySelectorAll('#taskList input').forEach(c => c.onchange = () => { tasks[+c.dataset.i].done = c.checked; renderTasks(); });
}
$('#taskAddBtn').onclick = () => {
  const v = $('#taskNew').value.trim(); if (!v) return;
  const m = v.match(/^(\d{1,2}:\d{2})\s*(.+)$/);
  tasks.push(m ? { t: m[1], b: m[2], s: '', done: false } : { t: '--:--', b: v, s: '', done: false });
  $('#taskNew').value = ''; renderTasks();
};
renderTasks();

// ---- 记忆面板 ----
function memRow(i, cand = false) {
  const d = new Date(i.created);
  return `<div class="mem" data-id="${i.id}"><p></p><small>${i.source} · ${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}${i.score ? ` · 相关度 ${i.score}` : ''}</small>
  <div class="mem-ops">${cand ? '<button data-op="approve">确认记住</button>' : '<button data-op="correct">纠正</button>'}<button data-op="forget">忘掉</button></div></div>`;
}
function bindMemOps(root, rerender) {
  root.querySelectorAll('.mem').forEach(el => {
    const id = el.dataset.id;
    el.querySelectorAll('button').forEach(b => b.onclick = async () => {
      if (b.dataset.op === 'forget') { memory.forget(id); }
      if (b.dataset.op === 'approve') { memory.approve(id); }
      if (b.dataset.op === 'correct') {
        const cur = memory.list().find(x => x.id === id);
        const v = prompt('纠正这条记忆', cur ? cur.text : '');
        if (v) await memory.correct(id, v);
      }
      rerender(); refreshMode();
    });
  });
}
function renderMemory(list = null) {
  const items = list || memory.list();
  const s = memory.stats();
  $('#memStats').textContent = `本地记忆引擎 · 已记住 ${s.active} 条 · 候选 ${s.candidate} · 数据不出手机`;
  $('#memList').innerHTML = items.length ? items.map(i => memRow(i)).join('')
    : '<p class="sub">还没有记忆。聊天时说「记住我喜欢…」，或上面手动记一条。</p>';
  items.forEach((i, idx) => { $('#memList').children[idx].querySelector('p').textContent = i.text; });
  bindMemOps($('#memList'), () => renderMemory());
  const cands = memory.list('candidate');
  $('#candH').hidden = !cands.length;
  $('#candList').innerHTML = cands.map(i => memRow(i, true)).join('');
  cands.forEach((i, idx) => { $('#candList').children[idx].querySelector('p').textContent = i.text; });
  bindMemOps($('#candList'), () => renderMemory());
}
$('#memAddBtn').onclick = async () => {
  const v = $('#memNew').value.trim(); if (!v) return;
  await memory.add(v, { source: '手动' }); $('#memNew').value = '';
  renderMemory(); refreshMode();
};
async function doRecall() {
  const q = $('#memQuery').value.trim();
  if (!q) return renderMemory();
  renderMemory(await memory.recall(q, 10));
}
$('#memSearchBtn').onclick = doRecall;
$('#memQuery').onkeydown = e => { if (e.key === 'Enter') doRecall(); };

// ---- 聊天：BYOK 真聊 + 本地记忆召回注入 + 抽取落盘 ----
function bubble(text, me = false) {
  const row = document.createElement('div'); row.className = 'bubble-row';
  row.innerHTML = me ? `<p class="bubble me"></p>` : `<img class="mini" src="${$('#avatar').src}"><p class="bubble"></p>`;
  row.querySelector('.bubble').textContent = text;
  $('#msgs').append(row); row.scrollIntoView({ behavior: 'smooth' });
  return row.querySelector('.bubble');
}
bubble('晚上好 ✨ 我是你的独立助理，记忆都在这台手机里。今天想让我帮你什么？');
const history = [];
async function send(text) {
  text = text.trim(); if (!text) return;
  tab('chat'); bubble(text, true); $('#input').value = '';
  // 本地指令：查记忆（离线可用）
  if (/你记得我什么|查记忆|我的记忆/.test(text)) {
    const items = memory.list();
    bubble(items.length ? `我本地记住了 ${items.length} 条：\n` + items.slice(0, 8).map(i => `· ${i.text}`).join('\n')
      : '我还没记住什么呢，跟我说「记住我喜欢…」试试 ♡');
    return;
  }
  // 规则抽取先落盘（不依赖模型）
  const ruled = extractByRules(text);
  for (const r of ruled) await memory.add(r, { source: '聊天' });
  if (!llm.configured) {
    bubble(ruled.length
      ? `记下来啦 ♡（本地记忆，已落盘）\n不过我还没接模型 API，填好「我的 → 模型 API」我就能真聊了；现在记/查记忆都正常。`
      : '我还没接模型 API 呢——去「我的 → 模型 API」填你自己的 key 就能真聊。现在我可以先帮你记东西，说「记住…」就行，记忆都在手机本地。');
    refreshMode(); return;
  }
  if (!navigator.onLine) { bubble('现在离线，聊天需要联网；记忆我都本地存着，查记忆随时可以 ✈'); return; }
  const recalled = await memory.recall(text, 5);
  const sys = '你是用户的个人助理小桃，甜美灵动、结论先行。'
    + (recalled.length ? `\n你本地记住的关于用户的事（自然用上，别逐条复述）：\n${recalled.map(i => `- ${i.text}`).join('\n')}` : '');
  history.push({ role: 'user', content: text });
  const out = bubble('…'); let acc = '';
  try {
    const full = await chatStream([{ role: 'system', content: sys }, ...history.slice(-12)],
      d => { acc += d; out.textContent = acc; });
    history.push({ role: 'assistant', content: full });
    // 模型抽取进候选，面板确认后才转正（治理：未验证不直接 active）
    const facts = await extractByLLM(text, full);
    for (const f of facts) if (!ruled.includes(f)) await memory.add(f, { source: '自动抽取', status: 'candidate' });
    if (facts.length) out.textContent = full + `\n\n（🧠 新学到 ${facts.length} 条，已放记忆面板待你确认）`;
  } catch (e) {
    out.textContent = `模型 API 连不上（${e.message}），检查「我的 → 模型 API」配置哦。记忆本地都还在。`;
  }
  refreshMode();
}
$('#send').onclick = () => send($('#input').value);
$('#input').onkeydown = e => { if (e.key === 'Enter') send(e.target.value); };
document.querySelectorAll('.chips button').forEach(b => b.onclick = () => send(b.textContent.replace(/^[^一-龥]+/, '')));
$('#goodnight').onclick = () => send('晚安');

// ---- 配置保存 ----
function fillCfg() {
  const c = llm.cfg;
  $('#llmBase').value = c.base || ''; $('#llmModel').value = c.model || '';
  $('#llmKey').value = c.key ? '••••••••' : '';
  $('#llmState').textContent = llm.configured ? `已配置：${c.model} @ ${c.base}` : '未配置：填好就能真聊真记';
  const s = sync.cfg;
  $('#syncBase').value = s.base || ''; $('#syncToken').value = s.token ? '••••••••' : '';
  $('#syncState').textContent = sync.configured ? `已配置主机：${s.base}（可选增强）` : '未配置：App 独立运行不受影响';
}
$('#llmSave').onclick = () => {
  const key = $('#llmKey').value.trim();
  llm.save({
    base: $('#llmBase').value.trim(),
    key: key.startsWith('••') ? llm.cfg.key : key,
    model: $('#llmModel').value.trim(),
  });
  fillCfg(); refreshMode(); warmupEmbed(); setTimeout(refreshMode, 3000);
const _h = location.hash.replace('#','');
if (['home','chat','memory','tasks','me'].includes(_h)) tab(_h);
};
$('#syncSave').onclick = () => {
  const token = $('#syncToken').value.trim();
  sync.save({
    base: $('#syncBase').value.trim(),
    token: token.startsWith('••') ? sync.cfg.token : token,
  });
  fillCfg(); refreshMode(); warmupEmbed(); setTimeout(refreshMode, 3000);
const _h = location.hash.replace('#','');
if (['home','chat','memory','tasks','me'].includes(_h)) tab(_h);
};
fillCfg(); refreshMode(); warmupEmbed(); setTimeout(refreshMode, 3000);
const _h = location.hash.replace('#','');
if (['home','chat','memory','tasks','me'].includes(_h)) tab(_h);
