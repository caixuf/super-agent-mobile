// C02 装配入口（契约 §2.2：仅装配 <120 行）。业务映射在 src/app/props.js，
// 组件装配/发送编排在 src/app/assembly.js，计数口径在 src/app/counts.js。
// CSS 由 index.html 静态 <link> 按固定顺序加载（M2），此处不探活不注入。
import { mountAppShell, createStore, themeMeta, ROUTES } from './components/app-shell.js';
import { createAssembly } from './app/assembly.js';
import { memory, extractByRules, embedState } from './memory.js';
import { warmupEmbed } from './embed.js';
import { llm, chatStream } from './llm.js';
import { sync, connect } from './api.js';
import { secretary, secretaryReady, flushSecretary } from './secretary.js';
import { parseCaptureIntent } from './modules/secretary.js';

const savedTheme = localStorage.getItem('sa_theme');
const store = createStore({
  route: 'home',
  theme: savedTheme === 'nova' ? 'nova' : 'xiaotao',
  online: navigator.onLine,
  llmConfigured: false, modelName: null,
  embed: { ready: false, error: null },
  syncConfigured: false, connectState: 'unpaired', hostPending: 0,
  counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, tasksOverdue: 0, needYou: 0 },
  chatBusy: false,
});

// 主题唯一写入口（M7）：body[data-theme] + meta + 持久化 + store 同步。
// settings 只经 onThemeChange 回调到这里，不直写 DOM/存储。
function applyTheme(theme) {
  const next = theme === 'nova' ? 'nova' : 'xiaotao';
  document.body.dataset.theme = next;
  document.querySelector('meta[name="theme-color"]').content = themeMeta(next).themeColor;
  localStorage.setItem('sa_theme', next);
  store.set({ theme: next });
}

let shell = null;
const assembly = createAssembly({
  store, getShell: () => shell, applyTheme,
  memory, extractByRules, embedState, llm, chatStreamRaw: chatStream,
  sync, connect, secretary, parseCaptureIntent,
});

// 后端水合有界等待防白屏，超时后各屏显式报错可重试。
await Promise.race([
  Promise.allSettled([memory.ready, llm.ready, sync.ready, connect.ready, secretaryReady]),
  new Promise(r => setTimeout(r, 3000)),
]);
shell = mountAppShell(document.querySelector('#phone'), {
  store,
  onThemeToggle: () => applyTheme(store.get().theme === 'nova' ? 'xiaotao' : 'nova'),
  onMenuAction: assembly.onMenuAction,
});
applyTheme(store.get().theme);
assembly.refreshAll();
for (const r of ROUTES) shell.setScreenState(r.key, 'missing');
window.__saBooted = true; // index.html 启动看门狗信号（非数据探针，M11 已删 __sa）
assembly.ensureComponent(store.get().route);
assembly.ensureComposer();
try { warmupEmbed(); } catch (e) { console.error('[app] warmupEmbed failed', e); }

store.subscribe(assembly.onStoreChange);
document.addEventListener('focusout', assembly.onFocusOut);
// 同步组装闭环（评审 P0-5）：连接成功/回前台/联网恢复/启动已连接时 flush
// 离线队列 + 合并远端；未连接不发请求，提案端点未实现时队列留存明说。
let syncFlushing = false;
async function flushMemorySync() {
  if (syncFlushing || connect.state !== 'connected') return;
  syncFlushing = true;
  try {
    const r = await memory.syncNow();
    if (r?.error) console.warn('[app] 记忆同步未完成（队列留存）', r.error.message || r.error);
    if (r?.merge && Object.values(r.merge).some(n => n > 0)) assembly.refreshAll();
  } catch (e) {
    console.warn('[app] 记忆同步失败（队列留存）', e?.message || e);
  } finally { syncFlushing = false; }
}
connect.subscribe(() => { assembly.refreshAll(); assembly.refreshHost(); flushMemorySync(); });
secretaryReady.then(() => { assembly.refreshAll(); assembly.refreshSecretaryPerms(); });
assembly.refreshHost();
flushMemorySync();
window.addEventListener('online', () => { assembly.refreshAll(); flushMemorySync(); });
window.addEventListener('storage', assembly.refreshAll);
window.addEventListener('focus', assembly.refreshAll);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { assembly.refreshAll(); secretary.tick(); assembly.refreshHost(); flushMemorySync(); }
  else { memory.flush().catch(() => {}); flushSecretary().catch(() => {}); }
});
window.addEventListener('pagehide', () => { memory.flush().catch(() => {}); flushSecretary().catch(() => {}); });
// 语义模型就绪/失败是异步状态：轮询到终态为止，modeBar 明说不假装。
let embedPolls = 0;
const embedTimer = setInterval(() => {
  assembly.refreshAll();
  if (embedState.ready || embedState.error || ++embedPolls > 110) clearInterval(embedTimer);
}, 800);
