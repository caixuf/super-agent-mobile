// C02 装配层（契约 §2.2/§3 C02）：只做装配——建 store、挂 AppShell、按契约 mount 形态
// 懒装配各组件（动态 import，文件未到齐优雅占位不白屏）、注入 props、刷新真计数。
// 不写业务逻辑：聊天/记忆/任务/设置都在各组件内；后端只读引用（§4 签名不动）。
import { mountAppShell, createStore, themeMeta, ROUTES } from './components/app-shell.js';
import { memory, extractByRules, embedState } from './memory.js';
import { warmupEmbed } from './embed.js';
import { llm } from './llm.js';
import { sync, connect } from './api.js';
import { secretary, secretaryReady, flushSecretary } from './secretary.js';
import { parseCaptureIntent } from './modules/secretary.js';

const $ = s => document.querySelector(s);
const savedTheme = localStorage.getItem('sa_theme');
const store = createStore({
  route: 'home',
  theme: savedTheme === 'nova' ? 'nova' : 'xiaotao',
  online: navigator.onLine,
  llmConfigured: false, modelName: null,
  embed: { ready: false, error: null },
  syncConfigured: false,
  connectState: 'unpaired',
  hostPending: 0,
  counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, tasksOverdue: 0, needYou: 0 },
  chatBusy: false,
});

// ---- 真计数/环境：只读后端 + 前端自有待办键（§4 键归属，不越界写） ----
function taskCounts() {
  let list = [];
  try { list = JSON.parse(localStorage.getItem('sa_tasks_v1')) || []; } catch { list = []; }
  if (!Array.isArray(list)) return { tasksOpen: 0, tasksOverdue: 0 };
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  let open = 0, overdue = 0;
  for (const x of list) {
    if (!x || x.done || x.completed || x.status === 'done') continue;
    open++;
    const m = String(x.t || x.time || '').match(/^(\d{1,2}):(\d{2})$/);
    if (m && (+m[1]) * 60 + (+m[2]) < nowMin) overdue++;
    else if (x.due && !Number.isNaN(Date.parse(x.due)) && Date.parse(x.due) < Date.now()) overdue++;
  }
  return { tasksOpen: open, tasksOverdue: overdue };
}
function refreshCounts() {
  let s = { active: 0, candidate: 0 };
  try { s = memory.stats(); } catch (e) { console.error('[app] memory.stats failed', e); }
  const t = taskCounts();
  let secretaryNeed = 0;
  try { secretaryNeed = secretary.needsYou().length; } catch { /* 未水合时 0 */ }
  const counts = {
    memoryActive: s.active || 0, memoryCandidate: s.candidate || 0,
    tasksOpen: t.tasksOpen, tasksOverdue: t.tasksOverdue,
    // 候选 + 逾期 + 秘书确认队列 + 主机待处理（各来源在对应屏标注）
    needYou: (s.candidate || 0) + t.tasksOverdue + secretaryNeed + (store.get().hostPending || 0),
  };
  // diff 守卫：组件 update 可能回调 onCountsChange，计数没变绝不通知，防 update 回环
  const cur = store.get().counts;
  if (Object.keys(counts).some(k => counts[k] !== cur[k])) store.set({ counts });
}
function refreshEnv() {
  const embed = { ready: !!embedState.ready, error: embedState.error || null };
  const cur = store.get().embed;
  store.set({
    online: navigator.onLine,
    llmConfigured: !!llm.configured,
    modelName: llm.configured ? (llm.cfg.model || null) : null,
    syncConfigured: !!sync.configured,
    connectState: connect.state,
    ...(embed.ready === cur.ready && embed.error === cur.error ? {} : { embed }),
  });
}
const refreshAll = () => { refreshEnv(); refreshCounts(); };

// ---- 主题：body[data-theme] + meta theme-color + 持久化（C01 token 据此切换） ----
function applyTheme(theme) {
  document.body.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = themeMeta(theme).themeColor;
  localStorage.setItem('sa_theme', theme);
  store.set({ theme });
}

// ---- 组件懒装配注册表：文件/mount 名/CSS 按契约 §2.2/§3，缺失不报错占位 ----
const handles = {};   // route -> 组件句柄 {update,destroy,send?,clear?}
const loading = {};   // route -> Promise（防重复装配）
let composerHandle = null;
let statesApi = null; // C12 落地后接管 toast/confirm，否则用壳兜底
const toast = (msg, opts) => (statesApi?.toast ? statesApi.toast(msg, opts) : shell.toast(msg, opts));
const confirmDlg = opts => (statesApi?.confirmDialog ? statesApi.confirmDialog(opts) : shell.confirm(opts));

