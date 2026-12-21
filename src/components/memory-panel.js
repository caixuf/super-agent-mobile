// C07 记忆面板：筛选 segmented / 来源分层（文档不混排）/ 搜索召回 / 手动添加 / 分页
// 内部组合 C08（条目）+ C09（健康度）。props: { onCountsChange?, memory?, toast? }
//   memory 默认用后端单例（../memory.js），可注入同签名实现便于联调；
//   toast 可注入 C12 的 toast(msg,{actionLabel,onAction})，缺省用面板内撤销条。
// 后端接口（契约 §4 冻结）：list / recall / add / stats / approve / forget / correct。
// 撤销忘掉 = add(原文本,{source:'撤销恢复'}) 生成新条目，已忘掉记录不破坏（契约 C08）。
// 来源落盘为独立枚举 undo-restore（trusted 同 manual，撞墓碑放行），
// 面板不再需要本机标注表兜底（R1 P1 已根治）。
import { memory as defaultMemory, embedState } from '../memory.js';
import { mountMemoryItem, stripMemoryPrefix } from './memory-item.js';

import { mountMemoryHealth } from './memory-health.js';

const PAGE = 20;
const MAX_LEN = 300;

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`); // sprite 由 C02 在 index.html 维护
  svg.append(use);
  return svg;
}
// 文档分类与 C08 徽标口径一致：kind=doc 或 source 带 doc/文档/导入
function isDoc(item) {
  return item.kind === 'doc' || /doc|文档|导入/.test(String(item.source || ''));
}

export function mountMemoryPanel(root, props = {}) {
  const memory = props.memory || defaultMemory;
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
  let toastTimer = null;
  let searchSeq = 0;
  let debounce = null;

  root.classList.add('mem-panel');
  root.replaceChildren();

  // ---------- 静态骨架（动态区各自渲染，禁止整页重挂） ----------
  const healthMount = el('section');
  const health = mountMemoryHealth(healthMount, {
    stats: null, embed: embedState,
    onGotoCandidates: () => switchTab('candidate'),
  });

  const seg = el('div', 'mem-panel__seg');
  seg.setAttribute('role', 'tablist');
  seg.setAttribute('aria-label', '记忆筛选');
  const segBtns = {};
  for (const [key, label] of [['active', '已记住'], ['candidate', '待确认']]) {
    const b = el('button', 'mem-panel__seg-btn');
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.dataset.tab = key;
    b.append(el('span', '', label));
    if (key === 'candidate') {
      const badge = el('i', 'mem-panel__badge');
      badge.hidden = true;
      b.append(badge);
      segBtns.badge = badge;
    }
    b.addEventListener('click', () => switchTab(key), { signal });
    segBtns[key] = b;
    seg.append(b);
  }
  seg.addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const next = state.tab === 'active' ? 'candidate' : 'active';
    switchTab(next);
    segBtns[next].focus();
  }, { signal });

  // 来源分层 chips（有文档时才出现，避免无数据噪声）
  const chips = el('div', 'mem-panel__chips');
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', '按来源筛选');
  const chipBtns = {};
  for (const [key, label] of [['personal', '个人事实'], ['doc', '文档参考'], ['all', '全部']]) {
    const b = el('button', 'mem-panel__chip');
    b.type = 'button';
    b.dataset.source = key;
    b.append(el('span', '', label), el('i', 'mem-panel__chip-count'));
    b.addEventListener('click', () => {
      state.source = key; state.visible = PAGE; renderList();
    }, { signal });
    chipBtns[key] = b;
    chips.append(b);
  }

  // 搜索
  const searchForm = el('form', 'mem-panel__field-row');
  const searchLabel = el('label', 'mem-panel__sr', '搜索记忆');
  searchLabel.htmlFor = 'mem-panel-query';
  // 标签文案与按钮一致说人话（召回是内部黑话，不上屏）
  const searchField = el('span', 'mem-panel__field');
  searchField.append(icon('search'));
  const queryInput = document.createElement('input');
  queryInput.id = 'mem-panel-query';
  queryInput.type = 'search';
  queryInput.placeholder = '搜记忆，如：咖啡';
  queryInput.autocomplete = 'off';
  queryInput.enterKeyHint = 'search';
  const clearBtn = el('button', 'mem-panel__clear');
  clearBtn.type = 'button';
  clearBtn.setAttribute('aria-label', '清空搜索');
  clearBtn.append(icon('x'));
  clearBtn.hidden = true;
  searchField.append(queryInput, clearBtn);
  const searchBtn = el('button', 'mem-panel__pill', '搜索');
  searchBtn.type = 'submit';
  searchForm.append(searchLabel, searchField, searchBtn);

  // 手动添加
  const addForm = el('form', 'mem-panel__field-row');
  const addLabel = el('label', 'mem-panel__sr', '手动记一条');
  addLabel.htmlFor = 'mem-panel-new';
  const addField = el('span', 'mem-panel__field');
  addField.append(icon('plus'));
  const addInput = document.createElement('input');
  addInput.id = 'mem-panel-new';
  addInput.placeholder = '手动记一条，如：妈妈生日是3月5号';
  addInput.autocomplete = 'off';
  addInput.enterKeyHint = 'done';
  addInput.maxLength = MAX_LEN;
  addField.append(addInput);
  const addBtn = el('button', 'mem-panel__pill', '记住');
  addBtn.type = 'submit';
  addForm.append(addLabel, addField, addBtn);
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

  // 面板内 toast（C12 未注入时）：撤销动作 + 关闭，6 秒自动消失，悬停/聚焦暂停
  const toastEl = el('div', 'mem-panel__toast');
  toastEl.setAttribute('role', 'status');
  toastEl.setAttribute('aria-live', 'polite');
  toastEl.hidden = true;

  root.append(healthMount, seg, chips, searchForm, addForm, addErr, meta, listEl, moreBtn, toastEl);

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
    if (!keepVisible) state.visible = PAGE;
    const docCount = state.activeItems.filter(isDoc).length;
    state.docCount = docCount;
    const lastUpdated = state.activeItems.reduce((m, i) => Math.max(m, i.updated || 0), 0) || null;
    health.update({ stats: state.stats, embed: embedState, docCount, lastUpdated });
    const cand = state.stats.candidate;
    segBtns.badge.hidden = cand === 0;
    segBtns.badge.textContent = cand > 99 ? '99+' : String(cand);
    segBtns.candidate.setAttribute('aria-label', cand ? `待确认，${cand} 条` : '待确认');
    chipBtns.personal.querySelector('.mem-panel__chip-count').textContent = state.activeItems.length - docCount;
    chipBtns.doc.querySelector('.mem-panel__chip-count').textContent = docCount;
    chipBtns.all.querySelector('.mem-panel__chip-count').textContent = state.activeItems.length;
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
    return {
      item,
      mode: state.tab === 'candidate' && !state.searchResults ? 'candidate' : 'active',
      highlight: state.searchResults ? state.query : '',
      onApprove: id => mutate(() => memory.approve(id), '已确认记住'),
      onReject: id => forgetWithUndo(id, '已拒绝这条候选'),
      onCorrect: async (id, text) => {
        const ok = await memory.correct(id, text);
        if (!ok) return false;
        showToast('已纠正，新说法即时生效');
        refresh({ keepVisible: true });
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
    box.append(icon('brain'));
    const conf = {
      'no-memory': ['还没有记住什么', '在上面手动记一条，或去聊天里说「记住我喜欢…」。', '去记一条', () => addInput.focus()],
      'no-candidate': ['没有待确认的候选', '对话里学到和自动整理出的新记忆会先到这里，你确认后才生效。', null, null],
      'no-doc': ['没有文档参考', '导入的文档会单独放在这里，不和个人事实混排。', null, null],
      'no-result': [`没找到和「${state.query}」相关的记忆`, '换个说法试试，或清空搜索看全部。', '清空搜索', () => clearSearch()],
    }[kind];
    box.append(el('h4', 'mem-panel__empty-title', conf[0]));
    box.append(el('p', 'mem-panel__empty-sub', conf[1]));
    if (conf[2]) {
      const b = el('button', 'mem-panel__pill mem-panel__pill--ghost', conf[2]);
      b.type = 'button';
      b.addEventListener('click', conf[3], { signal });
      box.append(b);
    }
    return box;
  }

  function renderList() {
    // segmented / chips 选中态
    for (const key of ['active', 'candidate']) {
      const on = state.tab === key;
      segBtns[key].classList.toggle('mem-panel__seg-btn--on', on);
      segBtns[key].setAttribute('aria-selected', on ? 'true' : 'false');
      segBtns[key].tabIndex = on ? 0 : -1;
    }
    for (const key of Object.keys(chipBtns)) {
      const on = state.source === key;
      chipBtns[key].classList.toggle('mem-panel__chip--on', on);
      chipBtns[key].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    addForm.hidden = state.tab === 'candidate';
    chips.hidden = state.docCount === 0 || state.tab === 'candidate';
    searchBtn.disabled = state.searching;
    searchBtn.textContent = state.searching ? '搜索中…' : '搜索';

    destroyItems();
    listEl.replaceChildren();
    listEl.setAttribute('aria-busy', state.searching ? 'true' : 'false');

    if (state.searching) {
      meta.textContent = `正在手机本地找「${state.query}」…`;
      for (let i = 0; i < 3; i++) {
        const sk = el('div', 'mem-panel__skeleton');
        sk.setAttribute('aria-hidden', 'true');
        sk.append(el('i'), el('i'), el('i'));
        listEl.append(sk);
      }
      moreBtn.hidden = true;
      return;
    }
    if (state.searchError) {
      meta.textContent = '';
      const box = el('div', 'mem-panel__empty mem-panel__empty--error');
      box.append(el('h4', 'mem-panel__empty-title', '搜索失败'));
      box.append(el('p', 'mem-panel__empty-sub', state.searchError));
      const retry = el('button', 'mem-panel__pill mem-panel__pill--ghost', '重试');
      retry.type = 'button';
      retry.addEventListener('click', () => runSearch(state.query), { signal });
      box.append(retry);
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
    queryInput.value = '';
    clearBtn.hidden = true;
  }
  function clearSearch() {
    clearSearchState();
    state.visible = PAGE;
    renderList();
    queryInput.focus();
  }
  clearBtn.addEventListener('click', clearSearch, { signal });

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
  queryInput.addEventListener('input', () => {
    clearBtn.hidden = !queryInput.value;
    clearTimeout(debounce);
    const v = queryInput.value.trim();
    if (!v) {
      if (state.searchResults || state.searchError) { clearSearchState(); renderList(); }
      return;
    }
    debounce = setTimeout(() => runSearch(v), 350);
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
      if (!item) throw new Error(memory.writePaused || memory.stats?.().write_paused
        ? '私密模式开着，记忆写入已暂停；关掉私密模式再记'
        : '没记上（可能与已忘掉的内容相同），再试一次');
      addInput.value = '';
      clearSearchState();
      state.tab = 'active';
      state.source = 'personal';
      refresh();
      showToast(existed ? '这条已经记着了，已帮你置顶' : '记住了，就存在这台手机里');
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
    if (typeof props.toast === 'function') {
      props.toast(msg, { actionLabel, onAction, timeout: 6000 });
      return;
    }
    clearTimeout(toastTimer);
    toastEl.replaceChildren();
    toastEl.append(el('span', 'mem-panel__toast-text', msg));
    if (actionLabel && onAction) {
      const b = el('button', 'mem-panel__toast-action', actionLabel);
      b.type = 'button';
      b.addEventListener('click', async () => { hideToast(); await onAction(); }, { signal });
      toastEl.append(b);
    }
    const close = el('button', 'mem-panel__toast-close');
    close.type = 'button';
    close.setAttribute('aria-label', '关闭提示');
    close.append(icon('x'));
    close.addEventListener('click', hideToast, { signal });
    toastEl.append(close);
    toastEl.hidden = false;
    requestAnimationFrame(() => toastEl.classList.add('mem-panel__toast--in'));
    const arm = () => { toastTimer = setTimeout(hideToast, 6000); };
    arm();
    toastEl.onmouseenter = () => clearTimeout(toastTimer);
    toastEl.onmouseleave = arm;
    toastEl.onfocusin = () => clearTimeout(toastTimer);
    toastEl.onfocusout = arm;
  }
  function hideToast() {
    clearTimeout(toastTimer);
    toastEl.classList.remove('mem-panel__toast--in');
    toastEl.hidden = true;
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
      clearTimeout(toastTimer);
      clearTimeout(debounce);
      destroyItems();
      health.destroy();
      root.replaceChildren();
      root.classList.remove('mem-panel');
    },
  };
}
