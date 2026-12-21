// C07 记忆面板：筛选 segmented / 来源分层（文档不混排）/ 搜索召回 / 手动添加 / 分页
// 内部组合 C08（条目）+ C09（健康度）。props: { onCountsChange?, memory?, toast? }
//   memory 默认用后端单例（../memory.js），可注入同签名实现便于联调；
//   toast 可注入，缺省走 C12 states toast 单份（面板内嵌 toast 兜底已删，R2 M4）。
// 共享层收敛（R2 M4）：segmented/chips/field/icon/el 走 C14 primitives，
// empty/error/skeleton/toast 走 C12 states，面板不再私造第二份。
// 后端接口（契约 §4 冻结）：list / recall / add / stats / approve / forget / correct。
// 撤销忘掉 = add(原文本,{source:'撤销恢复'}) 生成新条目，已忘掉记录不破坏（契约 C08）。
// 来源落盘为独立枚举 undo-restore（trusted 同 manual，撞墓碑放行），
// 面板不再需要本机标注表兜底（R1 P1 已根治）。
import { memory as defaultMemory, embedState } from '../memory.js';
import { memoryWritePauseInfo } from '../modules/llm.js';
import { mountMemoryItem, stripMemoryPrefix, isDocItem as isDoc } from './memory-item.js';
import { mountMemoryHealth } from './memory-health.js';
import { el, iconEl, mountSegmented, mountField, chip, UNDO_WINDOW_MS, bindScrollFade, refreshScrollFade } from './primitives.js';
import { toast as statesToast, renderEmpty, renderError, renderSkeleton } from './states.js';

const PAGE = 20;
const MAX_LEN = 300;

let panelSeq = 0;

