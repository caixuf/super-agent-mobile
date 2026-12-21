import { backend, sendChat } from './api.js';

const $ = s => document.querySelector(s);
const now = new Date();
$('#dateChip').textContent = `☀ ${now.getMonth() + 1}月${now.getDate()}日 星期${'日一二三四五六'[now.getDay()]}`;
$('#taskDate').textContent = `${now.getMonth() + 1}月${now.getDate()}日`;

const tasks = [
  ['10:00', '产品评审会', '会议室 A · 已完成', true],
  ['15:00', '客户沟通', '线上会议 · 提前10分钟提醒', false],
  ['18:30', '健身打卡', '乐刻健身 · 带水杯', false],
  ['21:00', '护肤 + 阅读', '放松一下，宠爱自己', false],
];
$('#taskList').innerHTML = tasks.map(([t, b, s, done]) =>
  `<label class="task ${done ? 'done' : ''}"><input type="checkbox" ${done ? 'checked' : ''}><time>${t}</time><span><b>${b}</b><small>${s}</small></span></label>`).join('');
document.querySelectorAll('.task input').forEach(c => c.onchange = () => c.closest('.task').classList.toggle('done', c.checked));

function tab(name) {
  document.querySelectorAll('main').forEach(m => m.classList.toggle('on', m.id === `screen-${name}`));
  document.querySelectorAll('nav button[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
}
document.querySelectorAll('nav button[data-tab]').forEach(b => b.onclick = () => tab(b.dataset.tab));

const themes = {
  xiaotao: { name: '小桃 ✓', sub: '在线 · 随时陪你', title: '下午好呀，<br>我是小桃 ♡', heroSub: '今天也要一起把生活<br>变得更美好哦～', img: 'assets/xiaotao-card.jpg', avatar: 'assets/xiaotao-avatar.jpg', ph: '和 小桃 说点什么…', icon: '🌙' },
  nova: { name: 'Nova', sub: '超级智能体 · 在线', title: '晚上好，<br>我是 Nova', heroSub: '你的星际智能助手<br>已连接 12 个工具能力', img: 'assets/nova-hero.jpg', avatar: 'assets/nova-hero.jpg', ph: '输入你的想法，与 Nova 对话…', icon: '🌸' },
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

function bubble(text, me = false) {
  const row = document.createElement('div'); row.className = 'bubble-row';
  row.innerHTML = me ? `<p class="bubble me"></p>` : `<img class="mini" src="${$('#avatar').src}"><p class="bubble"></p>`;
  row.querySelector('.bubble').textContent = text;
  $('#msgs').append(row); row.scrollIntoView({ behavior: 'smooth' });
  return row.querySelector('.bubble');
}
bubble('晚上好 ✨ 今天想让我帮你探索什么？');
async function send(text) {
  if (!text.trim()) return;
  tab('chat'); bubble(text, true); $('#input').value = '';
  const out = bubble('…'); let acc = '';
  try { await sendChat(text, d => { acc += d; out.textContent = acc; }); }
  catch (e) { out.textContent = `连不上后端（${e.message}），检查「我的 → 后端连接」的地址哦。`; }
}
$('#send').onclick = () => send($('#input').value);
$('#input').onkeydown = e => { if (e.key === 'Enter') send(e.target.value); };
document.querySelectorAll('.chips button').forEach(b => b.onclick = () => send(b.textContent.replace(/^[^\u4e00-\u9fa5]+/, '')));
$('#goodnight').onclick = () => send('晚安');

function refreshBackend() { $('#backendState').textContent = backend.configured ? backend.base : '未配置 · 演示模式'; }
$('#backendBtn').onclick = () => {
  const v = prompt('super-agent 后端地址（如 http://100.x.x.x:8765），留空为演示模式', backend.base);
  if (v === null) return;
  v ? localStorage.setItem('sa_base_url', v.trim()) : localStorage.removeItem('sa_base_url');
  refreshBackend();
};
refreshBackend();