const REGISTRY = {
  home:   { file: 'components/home.js',         mounts: ['mountHome'],                    css: ['components/home.css'] },
  chat:   { file: 'components/chat-stream.js',  mounts: ['mountChatStream', 'mountChat'], css: ['components/chat-stream.css', 'components/message-bubble.css'] },
  memory: { file: 'components/memory-panel.js', mounts: ['mountMemoryPanel', 'mountMemory'], css: ['components/memory-panel.css', 'components/memory-item.css', 'components/memory-health.css'] },
  tasks:  { file: 'components/tasks.js',        mounts: ['mountTasks'],                   css: ['components/tasks.css'] },
  me:     { file: 'components/settings.js',     mounts: ['mountSettings', 'mountMe'],     css: ['components/settings.css'] },
  secretary: { file: 'components/secretary.js', mounts: ['mountSecretary'],               css: ['components/secretary.css'] },
  connect:   { file: 'components/connect.js',   mounts: ['mountConnect'],                 css: ['components/connect.css', 'components/primitives.css'] },
};
const injectedCss = new Set();
// 先 fetch 探活再注入/ import：文件未到齐时不产生 404 控制台错误（验收门禁零 error）
async function exists(url) {
  try { const r = await fetch(url, { method: 'GET' }); return r.ok; } catch { return false; }
}
async function injectCss(url) {
  if (injectedCss.has(url) || !(await exists(url))) return;
  injectedCss.add(url);
  const link = document.createElement('link');
  link.rel = 'stylesheet'; link.href = url; link.dataset.componentCss = url;
  document.head.append(link);
}
function greeting() {
  const h = new Date().getHours();
  return h < 5 ? '夜深了' : h < 11 ? '早上好呀' : h < 14 ? '中午好呀' : h < 18 ? '下午好呀' : '晚上好呀';
}
// 主机任务/待处理缓存：连上后真拉，未连/离线保留上次并在组件标注离线缓存
let hostCache = { tasks: [], pending: [], at: 0 };
let hostRefreshing = false;
async function refreshHost() {
  if (hostRefreshing || connect.state !== 'connected') return;
  hostRefreshing = true;
  try {
    const [t, p] = await Promise.all([connect.listTasks(), connect.pendingTasks()]);
    hostCache = { tasks: t.tasks, pending: p.tasks, at: Date.now() };
    store.set({ hostPending: p.tasks.length });
    refreshCounts();
    handles.connect?.update?.(propsFor('connect'));
  } catch (e) {
    console.warn('[app] 主机任务拉取失败（保留缓存）', e?.message || e);
  } finally { hostRefreshing = false; }
}
const HOST_STATUS = {
  queued: 'queued', pending: 'queued', running: 'running', doing: 'running',
  waiting: 'need-you', blocked: 'need-you', 'needs-input': 'need-you', awaiting: 'need-you',
  done: 'done', completed: 'done', success: 'done', failed: 'failed', error: 'failed',
  cancelled: 'failed', canceled: 'failed',
};
function connectProps(base, goto) {
  const h = connect.health();
  const statusMap = {
    unpaired: 'unconfigured', pairing: 'connecting', connecting: 'connecting',
    connected: 'connected', offline: 'degraded', 'auth-failed': 'auth-failed',
  };
  return {
    ...base,
    status: statusMap[h.state] || 'unconfigured',
    tier: h.tier === 2 ? 'cloud' : h.tier === 1 ? 'home' : null,
    config: {
      address: h.base || '', addressKind: h.form === 'loopback' ? 'lan' : h.form,
      tokenSaved: h.has_token, hostName: h.host_name, fingerprint: h.fingerprint_short,
    },
    health: {
      latencyMs: h.latency_ms, version: h.host_version,
      lastCheckedAt: h.last_probe_at, lastSeenAt: h.last_ok_at,
      checks: h.state === 'connected'
        ? [{ key: 'probe', label: '探活', state: 'ok', detail: '任务接口可达' }]
        : [],
    },
    tasks: hostCache.tasks.map(t => ({
      id: t.id, title: t.title, botName: h.host_name || '主机',
      status: t.needs_you ? 'need-you' : (HOST_STATUS[t.status] || 'queued'),
      stage: null, progress: t.progress == null ? null : Math.round(t.progress * 100),
      updatedAt: t.updated_at,
    })),
    needYou: hostCache.pending.map(t => ({
      id: t.id, title: t.title, detail: '主机在等你拍板（来源：已连接主机）',
      kind: '主机确认', at: t.updated_at || t.created_at,
    })),
    error: h.last_error?.message || null,
    onSaveConfig: async ({ address, token }) => {
      await connect.configureManual({ base: address, token });
      refreshAll(); refreshHost();
    },
    onPairCode: async (code) => {
      const text = String(code || '').trim();
      if (!/^(sa-pair:\/\/|\{)/.test(text)) {
        throw new Error('配对需要二维码完整内容（地址+一次性码+指纹），只填码无法核对主机指纹；请粘贴配对内容或用手动配置');
      }
      await connect.pair(text);
      refreshAll(); refreshHost();
    },
    onScanPair: async () => {
      throw new Error('扫码未接入（无相机扫码桥）；请粘贴主机配对二维码内容，或手动填地址+token');
    },
    onTestConnection: async () => { await connect.probe(); refreshAll(); refreshHost(); },
    onRetry: async () => { await connect.probe(); refreshAll(); refreshHost(); },
    onDisconnect: async () => { await connect.disconnect(); refreshAll(); },
    onForgetHost: async () => { await connect.unpair(); hostCache = { tasks: [], pending: [], at: 0 }; store.set({ hostPending: 0 }); refreshAll(); },
    onDispatch: async (text) => {
      const r = await connect.dispatch({ text });
      toast(r.text ? `主机已接单：${r.text.slice(0, 60)}` : '主机已接单，进度看主机任务');
      refreshHost();
      return r;
    },
    onNeedYouAction: async (id, action) => {
      if (action === 'open') { goto('tasks'); return; }
      throw new Error('主机未提供 App 内审批端点（已核实端点只有任务/待处理只读）；请在主机 Workbench 处理，这里不假装已确认');
    },
    onTaskOpen: (id) => {
      const t = hostCache.tasks.find(x => x.id === id);
      if (t) toast(`${t.title} · 状态 ${t.status}（详情在主机 Workbench）`);
    },
  };
}

let secretaryPerms = null;
async function refreshSecretaryPerms() {
  try {
    const list = await secretary.permissionStatus();
    secretaryPerms = list.map(p => ({
      key: p.id === 'notification-listener' ? 'notification-access' : p.id,
      status: p.status === 'granted' ? 'granted' : p.status === 'denied' || p.status === 'blocked' ? 'denied'
        : p.status === 'unavailable' ? 'unavailable' : 'prompt',
    }));
    handles.secretary?.update?.(propsFor('secretary'));
  } catch { /* 权限状态读不到时组件按未申请展示，不编造已授权 */ }
}
function secretaryProps(base, goto) {
  const now = Date.now();
  let items = [], needYou = [], notifications = null, nativeBridge = false;
  try {
    nativeBridge = secretary.stats().nativeBridge;
    items = [
      ...secretary.listReminders().filter(r => ['scheduled', 'due'].includes(r.status)).map(r => ({
        id: r.id, title: r.title, at: r.nextFire, kind: 'reminder',
        status: r.status === 'due' || (r.nextFire && r.nextFire < now) ? 'overdue' : 'pending',
        detail: r.note || '',
      })),
      ...secretary.listTasks().filter(t => !['done', 'cancelled'].includes(t.status)).map(t => ({
        id: t.id, title: t.title, at: t.dueAt || t.followUpAt, kind: 'task',
        status: t.status === 'needs_you' ? 'overdue' : 'pending', detail: t.question || t.detail || '',
      })),
    ];
    needYou = [
      ...secretary.needsYou().map(n => ({
        id: n.id, title: n.title, detail: n.detail, at: n.at,
        kind: n.type === 'confirmation' ? 'confirm' : n.type === 'task' ? 'confirm' : 'overdue',
      })),
      ...memory.list('candidate').slice(0, 5).map(i => ({
        id: `mem-${i.id}`, title: `记忆待确认：${i.text}`, detail: '去记忆面板确认或拒绝',
        kind: 'memory-candidate', route: 'memory', at: i.created,
      })),
    ];
    const sum = secretary.notificationSummary();
    notifications = nativeBridge || sum.total > 0 ? {
      total: sum.total, important: (sum.highlights || []).length, updatedAt: now,
      groups: (sum.byApp || []).map(g => ({ app: g.app, count: g.count })),
    } : null; // 无原生桥且无数据：明说缺席，不编造 0 条摘要
  } catch (e) {
    console.warn('[app] secretary 快照失败', e);
  }
  return {
    ...base,
    assistantName: base.theme === 'nova' ? 'Nova' : '小桃',
    avatarSrc: themeMeta(base.theme).avatarSrc,
    snapshot: {
      items, needYou, notifications,
      permissions: secretaryPerms || [],
      capabilities: {
        text: { available: true },
        voice: nativeBridge ? { available: true } : { available: false, reason: '浏览器无原生语音桥，App 内可用' },
        photo: nativeBridge ? { available: true } : { available: false, reason: '浏览器无原生相机桥，App 内可用' },
      },
      timeline: [],
    },
    onCapture: async (kind) => {
      if (kind === 'text') {
        goto('chat');
        toast('直接打字告诉我，或说「记住…」我就存进本地记忆');
        return;
      }
      if (kind === 'voice') {
        const r = await secretary.recognizeOnce();
        const cap = secretary.captureText({ text: r.text, source: 'voice' });
        toast(cap.suggestion ? '听到了，已记下并建议建提醒，去确认区看看' : `听到了，已记下：${r.text.slice(0, 40)}`);
        refreshAll();
        return;
      }
      if (kind === 'photo') {
        const att = await secretary.takePhoto();
        toast(att.memoryLinked ? '照片已存附件并记进记忆' : '照片已存附件（OCR 未接入，不编造识别文本）');
        refreshAll();
      }
    },
    onItemToggle: async (id, done) => {
      const rem = secretary.listReminders().find(r => r.id === id);
      if (rem) { if (done) secretary.completeReminder(id); }
      else secretary.transitionTask(id, done ? 'done' : 'todo');
      secretary.syncNativeAlarms().catch(() => {});
      refreshAll();
    },
    onItemSnooze: async (id) => { secretary.snoozeReminder(id, 10); refreshAll(); },
    onNeedYou: async (item) => {
      if (item.kind === 'memory-candidate' || item.route) { goto(item.route || 'memory'); return; }
      const ok = await confirmDlg({
        title: item.title, body: item.detail || '确认处理这件事？', okLabel: '同意',
      });
      const conf = secretary.needsYou().find(n => n.id === item.id && n.type === 'confirmation');
      if (conf) {
        const { confirmation } = secretary.decideConfirmation(item.id, ok ? 'approved' : 'rejected', { confirmed: true });
        if (ok && confirmation.kind === 'create-reminder' && confirmation.payloadRef) {
          const cap = secretary.listCaptures().find(c => c.id === confirmation.payloadRef);
          const intent = cap ? parseCaptureIntent(cap.text) : null;
          if (intent?.suggestion) {
            secretary.createReminder({ title: cap.text, rule: intent.suggestion.rule });
            secretary.syncNativeAlarms().catch(() => {});
            toast('提醒已建好');
          }
        }
      }
      refreshAll();
    },
    onGoto: goto,
    onRequestPermission: async (key) => {
      const id = key === 'notification-access' ? 'notification-listener' : key;
      const r = await secretary.requestPermission(id);
      refreshSecretaryPerms();
      return { status: r.status === 'granted' ? 'granted' : r.status === 'denied' || r.status === 'blocked' ? 'denied' : 'prompt' };
    },
    onOpenSettings: async (key) => {
      const id = key === 'notification-access' ? 'notification-listener' : key;
      await secretary.requestPermission(id);
      refreshSecretaryPerms();
    },
    onRetry: () => { refreshAll(); refreshSecretaryPerms(); },
  };
}

function propsFor(route) {
  const s = store.get();
  const base = { theme: s.theme, counts: s.counts, online: s.online };
  const goto = r => shell.navigate(r);
  switch (route) {
    case 'home': return {
      ...base, greeting: greeting(),
      dateLabel: `${new Date().getMonth() + 1}月${new Date().getDate()}日 星期${'日一二三四五六'[new Date().getDay()]}`,
      llmConfigured: s.llmConfigured, modelName: s.modelName,
      onAsk: text => sendText(text), onGoto: goto, onRetry: refreshAll,
    };
    case 'chat': return {
      ...base, avatarSrc: themeMeta(s.theme).avatarSrc, llmConfigured: s.llmConfigured,
      onNeedSettings: () => goto('me'), onCountsChange: refreshAll,
      onBusyChange: busy => store.set({ chatBusy: !!busy }),
      onGotoMemory: () => goto('memory'),
    };
    case 'memory': return { ...base, onCountsChange: refreshAll, toast: (m, o) => toast(m, o) };
    case 'tasks': return { ...base, syncConfigured: s.syncConfigured, onGoto: goto, onCountsChange: refreshAll };
    case 'me': return {
      ...base, onThemeChange: applyTheme, onGoto: goto, onConfigChange: refreshAll,
      onGoodnight: () => sendText('晚安'),
    };
    case 'secretary': return secretaryProps(base, goto);
    case 'connect': return connectProps(base, goto);
    default: return base;
  }
}
async function ensureComponent(route, force = false) {
  if (handles[route] || loading[route]) return loading[route];
  const reg = REGISTRY[route];
  loading[route] = (async () => {
    if (!(await exists(reg.file))) { shell.setScreenState(route, 'missing'); return null; }
    shell.setScreenState(route, 'loading');
    try {
      await Promise.all(reg.css.map(injectCss));
      const mod = await import(`./${reg.file}${force ? `?retry=${Date.now()}` : ''}`);
      const mount = reg.mounts.map(n => mod[n]).find(f => typeof f === 'function')
        || Object.values(mod).find(f => typeof f === 'function' && /^mount/.test(f.name || ''));
      if (!mount) throw new Error(`${reg.file} 没有导出契约 mount 函数`);
      const screen = $(`#screen-${route}`);
      screen.replaceChildren(); // 清掉壳占位，组件独占挂载点
      handles[route] = mount(screen, propsFor(route)) || {};
      shell.setScreenState(route, 'ready');
      refreshAll();
      return handles[route];
    } catch (e) {
      console.error(`[app] ${route} 装配失败`, e);
      shell.setScreenState(route, 'error', {
        error: e?.message || String(e),
        onRetry: () => { delete loading[route]; ensureComponent(route, true); },
      });
      return null;
    } finally { delete loading[route]; }
  })();
  return loading[route];
}
async function ensureComposer() {
  if (!(await exists('components/composer.js'))) return; // 壳兜底输入栏继续服役
  try {
    await injectCss('components/composer.css');
    const mod = await import('./components/composer.js');
    const mount = mod.mountComposer || Object.values(mod).find(f => typeof f === 'function' && /^mount/.test(f.name || ''));
    if (!mount) return;
    const mountEl = $('#composerMount');
    mountEl.replaceChildren();
    composerHandle = mount(mountEl, {
      theme: store.get().theme, busy: store.get().chatBusy,
      placeholder: themeMeta(store.get().theme).composerPh,
      onSend: text => sendText(text),
    }) || {};
    shell.setComposerReady(true);
  } catch (e) {
    console.error('[app] composer 装配失败，保留兜底输入栏', e);
    shell.setComposerReady(false);
  }
}
async function loadStates() {
  await Promise.all(['components/primitives.css', 'components/states.css'].map(injectCss));
  if (!(await exists('components/states.js'))) return;
  try {
    const mod = await import('./components/states.js');
    if (typeof mod.toast === 'function' || typeof mod.confirmDialog === 'function') statesApi = mod;
  } catch (e) { console.error('[app] states 装配失败，保留壳兜底', e); }
}

// ---- 发送编排（装配层只转发；C04 未到齐时本地记/查真链路，不假装已发送） ----
async function sendText(text) {
  const value = String(text || '').trim();
  if (!value || store.get().chatBusy) return;
  shell.navigate('chat');
  const chat = handles.chat || (await ensureComponent('chat'));
  if (chat && typeof chat.send === 'function') {
    store.set({ chatBusy: true });
    try { await chat.send(value); }
    catch (e) { shell.showError(`发送失败：${e?.message || e}。可以重试。`); }
    finally { store.set({ chatBusy: false }); refreshAll(); }
    return;
  }
  if (/你记得我什么|查记忆|我的记忆/.test(value)) {
    const items = memory.list();
    await confirmDlg({
      title: items.length ? `我本地记住了 ${items.length} 条` : '还没记住什么',
      body: items.length ? items.slice(0, 8).map(i => `· ${i.text}`).join('\n') : '跟我说「记住我喜欢…」试试，记忆只存在这台手机里。',
      okLabel: '知道了',
    });
    return;
  }
  const ruled = extractByRules(value);
  if (ruled.length) {
    for (const r of ruled) await memory.add(r, { source: '聊天' });
    refreshAll();
    toast('记下来啦，已存进本地记忆');
  } else {
    toast('对话组件还没装配完成，这条没有发出去');
  }
}

// ---- 菜单动作（死按钮清零：每项都是真动作） ----
async function onMenuAction(action) {
  if (action === 'settings') { shell.navigate('me'); return; }
  if (action === 'clear-chat') {
    const ok = await confirmDlg({
      title: '清空对话记录？', body: '只清对话记录，本地记忆和待办不受影响。', okLabel: '清空', danger: true,
    });
    if (!ok) return;
    if (handles.chat && typeof handles.chat.clear === 'function') handles.chat.clear();
    else localStorage.removeItem('sa_chat_v1');
    toast('对话记录已清空');
    return;
  }
  if (action === 'about') {
    const s = memory.stats();
    await confirmDlg({
      title: '关于本地记忆',
      body: `记忆库本体只存在这台手机里，不出手机。\n已记住 ${s.active} 条 · 待确认 ${s.candidate} 条 · 占用约 ${s.bytes} 字节。\n填了模型 API 时，发给模型的只有当次对话与本地召回片段。`,
      okLabel: '知道了',
    });
  }
}

// ---- 启动：C01 样式探活注入（不阻塞）-> 挂壳 -> 懒装配当前屏 + 输入栏 + 状态体系 ----
await Promise.race([
  Promise.all([
    ...['styles/tokens.css', 'styles/base.css', 'styles/motion.css'].map(injectCss),
    // 后端水合：原生加密存储/凭据/连接/秘书，3s 有界等待防白屏，超时后各屏显式报错可重试
    Promise.allSettled([memory.ready, llm.ready, sync.ready, connect.ready, secretaryReady]),
  ]),
  new Promise(r => setTimeout(r, 3000)),
]);
const shell = mountAppShell($('#phone'), {
  store,
  onThemeToggle: () => applyTheme(store.get().theme === 'nova' ? 'xiaotao' : 'nova'),
  onMenuAction,
  onSend: text => sendText(text),
});
applyTheme(store.get().theme);
refreshAll();
for (const r of ROUTES) shell.setScreenState(r.key, 'missing');
window.__saBooted = true;
window.__sa = { store, shell, handles }; // 真渲染验收/联调探针（只读观察用）
ensureComponent(store.get().route);
ensureComposer();
loadStates();
try { warmupEmbed(); } catch (e) { console.error('[app] warmupEmbed failed', e); }

// store 变化 -> 已装配组件增量 update（rAF 合并，禁止整页重挂载）+ 路由懒装配
let updateQueued = false;
store.subscribe((s, changed) => {
  if (changed.includes('route')) ensureComponent(s.route);
  if (updateQueued) return;
  updateQueued = true;
  requestAnimationFrame(() => {
    updateQueued = false;
    for (const [route, handle] of Object.entries(handles)) {
      try { handle.update?.(propsFor(route)); } catch (e) { console.error(`[app] ${route}.update failed`, e); }
    }
    try {
      composerHandle?.update?.({ theme: s.theme, busy: s.chatBusy, placeholder: themeMeta(s.theme).composerPh });
    } catch (e) { console.error('[app] composer.update failed', e); }
  });
});
connect.subscribe(() => { refreshAll(); refreshHost(); });
secretaryReady.then(() => { refreshAll(); refreshSecretaryPerms(); });
refreshHost();
window.addEventListener('storage', refreshAll);
window.addEventListener('focus', refreshAll);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { refreshAll(); secretary.tick(); refreshHost(); }
  else { memory.flush().catch(() => {}); flushSecretary().catch(() => {}); }
});
window.addEventListener('pagehide', () => { memory.flush().catch(() => {}); flushSecretary().catch(() => {}); });
// 语义模型就绪/失败是异步状态：轮询到终态为止，modeBar 明说不假装
let embedPolls = 0;
const embedTimer = setInterval(() => {
  refreshEnv();
  if (embedState.ready || embedState.error || ++embedPolls > 110) clearInterval(embedTimer);
}, 800);
