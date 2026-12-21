// 组件装配与发送编排（评审 M1/M2/M3）：CSS 全部由 index.html 静态 <link>
// 按固定顺序加载，此处不再 fetch 探活/动态注入；组件 JS 懒 import，失败走
// 壳错误占位可重试。toast/confirm 单份走 C12 states，输入栏单份走 C06。
import { toast, confirmDialog } from '../components/states.js';
import { themeMeta } from '../components/app-shell.js';
import { createProps, ROUTE_DEPS } from './props.js';
import { createUpdateRouter, editingInScreen } from './update-router.js';
import { computeCounts, readLocalTasks } from './counts.js';
import { coalesceChatStream } from './stream-coalesce.js';

const REGISTRY = {
  home: { file: 'components/home.js', mounts: ['mountHome'] },
  chat: { file: 'components/chat-stream.js', mounts: ['mountChatStream', 'mountChat'] },
  memory: { file: 'components/memory-panel.js', mounts: ['mountMemoryPanel', 'mountMemory'] },
  tasks: { file: 'components/tasks.js', mounts: ['mountTasks'] },
  me: { file: 'components/settings.js', mounts: ['mountSettings', 'mountMe'] },
  secretary: { file: 'components/secretary.js', mounts: ['mountSecretary'] },
  connect: { file: 'components/connect.js', mounts: ['mountConnect'] },
};

