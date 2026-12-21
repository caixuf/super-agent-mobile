// C02 装配入口（契约 §2.2：仅装配 <120 行）。业务映射在 src/app/props.js，
// 组件装配/发送编排在 src/app/assembly.js，计数口径在 src/app/counts.js。
// CSS 由 index.html 静态 <link> 按固定顺序加载（M2），此处不探活不注入。
import { mountAppShell, createStore, themeMeta, ROUTES } from './components/app-shell.js';
import { createAssembly } from './app/assembly.js';
import { memory, extractByRulesDetailed, embedState } from './memory.js';
import { warmupEmbed } from './embed.js';
import { llm, chatStream } from './llm.js';
import { sync, connect } from './api.js';
import { secretary, secretaryReady, flushSecretary, drainSecretary } from './secretary.js';
import { parseCaptureIntent } from './modules/secretary.js';
import { avatarStore } from './modules/avatar.js';

const savedTheme = localStorage.getItem('sa_theme');
// 形象单源（v1.1）：预设形象自带主题槽位（小桃粉白 / 澜姐·霜序·
// 暖姐暗色），启动时以当前预设为准，防「暗色主题配小桃图」漂移；
// 自定义/生成图不绑主题，跟随已存主题。
const bootAssistant = avatarStore.currentAssistant();
const store = createStore({
  route: 'home',
  theme: bootAssistant.kind === 'preset'
    ? bootAssistant.theme
    : (savedTheme === 'nova' ? 'nova' : 'xiaotao'),
  assistant: bootAssistant,
  user: avatarStore.currentUser(),
  persona: avatarStore.personaPrompt(),
  intimacy: avatarStore.getIntimacy(),
  online: navigator.onLine,
  llmConfigured: false, llmSavedConfigured: false, privateMode: false, modelName: null,
  embed: { ready: false, error: null },
  syncConfigured: false, connectState: 'unpaired', hostPending: 0,
  writePause: null, // assembly.refreshEnv 透传 llm.memoryWritePauseInfo，modeBar 渲染
  counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, tasksOverdue: 0, needYou: 0 },
  chatBusy: false,
});

// 主题唯一写入口（M7）：body[data-theme] + meta + 持久化 + store 同步。
// settings 只经 onThemeChange 回调到这里，不直写 DOM/存储。
function applyTheme(theme) {
  const next = theme === 'nova' ? 'nova' : 'xiaotao';
  // 预设形象与主题互相同步：切主题=换到该主题默认预设（小桃/澜姐），
  // 自定义/生成图只切主题不换图。setPreset 经 avatar 订阅回流
  // applyTheme 时 preset.theme 已等于 next，不循环。
  const cur = avatarStore.currentAssistant();
  if (cur.kind === 'preset' && cur.theme !== next) {
    avatarStore.setPreset(next === 'nova' ? 'lanjie' : 'xiaotao');
    return;
  }
  document.body.dataset.theme = next;
  document.querySelector('meta[name="theme-color"]').content = themeMeta(next).themeColor;
  localStorage.setItem('sa_theme', next);
  store.set({ theme: next });
}

let shell = null;
const assembly = createAssembly({
  store, getShell: () => shell, applyTheme,
  memory, extractByRulesDetailed, embedState, llm, chatStreamRaw: chatStream,
  sync, connect, secretary, parseCaptureIntent, drainSecretary,
});

// 后端水合有界等待防白屏，超时后各屏显式报错可重试。
await Promise.race([
  Promise.allSettled([memory.ready, llm.ready, sync.ready, connect.ready, secretaryReady]),
  new Promise(r => setTimeout(r, 3000)),
]);
// 形象变更全 App 同步：store.assistant/user/persona/intimacy
// 一处更新，顶栏/抽屉/首页/聊天/我的经各自订阅与 props 刷新。
avatarStore.subscribe(() => {
  const assistant = avatarStore.currentAssistant();
  store.set({
    assistant,
    user: avatarStore.currentUser(),
    persona: avatarStore.personaPrompt(),
    intimacy: avatarStore.getIntimacy(),
  });
  document.title = `Super Agent · ${assistant.name}`;
  if (assistant.kind === 'preset' && assistant.theme !== store.get().theme) {
    applyTheme(assistant.theme);
  }
});
shell = mountAppShell(document.querySelector('#phone'), {
  store,
  onThemeToggle: () => applyTheme(store.get().theme === 'nova' ? 'xiaotao' : 'nova'),
  onMenuAction: assembly.onMenuAction,
  onAsk: text => assembly.sendText(text), // 抽屉快捷提问（首页 B 版）
});
applyTheme(store.get().theme);
// 自动记住默认开：存量无冲突抽取候选启动即转正，不留待确认残留。
try { memory.promoteAutoCandidates(); } catch (e) { console.error('[app] 自动记住存量转正失败', e); }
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
// secretaryReady 后 drain 原生捕获并刷新计数（P0-3；门面启动已 drain 一次，
 // 此处再 drain 兜启动竞态，nativeId 去重幂等）
secretaryReady.then(async () => {
  await assembly.drainSecretaryNow();
  assembly.refreshAll(); assembly.refreshSecretaryPerms();
});
assembly.refreshHost();
flushMemorySync();
window.addEventListener('online', () => { assembly.refreshAll(); flushMemorySync(); });
window.addEventListener('storage', assembly.refreshAll);
window.addEventListener('focus', assembly.refreshAll);
document.addEventListener('visibilitychange', () => {
  // 回前台：tick + drain 原生捕获 + 周期 govern（≥6h）+ 主机/同步刷新（P0-3）
  if (!document.hidden) { assembly.onForeground(); flushMemorySync(); }
  else { memory.flush().catch(() => {}); flushSecretary().catch(() => {}); }
});
// 长开不回前台时周期 govern 检查（30min 检查、6h 才真跑，见 assembly）
setInterval(() => assembly.maybeGovernNow(), 30 * 60 * 1000);
window.addEventListener('pagehide', () => { memory.flush().catch(() => {}); flushSecretary().catch(() => {}); });
// 语义模型就绪/失败是异步状态：轮询到终态为止，modeBar 明说不假装。
let embedPolls = 0;
const embedTimer = setInterval(() => {
  assembly.refreshAll();
  if (embedState.ready || embedState.error || ++embedPolls > 110) clearInterval(embedTimer);
}, 800);
