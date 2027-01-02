// 各屏 props 映射（评审 M1：从 app.js 下沉的业务适配层）。
// 回调在工厂内只创建一次并跨 update 复用——引用稳定，chat-stream 不再因
// 新闭包恒判脏（M3）；数据部分每次 propsFor 现算，由 update-router 签名去重。
import { themeMeta } from '../components/app-shell.js';
import { readLocalTasks, localTaskItems, setLocalTaskDone } from './counts.js';
import { emotion } from '../modules/emotion.js';
import { deriveAvatarState, avatarEvent, expressionEvent } from '../modules/avatar-state.js';
import { ASSISTANT_PRESETS } from '../modules/avatar.js';

const momentsPersonaMap = () => Object.fromEntries(
  ASSISTANT_PRESETS.map(p => [p.id, { name: p.name, avatarSrc: p.avatarSrc, heroSrc: p.heroSrc }]));

const HOST_STATUS = {
  queued: 'queued', pending: 'queued', running: 'running', doing: 'running',
  waiting: 'need-you', blocked: 'need-you', 'needs-input': 'need-you', awaiting: 'need-you',
  done: 'done', completed: 'done', success: 'done', failed: 'failed', error: 'failed',
  cancelled: 'failed', canceled: 'failed',
};

export function createProps(ctx) {
  const {
    store, navigate, refreshAll, refreshHost, refreshSecretaryPerms,
    sendText, toast, confirmDlg, applyTheme, clearTraces,
    memory, llm, sync, connect, secretary, parseCaptureIntent,
    getHostCache, resetHostCache, getSecretaryPerms, chatStream, chatTool, personaDraftAction, moments, touch = null,
    chatWithTools = null, toolLayer = null, localLlm = null, openConversation = null,
    conversationAction = null, addFriend = null, onFriendAdded = null, onSearch = null,
    resolveFriend = null, friendsList = null,
  } = ctx;
  const goto = route => navigate(route);

  // ---- 稳定回调（只建一次） ----
  const cb = {
    goto,
    refreshAll,
    // onAsk 只归壳抽屉快捷提问（app.js 直传 shell），home B 版
    // 已删该 prop，装配层不再给 home 传死 prop（R16 P3）。
    onNeedSettings: () => goto('me'),
    onBusyChange: busy => store.set({
      chatBusy: !!busy, ...(busy ? {} : { chatSpeaking: false }),
    }),
    onPhaseChange: phase => {
      if (phase === 'speaking') store.set({ chatSpeaking: true });
    },
    // 事件态统一出口：带身份校验的定时清除，旧定时器不误杀新事件
    onAvatarEvent: state => {
      const ev = avatarEvent(state, 4000);
      store.set({ avatarEvent: ev });
      setTimeout(() => {
        if (store.get().avatarEvent === ev) store.set({ avatarEvent: null });
      }, ev.until - Date.now() + 100);
    },
    onTurnEnd: ok => { if (ok) cb.onAvatarEvent('happy'); },
    // 逐句表情统一出口：流式/TTS 每句刷新，身份校验定时清除；
    // 传 null 立刻清（新一轮开始不带上一句的脸）。
    onExpression: state => {
      if (!state) { store.set({ avatarExpression: null }); return; }
      const ev = expressionEvent(state);
      store.set({ avatarExpression: ev });
      setTimeout(() => {
        if (store.get().avatarExpression === ev) store.set({ avatarExpression: null });
      }, ev.until - Date.now() + 100);
    },
    onAvatarTap: () => goto('touch'), // 点头像/大图进全屏互动页（完整形象）
    onGotoMemory: () => goto('memory'),
    toast: (m, o) => toast(m, o),
    onThemeChange: theme => applyTheme(theme),
    onGoodnight: () => sendText('晚安'),
    onPrivateModeChange: () => refreshAll(),
    // scope/confirm 透传（R2 N1/P0-1）：丢弃参数曾把「清除全部」降级成只清对话
    onClearTraces: (opts) => clearTraces(opts),
  };

  const connectCb = {
    onSaveConfig: async ({ address, token }) => {
      await connect.configureManual({ base: address, token });
      refreshAll(); refreshHost();
    },
    onPairCode: async code => {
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
    onForgetHost: async () => {
      await connect.unpair(); resetHostCache(); store.set({ hostPending: 0 }); refreshAll();
    },
    onDispatch: async text => {
      const r = await connect.dispatch({ text });
      toast(r.text ? `主机已接单：${r.text.slice(0, 60)}` : '主机已接单，进度看主机任务');
      refreshHost();
      return r;
    },
    onNeedYouAction: async (id, action) => {
      if (action === 'open') { goto('tasks'); return; }
      throw new Error('主机未提供 App 内审批端点（已核实端点只有任务/待处理只读）；请在主机 Workbench 处理，这里不假装已确认');
    },
    onInterject: async (id, text) => {
      const r = await connect.interject(id, text);
      toast('插话已送达主机任务');
      refreshHost();
      return r;
    },
    onTaskOpen: id => {
      const t = getHostCache().tasks.find(x => x.id === id);
      if (t) toast(`${t.title} · 状态 ${t.status}（详情在主机 Workbench）`);
    },
  };

  const secretaryCb = {
    onCapture: async kind => {
      if (kind === 'text') {
        goto('chat');
        toast('直接打字，或说「记住…」');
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
        toast(att.memoryLinked ? '照片已存，并记进记忆' : '照片已存附件');
        refreshAll();
      }
    },
    onItemToggle: async (id, done) => {
      // 本地待办（sa_tasks_v1）回写原键，秘书勾选与任务页同源不分叉。
      if (String(id).startsWith('local-task:')) {
        if (!setLocalTaskDone(localStorage, id, done)) toast('这条待办没改成，本地存储不可用');
        refreshAll();
        return;
      }
      const rem = secretary.listReminders().find(r => r.id === id);
      if (rem) { if (done) secretary.completeReminder(id); }
      else secretary.transitionTask(id, done ? 'done' : 'todo');
      secretary.syncNativeAlarms().catch(() => {});
      refreshAll();
    },
    onItemSnooze: async id => { secretary.snoozeReminder(id, 10); refreshAll(); },
    onNeedYou: async item => {
      if (item.kind === 'memory-candidate' || item.route) { goto(item.route || 'memory'); return; }
      const ok = await confirmDlg({ title: item.title, body: item.detail || '确认处理这件事？', okLabel: '同意' });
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
    onRequestPermission: async key => {
      const id = key === 'notification-access' ? 'notification-listener' : key;
      const r = await secretary.requestPermission(id);
      refreshSecretaryPerms();
      return { status: r.status === 'granted' ? 'granted' : r.status === 'denied' || r.status === 'blocked' ? 'denied' : 'prompt' };
    },
    onOpenSettings: async key => {
      const id = key === 'notification-access' ? 'notification-listener' : key;
      await secretary.openPermissionSettings(id);
      refreshSecretaryPerms();
    },
    onRetry: () => { refreshAll(); refreshSecretaryPerms(); },
  };

  function connectProps(base) {
    const h = connect.health();
    const hostCache = getHostCache();
    const statusMap = {
      unpaired: 'unconfigured', pairing: 'connecting', connecting: 'connecting',
      connected: 'connected', offline: 'degraded', 'auth-failed': 'auth-failed',
    };
    return {
      ...base, ...connectCb,
      assistantName: base.assistant?.name || (base.theme === 'nova' ? '澜姐' : '小桃'),
      status: statusMap[h.state] || 'unconfigured',
      tier: h.tier === 2 ? 'cloud' : h.tier === 1 ? 'home' : null,
      config: {
        address: h.base || '', addressKind: h.form === 'loopback' ? 'lan' : h.form,
        tokenSaved: h.has_token, hostName: h.host_name, fingerprint: h.fingerprint_short,
      },
      health: {
        // 出站通道明说进 UI（R16 P3）：native-bridge/web-fetch
        // 在连接中心健康卡呈现，飞书模式受 CORS 约束不再只藏 API 面。
        transport: h.transport,
        latencyMs: h.latency_ms, version: h.host_version,
        lastCheckedAt: h.last_probe_at, lastSeenAt: h.last_ok_at,
        checks: h.state === 'connected'
          ? [{ key: 'probe', label: '探活', state: 'ok', detail: '任务接口可达' }] : [],
        nextRetryAt: h.next_retry_at, failures: h.consecutive_failures,
        lastError: h.last_error?.message || null,
      },
      syncStatus: (() => {
        try {
          return {
            configured: !!sync.configured,
            queue: sync.queueLength ?? null,
            lastSyncAt: sync.state?.last_sync_at ?? null,
            endpoint: sync.state?.host_sync_endpoint || null,
            authBlocked: !!sync.state?.auth_blocked,
          };
        } catch { return null; }
      })(),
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
    };
  }

  function secretaryProps(base) {
    const now = Date.now();
    // 本地待办与秘书自有事项合并（修假零）；与 D 线协调点：本地条目 id 带
    // local-task: 前缀、source=local-tasks，秘书后端若将来同源下发按此前缀去重。
    const localTasks = readLocalTasks(localStorage, new Date(now));
    let items = localTaskItems(localTasks);
    let needYou = localTasks.filter(t => t.overdue).map(t => ({
      id: `local-task:${t.id}`, title: `逾期待办：${t.b}`,
      detail: '去今日待办处理或标记完成', kind: 'overdue', route: 'tasks',
      at: t.dueAt ? t.dueAt.getTime() : null,
    }));
    let notifications = null, nativeBridge = false;
    try {
      nativeBridge = secretary.stats().nativeBridge;
      items = [
        ...items,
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
        ...needYou,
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
        total: sum.total, important: (sum.highlights || []).length,
        updatedAt: sum.updatedAt ?? null, // 数据真源时间（N4），非构造时间恒脏
        groups: (sum.byApp || []).map(g => ({ app: g.app, count: g.count })),
      } : null; // 无原生桥且无数据：明说缺席，不编造 0 条摘要
    } catch (e) {
      console.warn('[app] secretary 快照失败', e);
    }
    return {
      ...base, ...secretaryCb,
      assistantName: base.assistant?.name || (base.theme === 'nova' ? '澜姐' : '小桃'),
      avatarSrc: base.assistant?.src || themeMeta(base.theme).avatarSrc,
      snapshot: {
        items, needYou, notifications,
        permissions: getSecretaryPerms() || [],
        capabilities: {
          text: { available: true },
          voice: nativeBridge ? { available: true } : { available: false, reason: '浏览器无原生语音桥，App 内可用' },
          photo: nativeBridge ? { available: true } : { available: false, reason: '浏览器无原生相机桥，App 内可用' },
        },
        timeline: [],
      },
    };
  }

  return function propsFor(route) {
    const s = store.get();
    const base = {
      theme: s.theme, counts: s.counts, online: s.online,
      assistant: s.assistant || null, user: s.user || null,
      persona: s.persona || '', intimacy: s.intimacy || 'assistant',
    };
    switch (route) {
      case 'home': return {
        // greeting/dateLabel 不传：home 组件按真实时钟自算，装配层不复制第三份问候逻辑。
        ...base,
        llmConfigured: s.llmConfigured, llmSavedConfigured: s.llmSavedConfigured,
        privateMode: s.privateMode, modelName: s.modelName,
        stageState: (() => {
          const derived = deriveAvatarState({
            busy: s.chatBusy, speaking: s.chatSpeaking,
            needYou: (s.counts?.needYou || 0) > 0, event: s.avatarEvent,
            expression: s.avatarExpression,
          });
          if (derived !== 'idle') return derived;
          try { return emotion.snapshot(s.assistant?.presetId || 'xiaotao').avatarState; } catch { return 'idle'; }
        })(),
        animate: s.animationEnabled !== false,
        stageSpeaking: !!s.chatSpeaking,
        onGoto: cb.goto, onRetry: cb.refreshAll, onAvatarTap: cb.onAvatarTap,
        conversations: s.conversations || [], searchIndex: s.searchIndex || [],
        unreadTotal: s.unreadTotal || 0,
        privateMode: !!s.privateMode,
        onOpenConversation: openConversation,
        onConversationAction: conversationAction,
        onAddFriend: addFriend,
      };
      case 'chat': {
        // 多好友：与谁聊用谁的形象/人设/亲密档（friendId 兼容层），
        // 全局当前形象只作缺省兜底。
        const friend = resolveFriend ? resolveFriend(s.chatFriendId || s.activeFriendId) : null;
        return {
        ...base,
        friendId: friend?.presetId || s.chatFriendId || s.activeFriendId || s.assistant?.presetId || 'xiaotao',
        searchLocate: s.searchLocate || null,
        friends: friendsList ? friendsList() : [],
        toast: cb.toast,
        avatarSrc: friend?.src || s.assistant?.src || themeMeta(s.theme).avatarSrc,
        assistant: friend || s.assistant || null,
        persona: friend?.personaPrompt || base.persona,
        intimacy: friend?.intimacy || base.intimacy,
        assistantName: friend?.name || s.assistant?.name || '',
        emotionPersonaId: friend?.presetId || s.assistant?.presetId || 'xiaotao',
        assistantInitial: friend?.initial || s.assistant?.initial || '',
        userAvatarSrc: s.user?.src || '', userName: s.user?.name || '',
        llmConfigured: s.llmConfigured,
        llmSavedConfigured: s.llmSavedConfigured, privateMode: s.privateMode,
        localLlmEnabled: !!s.localLlmEnabled,
        onNeedSettings: cb.onNeedSettings, onCountsChange: cb.refreshAll,
        onBusyChange: cb.onBusyChange, onPhaseChange: cb.onPhaseChange, onTurnEnd: cb.onTurnEnd, onAvatarEvent: cb.onAvatarEvent, onExpression: cb.onExpression, onGotoMemory: cb.onGotoMemory,
        // 流式 rAF 合并经 deps 缝注入（M10），其余 deps 走组件缺省后端。
        // 大模型优先：兜底开启也不关工具循环，路由在装配层传输内判定。
        deps: { chatStream, chatTool, personaDraftAction, chatWithTools, toolLayer, connect, onOpenHost: () => goto('connect') },
        };
      }
      // writePause/privateMode 必须进 props 签名（R5 体验 P1 回归根因）：
      // 面板内部直读 llm 判暂停，但 router 靠 props 签名决定是否 update；
      // 签名不含暂停态时，切私密后进记忆屏判定「无变化」跳过刷新，
      // 健康度暂停横幅永远不出现。数据随 props 透传，签名自然变化。
      case 'memory': return {
        ...base, onCountsChange: cb.refreshAll, toast: cb.toast,
        onGoto: cb.goto,
        writePause: s.writePause || null, privateMode: !!s.privateMode,
      };
      case 'tasks': return { ...base, syncConfigured: s.syncConfigured, onGoto: cb.goto, onCountsChange: cb.refreshAll };
      case 'me': return {
        ...base, onThemeChange: cb.onThemeChange, onGoto: cb.goto, onConfigChange: cb.refreshAll,
        onGoodnight: cb.onGoodnight,
        // M7/M8：主题只抛回调由壳写；私密模式经后端 llm.setPrivateMode，
        // 清痕经装配层回调——settings 不再直写 sa_private_v1 / sa_chat_v1。
        llm, sync, moments, privateMode: !!llm.privateMode,
        connectState: s.connectState, // 主机右值三态真探活（R6）
        onPrivateModeChange: cb.onPrivateModeChange, onClearTraces: cb.onClearTraces,
        // 记忆备份导出/导入（R5 收工关键路径）：引擎 exportBackup/
        // importBackup 经 props 注入 settings，导入成功后 refreshAll
        // 让计数/modeBar/记忆屏同源刷新，不留旧账。
        memory, onBackupImported: cb.refreshAll,
        localLlm, confirmDlg, toast: cb.toast,
      };
      case 'secretary': return secretaryProps(base);
      case 'connect': return connectProps(base);
      case 'avatar': return {
        ...base, mode: 'assistant', llm, onBack: () => goto('me'), onGoto: cb.goto,
        onFriendAdded,
      };
      case 'discover': return { ...base, onGoto: cb.goto, onSearch };
      case 'moments': return {
        ...base, moments, personaMap: momentsPersonaMap(), toast: cb.toast, confirmDlg,
        // 封面身份接线（2027-01-02 真机实锤）：漏传时 moments normalize
        // 回落 userName='老李'/userAvatarSrc=''，封面永远「老」字牌，
        // 用户换了真实头像也不显示。与 chat 路由同源 s.user。
        userAvatarSrc: s.user?.src || '', userName: s.user?.name || '',
        privateMode: !!s.privateMode, onCountsChange: cb.refreshAll,
      };
      case 'touch': return {
        ...base, onBack: () => goto('chat'),
        tietieActive: !!touch?.tietieActive?.(),
        generateLine: touch?.generateLine || null,
        onTouchLine: touch?.onTouchLine || null,
        onTouchEvent: touch?.onTouchEvent || null,
        generateOutfitViews: touch?.generateOutfitViews || null,
        generateOutfit: touch?.generateOutfit || null,
        confirmDlg,
      };
      case 'user-avatar': return {
        ...base, mode: 'user', llm, onBack: () => goto('me'), onGoto: cb.goto,
      };
      default: return base;
    }
  };
}

/** 每屏依赖的 store 字段（选择性更新，M3）。 */
export const ROUTE_DEPS = {
  home: ['theme', 'counts', 'conversations', 'searchIndex', 'unreadTotal', 'privateMode', 'online', 'llmConfigured', 'llmSavedConfigured', 'privateMode', 'modelName', 'assistant', 'chatBusy', 'chatSpeaking', 'avatarEvent', 'avatarExpression', 'animationEnabled', 'intimacy'],
  chat: ['theme', 'counts', 'online', 'chatFriendId', 'activeFriendId', 'searchLocate', 'llmConfigured', 'llmSavedConfigured', 'privateMode', 'assistant', 'user', 'persona', 'intimacy', 'localLlmEnabled'],
  memory: ['theme', 'counts', 'online', 'writePause', 'privateMode'],
  tasks: ['theme', 'counts', 'online', 'syncConfigured'],
  me: ['theme', 'counts', 'online', 'llmConfigured', 'llmSavedConfigured', 'privateMode', 'syncConfigured', 'connectState', 'assistant', 'user', 'intimacy'],
  secretary: ['theme', 'counts', 'online', 'assistant'],
  connect: ['theme', 'counts', 'online', 'connectState', 'hostPending', 'syncConfigured', 'assistant'],
  avatar: ['theme', 'assistant', 'intimacy', 'llmConfigured', 'privateMode'],
  'user-avatar': ['theme', 'user', 'llmConfigured', 'privateMode'],
  moments: ['theme', 'assistant', 'intimacy', 'privateMode', 'user'],
  discover: ['theme', 'counts'],
  touch: ['theme', 'assistant', 'intimacy', 'privateMode'],
};
