// C02 装配入口（契约 §2.2：仅装配 <120 行）。业务映射 props.js，发送编排 assembly.js。
import { mountAppShell, createStore, themeMeta, ROUTES } from './components/app-shell.js';
import { createAssembly } from './app/assembly.js';
import { memory, extractByRulesDetailed, embedState } from './memory.js';
import { warmupEmbed } from './embed.js';
import { llm, chatStream, chatComplete, chatWithTools } from './llm.js';
import { sync, connect } from './api.js';
import { secretary, secretaryReady, flushSecretary, drainSecretary } from './secretary.js';
import { parseCaptureIntent } from './modules/secretary.js';
import { avatarStore } from './modules/avatar.js';

const savedTheme = localStorage.getItem('sa_theme');
const bootAssistant = avatarStore.currentAssistant();
const store = createStore({
  route: 'home',
  // 主题与形象解绑：皮肤独立持久化，形象 theme 仅作无存档时推荐
  theme: savedTheme === 'nova' || savedTheme === 'xiaotao'
    ? savedTheme
    : (bootAssistant.theme === 'nova' ? 'nova' : 'xiaotao'),
  assistant: bootAssistant,
  user: avatarStore.currentUser(),
  persona: avatarStore.personaPrompt(),
  intimacy: avatarStore.getIntimacy(),
  online: navigator.onLine,
  llmConfigured: false, llmSavedConfigured: false, privateMode: false, modelName: null,
  embed: { ready: false, error: null },
  syncConfigured: false, connectState: 'unpaired', hostPending: 0,
  writePause: null, // assembly.refreshEnv 透传 llm.memoryWritePauseInfo，modeBar 渲染
  counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, tasksOverdue: 0, needYou: 0, momentsUnread: 0 },
  conversations: [], searchIndex: [], // 消息列表真源，assembly.refreshCounts 填充
  chatBusy: false, avatarState: 'idle', // 工具层形象联动（A 方案）
  chatFriendId: null, chatFriend: null, chatPresence: '', // 多好友聊天兼容层（chat-friend.js）
  animationEnabled: localStorage.getItem('sa_animation_v1') !== 'off',
});
function applyTheme(theme) {
  const next = theme === 'nova' ? 'nova' : 'xiaotao';
  // 只换皮肤不换人：形象/人设/会话不动
  document.body.dataset.theme = next;
  document.querySelector('meta[name="theme-color"]').content = themeMeta(next).themeColor;
  localStorage.setItem('sa_theme', next);
  store.set({ theme: next });
}

let shell = null;
const assembly = createAssembly({
  store, getShell: () => shell, applyTheme,
  memory, extractByRulesDetailed, embedState, llm, chatStreamRaw: chatStream, chatCompleteRaw: chatComplete, chatWithToolsRaw: chatWithTools,
  sync, connect, secretary, parseCaptureIntent, drainSecretary,
});

await Promise.race([
  Promise.allSettled([memory.ready, llm.ready, sync.ready, connect.ready, secretaryReady]),
  new Promise(r => setTimeout(r, 3000)),
]);
avatarStore.subscribe(() => {
  const assistant = avatarStore.currentAssistant();
  store.set({
    assistant,
    user: avatarStore.currentUser(),
    persona: avatarStore.personaPrompt(),
    intimacy: avatarStore.getIntimacy(),
  });
  document.title = `Super Agent · ${assistant.name}`;
});
shell = mountAppShell(document.querySelector('#phone'), {
  store,
  onThemeToggle: () => applyTheme(store.get().theme === 'nova' ? 'xiaotao' : 'nova'),
  onMenuAction: assembly.onMenuAction,
  onAsk: text => assembly.sendText(text), // 抽屉快捷提问（首页 B 版）
  onChatAction: action => assembly.onChatAction(action), // 聊天顶栏电话/…
  onTopAction: action => assembly.onTopAction(action), // 顶栏搜索/加号/加朋友
});
applyTheme(store.get().theme);
try { memory.promoteAutoCandidates(); } catch (e) { console.error('[app] 自动记住存量转正失败', e); }
assembly.refreshAll();
for (const r of ROUTES) shell.setScreenState(r.key, 'missing');
window.__saBooted = true; // index.html 启动看门狗信号（非数据探针，M11 已删 __sa）
assembly.ensureComponent(store.get().route); assembly.ensureComposer();
try { warmupEmbed(); } catch (e) { console.error('[app] warmupEmbed failed', e); }

store.subscribe(assembly.onStoreChange);
document.addEventListener('focusout', assembly.onFocusOut);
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
secretaryReady.then(async () => {
  await assembly.drainSecretaryNow();
  assembly.refreshAll(); assembly.refreshSecretaryPerms();
});
assembly.refreshHost(); flushMemorySync();
// 进 App 主动问候：稍等首屏装配稳了再开口（频率闸在 greeting 内）
setTimeout(() => { assembly.maybeGreet('boot'); }, 900);
window.addEventListener('online', () => { assembly.refreshAll(); flushMemorySync(); });
window.addEventListener('storage', assembly.refreshAll);
window.addEventListener('focus', assembly.refreshAll);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { assembly.onForeground(); flushMemorySync(); }
  else { assembly.noteSeen(); memory.flush().catch(() => {}); flushSecretary().catch(() => {}); }
});
setInterval(() => assembly.maybeGovernNow(), 30 * 60 * 1000);
window.addEventListener('pagehide', () => { memory.flush().catch(() => {}); flushSecretary().catch(() => {}); });
let embedPolls = 0;
const embedTimer = setInterval(() => {
  assembly.refreshAll();
  if (embedState.ready || embedState.error || ++embedPolls > 110) clearInterval(embedTimer);
}, 800);