export function mountMemoryPanel(root, props = {}) {
  const memory = props.memory || defaultMemory;
  // 写入暂停真因（R3 P1）：注入优先（测试/联调），缺省读 llm 终态；
  // 区分真私密与配置未确证，禁止拿 writePaused 布尔套私密文案。
  const pauseInfo = () => {
    try { return props.writePauseInfo?.() || memory.writePauseInfo || memoryWritePauseInfo(); }
    catch { return { paused: false, kind: null, reason: null, recovery: null }; }
  };
  const onCountsChange = props.onCountsChange;
  const ac = new AbortController();
  const { signal } = ac;

  const state = {
    tab: 'active',            // 'active' | 'candidate'
    source: 'personal',       // 'personal' | 'doc' | 'all'（文档默认不混排）
    query: '',
    searching: false,
    searchError: '',
    searchResults: null,      // null = 未在搜索
    visible: PAGE,
    activeItems: [],
    candidateItems: [],
    stats: null,
    docCount: 0,
    adding: false,
    addError: '',
  };
  let itemMounts = [];
  let searchSeq = 0;
  const uid = `mem-panel-${++panelSeq}`; // 双挂载 id 不撞（R2 M12）
  let lastDataSig = null;
  let lastSegSig = '';
  let lastChipsSig = '';
  let debounce = null;

  root.classList.add('mem-panel');
  root.replaceChildren();

  // ---------- 静态骨架（动态区各自渲染，禁止整页重挂） ----------
  const healthMount = el('section');
  const health = mountMemoryHealth(healthMount, {
    stats: null, embed: embedState,
    onGotoCandidates: () => switchTab('candidate'),
  });

  // 筛选 segmented：C14 mountSegmented 单份（私造 seg 已删）
  const segMount = el('div', 'mem-panel__seg');
  const segOptions = cand => [
    { value: 'active', label: '已记住' },
    { value: 'candidate', label: '待确认', badge: cand || 0, badgeTone: 'danger-solid' },
  ];
  const seg = mountSegmented(segMount, {
    label: '记忆筛选', role: 'tab', value: state.tab, options: segOptions(0),
    onChange: key => switchTab(key),
  });
  function syncSeg(cand) {
    const sig = `${state.tab}:${cand}`;
    if (sig === lastSegSig) return;
    lastSegSig = sig;
    seg.update({ value: state.tab, options: segOptions(cand) });
  }

  // 来源分层 chips（有文档时才出现，避免无数据噪声）：C14 chip 单份 + 委托
  const chips = el('div', 'mem-panel__chips');
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', '按来源筛选');
  bindScrollFade(chips, 'x');
  chips.addEventListener('click', e => {
    const btn = e.target.closest?.('[data-value]');
    if (!btn || !chips.contains(btn)) return;
    state.source = btn.dataset.value; state.visible = PAGE; renderList();
  }, { signal });
  function syncChips() {
    const counts = {
      personal: state.activeItems.length - state.docCount,
      doc: state.docCount,
      all: state.activeItems.length,
    };
    const sig = `${state.source}:${counts.personal}:${counts.doc}:${counts.all}`;
    if (sig === lastChipsSig) return;
    lastChipsSig = sig;
    chips.innerHTML = [['personal', '个人事实'], ['doc', '文档参考'], ['all', '全部']]
      .map(([key, label]) => chip({
        label, count: counts[key], selected: state.source === key, dataValue: key,
      })).join('');
    refreshScrollFade(chips);
  }

  // 搜索 / 手动添加：C14 mountField 单份（清除钮/图标/aria 都走共享层）
  const searchForm = el('form', 'mem-panel__field-row');
  const searchMount = el('div', 'mem-panel__field-mount');
  const searchField = mountField(searchMount, {
    id: `${uid}-query`, ariaLabel: '搜索记忆', icon: 'search', type: 'search',
    placeholder: '搜记忆，如：咖啡', enterKeyHint: 'search',
    onClear: () => clearSearch(),
    onInput: v => {
      clearTimeout(debounce);
      const q = v.trim();
      if (!q) {
        if (state.searchResults || state.searchError) { clearSearchState(); renderList(); }
        return;
      }
      debounce = setTimeout(() => runSearch(q), 350);
    },
  });
  const queryInput = searchField.input;
  const searchBtn = el('button', 'mem-panel__pill', '搜索');
  searchBtn.type = 'submit';
  searchForm.append(searchMount, searchBtn);

  const addForm = el('form', 'mem-panel__field-row');
  const addMount = el('div', 'mem-panel__field-mount');
  const addField = mountField(addMount, {
    id: `${uid}-new`, ariaLabel: '手动记一条', icon: 'plus', clearable: false,
    placeholder: '手动记一条，如：妈妈生日是3月5号', enterKeyHint: 'done',
    maxLength: MAX_LEN,
  });
  const addInput = addField.input;
  const addBtn = el('button', 'mem-panel__pill', '记住');
  addBtn.type = 'submit';
  addForm.append(addMount, addBtn);
  const addErr = el('p', 'mem-panel__form-err');
  addErr.setAttribute('role', 'alert');
  addErr.hidden = true;

  const meta = el('p', 'mem-panel__meta');
  meta.setAttribute('aria-live', 'polite');
  meta.tabIndex = -1;

  const listEl = el('div', 'mem-panel__list');
  const moreBtn = el('button', 'mem-panel__more', '加载更多');
  moreBtn.type = 'button';
  moreBtn.hidden = true;

  root.append(healthMount, segMount, chips, searchForm, addForm, addErr, meta, listEl, moreBtn);

  // ---------- 数据 ----------
  function currentItems() {
    if (state.searchResults) {
      return state.searchResults.filter(i =>
        state.source === 'all' ? true : state.source === 'doc' ? isDoc(i) : !isDoc(i));
    }
    if (state.tab === 'candidate') return state.candidateItems;
    return state.activeItems.filter(i =>
      state.source === 'all' ? true : state.source === 'doc' ? isDoc(i) : !isDoc(i));
  }

  function refresh({ keepVisible = false } = {}) {
    state.activeItems = memory.list('active');
    state.candidateItems = memory.list('candidate');
    state.stats = memory.stats();
    // 数据签名早退（R2）：条目/统计/语义状态全等时不重建列表与健康卡，
    // update() 不再无条件全量销毁重建（编辑态与滚动位置都保住）。
    const sig = JSON.stringify([
      state.stats, embedState?.ready, embedState?.error || '',
      pauseInfo().kind, pauseInfo().reason,
      state.activeItems.map(i => [i.id, i.updated, i.text, i.kind, i.source, i.hits, i.conflict_with]),
      state.candidateItems.map(i => [i.id, i.updated, i.text, i.kind, i.source, i.hits, i.conflict_with]),
    ]);
    if (keepVisible && sig === lastDataSig) return;
    lastDataSig = sig;
    if (!keepVisible) state.visible = PAGE;
    const docCount = state.activeItems.filter(isDoc).length;
    state.docCount = docCount;
    const lastUpdated = state.activeItems.reduce((m, i) => Math.max(m, i.updated || 0), 0) || null;
    health.update({
      stats: state.stats, embed: embedState, docCount, lastUpdated,
      writePause: pauseInfo(),
    });
    const cand = state.stats.candidate;
    syncSeg(cand);
    syncChips();
    if (onCountsChange) {
      onCountsChange({
        memoryActive: state.stats.active,
        memoryCandidate: state.stats.candidate,
        stats: state.stats,
      });
    }
    renderList();
  }

  // ---------- 列表渲染（分页：只挂载 visible 条，加载更多只追加） ----------
  function destroyItems() {
    for (const m of itemMounts) m.destroy();
    itemMounts = [];
  }

  function itemProps(item) {
    // 待确认对照（R7）：conflict_with 解析成已有条目传卡片展示成因与
    // 确认后果（合并取代/保留旧条），不让用户对着孤条盲确认。
    const byId = new Map([...state.activeItems, ...state.candidateItems]
      .map(i => [i.id, i]));
    const rivals = (Array.isArray(item.conflict_with) ? item.conflict_with : [])
      .map(id => byId.get(id)).filter(r => r && r.id !== item.id);
    return {
      item,
      rivals,
      mode: state.tab === 'candidate' && !state.searchResults ? 'candidate' : 'active',
      highlight: state.searchResults ? state.query : '',
      onApprove: id => mutate(() => memory.approve(id),
        rivals.length ? '已确认记住，上面那条已被这条取代合并' : '已确认记住'),
      onReject: id => forgetWithUndo(id,
        rivals.length ? '已拒绝这条候选，上面那条保留' : '已拒绝这条候选'),
      onCorrect: async (id, text) => {
        const ok = await memory.correct(id, text);
        if (!ok) return false;
        // 改完仍与已记住的太像会被降回待确认（R7 correct 旁路收口），
        // toast 必须明说没即时生效，并切到待确认页让用户裁决。
        const stillCandidate = memory.list('candidate').some(i => i.id === id);
        if (stillCandidate) {
          state.tab = 'candidate';
          refresh({ keepVisible: true });
          showToast('已纠正，但和已记住的一条太像，先放待确认了；确认后才合并生效');
        } else {
          showToast('已纠正，新说法即时生效');
          refresh({ keepVisible: true });
        }
        return true;
      },
      onForget: id => forgetWithUndo(id, '已忘掉'),
    };
  }

  function mountSlice(items, from, to) {
    for (const item of items.slice(from, to)) {
      const wrap = el('article');
      listEl.append(wrap);
      itemMounts.push(mountMemoryItem(wrap, itemProps(item)));
    }
  }

  function emptyState(kind) {
    const box = el('div', 'mem-panel__empty');
    const conf = {
      'no-memory': ['还没有记住什么', '在上面手动记一条，或去聊天里说「记住我喜欢…」。', '去记一条', () => addInput.focus()],
      'no-candidate': ['没有待确认的候选', '自动记住开着时新记忆直接生效；只有和已记住的冲突、太像或转发导入的才到这里等你裁决。', null, null],
      'no-doc': ['没有文档参考', '导入的文档会单独放在这里，不和个人事实混排。', null, null],
      'no-result': [`没找到和「${state.query}」相关的记忆`, '换个说法试试，或清空搜索看全部。', '清空搜索', () => clearSearch()],
    }[kind];
    renderEmpty(box, {
      icon: 'brain', title: conf[0], body: conf[1],
      ctaLabel: conf[2] || '', onCta: conf[3] || undefined, compact: true,
    });
    return box;
  }

  function renderList() {
    syncSeg(state.stats?.candidate || 0);
    syncChips();
    addForm.hidden = state.tab === 'candidate';
    chips.hidden = state.docCount === 0 || state.tab === 'candidate';
    searchBtn.disabled = state.searching;
    searchBtn.textContent = state.searching ? '搜索中…' : '搜索';

    destroyItems();
    listEl.replaceChildren();
    listEl.setAttribute('aria-busy', state.searching ? 'true' : 'false');

    if (state.searching) {
      meta.textContent = `正在手机本地找「${state.query}」…`;
      renderSkeleton(listEl, { rows: 3, variant: 'card', label: '正在搜索记忆' });
      moreBtn.hidden = true;
      return;
    }
    if (state.searchError) {
      meta.textContent = '';
      const box = el('div', 'mem-panel__empty mem-panel__empty--error');
      renderError(box, {
        title: '搜索失败', msg: state.searchError, compact: true,
        onRetry: () => runSearch(state.query),
      });
      listEl.append(box);
      moreBtn.hidden = true;
      return;
    }

    const items = currentItems();
    const shown = Math.min(state.visible, items.length);
    if (state.searchResults) {
      meta.textContent = items.length
        ? `「${state.query}」找到 ${items.length} 条（按相关程度排）· 显示 ${shown} 条`
        : '';
    } else if (state.tab === 'candidate') {
      meta.textContent = items.length ? `${items.length} 条待确认，确认后才生效` : '';
    } else {
      const scope = state.source === 'doc' ? '文档参考' : state.source === 'all' ? '全部记忆' : '个人事实';
      meta.textContent = items.length ? `${scope}共 ${items.length} 条 · 显示 ${shown} 条` : '';
    }

    if (!items.length) {
      const kind = state.searchResults ? 'no-result'
        : state.tab === 'candidate' ? 'no-candidate'
        : state.source === 'doc' ? 'no-doc' : 'no-memory';
      listEl.append(emptyState(kind));
      moreBtn.hidden = true;
      return;
    }
    mountSlice(items, 0, shown);
    moreBtn.hidden = shown >= items.length;
    if (!moreBtn.hidden) moreBtn.textContent = `加载更多（还剩 ${items.length - shown} 条）`;
  }

  moreBtn.addEventListener('click', () => {
    const items = currentItems();
    const from = Math.min(state.visible, items.length);
    state.visible += PAGE;
    const to = Math.min(state.visible, items.length);
    mountSlice(items, from, to); // 只追加新一页，不重渲染已有条目
    meta.textContent = meta.textContent.replace(/显示 \d+ 条/, `显示 ${to} 条`);
    moreBtn.hidden = to >= items.length;
    if (!moreBtn.hidden) moreBtn.textContent = `加载更多（还剩 ${items.length - to} 条）`;
  }, { signal });

  // ---------- 交互 ----------
  function switchTab(tab) {
    if (state.tab === tab && !state.searchResults) return;
    state.tab = tab;
    state.visible = PAGE;
    if (tab === 'candidate') clearSearchState();
    renderList();
  }

  function clearSearchState() {
    state.query = '';
    state.searchResults = null;
    state.searchError = '';
    searchField.setValue('');
  }
  function clearSearch() {
    clearSearchState();
    state.visible = PAGE;
    renderList();
    queryInput.focus();
  }

  async function runSearch(q) {
    const query = q.trim();
    if (!query) { clearSearch(); return; }
    state.tab = 'active'; // 搜索只查已记住（候选未确认不生效）
    state.query = query;
    state.searching = true;
    state.searchError = '';
    state.visible = PAGE;
    const seq = ++searchSeq;
    renderList();
    try {
      const results = await memory.recall(query, 50);
      if (seq !== searchSeq) return; // 过期结果丢弃
      const byId = new Map(results.map(i => [i.id, i]));
      const literal = memory.list('active')
        .filter(i => i.text.toLowerCase().includes(query.toLowerCase()))
        .map(i => byId.get(i.id) || i); // 无 recall 分数的字面命中不编造相关度
      const literalIds = new Set(literal.map(i => i.id));
      state.searchResults = [...literal, ...results.filter(i => !literalIds.has(i.id))];
    } catch (e) {
      if (seq !== searchSeq) return;
      state.searchResults = null;
      state.searchError = `本地搜索出错：${e && e.message ? e.message : e}。记忆本身没丢，点重试。`;
    }
    state.searching = false;
    renderList();
  }

  searchForm.addEventListener('submit', e => {
    e.preventDefault();
    runSearch(queryInput.value);
  }, { signal });
  addForm.addEventListener('submit', async e => {
    e.preventDefault();
    const text = stripMemoryPrefix(addInput.value);
    state.addError = '';
    if (!text) state.addError = '先写点内容再记住，比如「妈妈生日是3月5号」。';
    else if (text.length > MAX_LEN) state.addError = `太长了，控制在 ${MAX_LEN} 字以内。`;
    addErr.hidden = !state.addError;
    addErr.textContent = state.addError;
    if (state.addError) { addInput.focus(); return; }
    if (state.adding) return;
    state.adding = true;
    addBtn.disabled = true;
    addBtn.textContent = '记住中…';
    try {
      const existed = state.activeItems.some(i => i.text === text);
      const item = await memory.add(text, { source: '手动' });
      if (!item) {
        // 报错区分真因（R3 P1）：真私密才说私密；未确证明说未确证+恢复
        // 路径，禁止假状态文案；两者都不是才走墓碑/重复口径。
        const pause = pauseInfo();
        const paused = pause.paused || memory.writePaused || memory.stats?.().write_paused;
        throw new Error(!paused
          ? '没记上（可能与已忘掉的内容相同），再试一次'
          : pause.kind === 'private'
            ? '私密模式开着，记忆写入已暂停；关掉私密模式（我的 → 数据与私密）再记'
            : `没记上：${pause.reason || '记忆写入已暂停，原因未确证'}。${pause.recovery || '去「我的 → 模型 API」重新保存配置后再记'}`);
      }
      addInput.value = '';
      clearSearchState();
      state.source = 'personal';
      // 按成因明说（R7）：手动记的近重候选/静默吸收不许报「记住了」
      // 假成功——吸收条数没涨，候选还没生效且不在已记住页。
      const outcome = item.admit_outcome;
      if (item.status === 'candidate') {
        state.tab = 'candidate';
        refresh();
        showToast(outcome?.reason === 'semantic-near-dup-candidate'
          ? '这条和已记住的太像，先放待确认了；去确认合并或拒绝保留旧的'
          : outcome?.reason === 'conflict-marked'
            ? '这条和已记住的说法冲突，先放待确认了；确认后才取代旧说法'
            : '这条先放待确认了，确认后才生效');
      } else if (outcome?.action === 'deduped'
        && outcome.reason !== 'trusted-corroboration-promoted') {
        state.tab = 'active';
        refresh();
        showToast(outcome.reason === 'exact-duplicate' || existed
          ? '这条已经记着了，没重复记'
          : '和已记住的太像，没重复记');
      } else {
        state.tab = 'active';
        refresh();
        showToast(existed ? '这条已经记着了，已帮你置顶' : '记住了，就存在这台手机里');
      }
    } catch (err) {
      addErr.hidden = false;
      addErr.textContent = err && err.message ? err.message : '没记上，再试一次';
    } finally {
      state.adding = false;
      addBtn.disabled = false;
      addBtn.textContent = '记住';
    }
  }, { signal });

  // ---------- 变更与撤销 ----------
  async function mutate(fn, okMsg) {
    const ok = await fn();
    if (!ok) return false;
    refresh({ keepVisible: true });
    showToast(okMsg);
    meta.focus({ preventScroll: true });
    return true;
  }

  async function forgetWithUndo(id, okMsg) {
    const item = [...state.activeItems, ...state.candidateItems].find(i => i.id === id)
      || (state.searchResults || []).find(i => i.id === id);
    if (!item) return false;
    const ok = memory.forget(id); // 留已忘掉记录
    if (!ok) return false;
    if (state.searchResults) state.searchResults = state.searchResults.filter(i => i.id !== id);
    refresh({ keepVisible: true });
    meta.focus({ preventScroll: true });
    showToast(okMsg, {
      actionLabel: '撤销',
      onAction: async () => {
        const restored = await memory.add(item.text, {
          kind: item.kind, source: '撤销恢复', status: item.status,
        });
        if (restored) {
          refresh({ keepVisible: true });
          showToast('已恢复，来源标为「撤销恢复」');
        } else {
          showToast('恢复失败，这条还没回来，再试一次');
        }
      },
    });
    return true;
  }

  function showToast(msg, { actionLabel, onAction } = {}) {
    const fn = typeof props.toast === 'function' ? props.toast : statesToast;
    fn(msg, { actionLabel, onAction, timeout: UNDO_WINDOW_MS }); // 撤销窗口与确认文案同源（primitives）
  }

  refresh();

  return {
    update(next = {}) {
      Object.assign(props, next);
      refresh({ keepVisible: true });
    },
    refresh: () => refresh({ keepVisible: true }),
    destroy() {
      ac.abort();
      clearTimeout(debounce);
      destroyItems();
      seg.destroy();
      searchField.destroy();
      addField.destroy();
      health.destroy();
      root.replaceChildren();
      root.classList.remove('mem-panel');
    },
  };
}