export function createAssembly(ctx) {
  const {
    store, getShell, memory, extractByRules, embedState, llm, chatStreamRaw,
    sync, connect, secretary, parseCaptureIntent, applyTheme,
  } = ctx;
  const handles = {};
  const loading = {};
  let composerHandle = null;
  let hostCache = { tasks: [], pending: [], at: 0 };
  let hostRefreshing = false;
  let secretaryPerms = null;

  const router = createUpdateRouter({
    getRoute: () => store.get().route,
    isEditing: route => editingInScreen(document, route),
  });

  // 流式期间关 role=log 的 aria-live，完成后恢复（M10 读屏不逐 token 刷）。
  const setStreamingLive = streaming => {
    const log = document.querySelector('#screen-chat [role="log"]');
    if (log) log.setAttribute('aria-live', streaming ? 'off' : 'polite');
  };
  const chatStream = coalesceChatStream(chatStreamRaw, { onStreamingChange: setStreamingLive });

  const propsFor = createProps({
    store,
    navigate: route => getShell().navigate(route),
    refreshAll, refreshHost, refreshSecretaryPerms,
    sendText, toast, confirmDlg: confirmDialog, applyTheme, clearTraces,
    memory, llm, sync, connect, secretary, parseCaptureIntent, chatStream,
    getHostCache: () => hostCache,
    resetHostCache: () => { hostCache = { tasks: [], pending: [], at: 0 }; },
    getSecretaryPerms: () => secretaryPerms,
  });

  function refreshCounts() {
    let s = { active: 0, candidate: 0 };
    try { s = memory.stats(); } catch (e) { console.error('[app] memory.stats failed', e); }
    const counts = computeCounts({
      memoryActive: s.active, memoryCandidate: s.candidate,
      tasks: readLocalTasks(localStorage),
    });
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
  function refreshAll() { refreshEnv(); refreshCounts(); }

  async function refreshHost() {
    if (hostRefreshing || connect.state !== 'connected') return;
    hostRefreshing = true;
    try {
      const [t, p] = await Promise.all([connect.listTasks(), connect.pendingTasks()]);
      hostCache = { tasks: t.tasks, pending: p.tasks, at: Date.now() };
      store.set({ hostPending: p.tasks.length });
      refreshCounts();
      router.flushRoute('connect', { force: true });
    } catch (e) {
      console.warn('[app] 主机任务拉取失败（保留缓存）', e?.message || e);
    } finally { hostRefreshing = false; }
  }

  async function refreshSecretaryPerms() {
    try {
      const list = await secretary.permissionStatus();
      secretaryPerms = list.map(p => ({
        key: p.id === 'notification-listener' ? 'notification-access' : p.id,
        status: p.status === 'granted' ? 'granted' : p.status === 'denied' || p.status === 'blocked' ? 'denied'
          : p.status === 'unavailable' ? 'unavailable' : 'prompt',
      }));
      router.flushRoute('secretary', { force: true });
    } catch { /* 权限状态读不到时组件按未申请展示，不编造已授权 */ }
  }

  async function ensureComponent(route, force = false) {
    if (handles[route]) { router.flushRoute(route); return handles[route]; }
    if (loading[route]) return loading[route];
    const reg = REGISTRY[route];
    const shell = getShell();
    shell.setScreenState(route, 'loading');
    loading[route] = (async () => {
      try {
        const mod = await import(`../${reg.file}${force ? `?retry=${Date.now()}` : ''}`);
        const mount = reg.mounts.map(n => mod[n]).find(f => typeof f === 'function');
        if (!mount) throw new Error(`${reg.file} 没有导出契约 mount 函数`);
        const screen = document.querySelector(`#screen-${route}`);
        screen.replaceChildren();
        handles[route] = mount(screen, propsFor(route)) || {};
        router.register(route, handles[route], () => propsFor(route), ROUTE_DEPS[route] || []);
        shell.setScreenState(route, 'ready');
        refreshAll();
        return handles[route];
      } catch (e) {
        console.error(`[app] ${route} 装配失败`, e);
        shell.setScreenState(route, 'error', {
          error: e?.message || String(e),
          onRetry: () => ensureComponent(route, true),
        });
        return null;
      } finally { delete loading[route]; }
    })();
    return loading[route];
  }

  async function ensureComposer() {
    try {
      const mod = await import('../components/composer.js');
      const mountEl = document.querySelector('#composerMount');
      mountEl.replaceChildren();
      composerHandle = mod.mountComposer(mountEl, {
        theme: store.get().theme, busy: store.get().chatBusy,
        placeholder: themeMeta(store.get().theme).composerPh,
        onSend: text => sendText(text),
      }) || {};
    } catch (e) {
      // C06 是唯一输入栏（删壳兜底后）：装配失败显式报错，不静默无输入框。
      console.error('[app] composer 装配失败', e);
      getShell().showError(`输入栏没装配成功：${e?.message || e}。本地记忆和待办都还在，可以重新加载。`);
    }
  }

  function updateComposer() {
    const s = store.get();
    try {
      composerHandle?.update?.({ theme: s.theme, busy: s.chatBusy, placeholder: themeMeta(s.theme).composerPh });
    } catch (e) { console.error('[app] composer.update failed', e); }
  }

  // 清对话痕迹单入口：优先 chat 组件 clear()（同步其内存态），未装配时删键。
  function clearTraces() {
    if (handles.chat && typeof handles.chat.clear === 'function') {
      const before = (() => { try { return JSON.parse(localStorage.getItem('sa_chat_v1'))?.messages?.length; } catch { return null; } })();
      handles.chat.clear();
      return { removed: before ?? undefined };
    }
    let removed = null;
    try {
      const raw = JSON.parse(localStorage.getItem('sa_chat_v1') || 'null');
      const arr = Array.isArray(raw) ? raw : raw?.messages;
      if (Array.isArray(arr)) removed = arr.length;
    } catch { /* 按未知报 */ }
    localStorage.removeItem('sa_chat_v1');
    return { removed: removed ?? undefined };
  }

  async function sendText(text) {
    const value = String(text || '').trim();
    if (!value || store.get().chatBusy) return;
    getShell().navigate('chat');
    const chat = handles.chat || (await ensureComponent('chat'));
    if (chat && typeof chat.send === 'function') {
      store.set({ chatBusy: true });
      try { await chat.send(value); }
      catch (e) { getShell().showError(`发送失败：${e?.message || e}。可以重试。`); }
      finally { store.set({ chatBusy: false }); refreshAll(); }
      return;
    }
    if (/你记得我什么|查记忆|我的记忆/.test(value)) {
      const items = memory.list();
      await confirmDialog({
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
      toast('对话组件还没装配完成，这条没有发出去', { type: 'error' });
    }
  }

  async function onMenuAction(action) {
    if (action === 'settings') { getShell().navigate('me'); return; }
    if (action === 'clear-chat') {
      const ok = await confirmDialog({
        title: '清空对话记录？', body: '只清对话记录，本地记忆和待办不受影响。', okLabel: '清空', danger: true,
      });
      if (!ok) return;
      clearTraces();
      toast('对话记录已清空');
      return;
    }
    if (action === 'about') {
      const s = memory.stats();
      await confirmDialog({
        title: '关于本地记忆',
        body: `记忆库本体只存在这台手机里，不出手机。\n已记住 ${s.active} 条 · 待确认 ${s.candidate} 条 · 占用约 ${s.bytes} 字节。\n填了模型 API 时，发给模型的只有当次对话与本地召回片段。`,
        okLabel: '知道了',
      });
    }
  }

  // store 变化 -> 选择性更新（M3）；路由变化装配/补脏；composer 只跟 theme/busy。
  function onStoreChange(s, changed) {
    if (changed.includes('route')) ensureComponent(s.route);
    router.notify(changed);
    if (changed.includes('theme') || changed.includes('chatBusy')) updateComposer();
  }
  // 编辑失焦后补上被延后的 update（焦点离开编辑控件才 flush）。
  function onFocusOut() {
    const route = store.get().route;
    requestAnimationFrame(() => router.flushRoute(route));
  }

  return {
    refreshAll, refreshHost, refreshSecretaryPerms, ensureComponent, ensureComposer,
    sendText, onMenuAction, onStoreChange, onFocusOut,
  };
}
