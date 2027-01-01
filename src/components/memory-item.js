// C08 记忆条目：单条展示 / 候选审批 / 内联纠正 / 忘掉（内联确认，撤销 toast 由 C07 负责）
// props: { item, mode:'active'|'candidate', highlight?, rivals?,
//          onApprove(id), onReject(id), onCorrect(id,text), onForget(id) }
// rivals = 与本候选太像/冲突的已有条目（C07 按 conflict_with 解析传入），
// 待确认卡展示对照与确认后果（R7 fe P2-2：不说成因用户不敢确认）。
// 回调可返回 Promise；抛错或返回 false 时条目内显式报错。
// item 字段以 memory.js 现结构为准：{id,text,kind,source,status,created,updated,hits,score?}
// 用户文本一律 textContent / 文本节点渲染，禁止拼 innerHTML（契约 §2.3）。
import { el, UNDO_WINDOW_MS, markDotsHintSeen } from './primitives.js';
import { mountInlineConfirm } from './states.js';

const SOURCE_LABEL = {
  '手动': '你记的',
  manual: '你记的',
  '聊天': '聊天里记的',
  chat: '聊天里记的',
  'chat-rule': '聊天里记的',
  '自动抽取': '聊天里学到的',
  '模型抽取': '聊天里学到的',
  'llm-extract': '聊天里学到的',
  dream: '自动整理的',
  doc: '文档里的',
  '文档': '文档里的',
  import: '导入的',
  sync: '同步来的',
  '撤销恢复': '撤销恢复的',
  'undo-restore': '撤销恢复的',
};

// 祈使前缀剥离(R1 P1): 「记住我喜欢喝冰美式」进记忆本体的是「我喜欢喝冰美式」。
// 落盘入口(聊天规则/候选/手动添加)与旧条目展示共用同一口径, 只剥明确祈使头,
// 剥完为空则保留原文, 不改事实内容。
const MEMORY_PREFIX_RE = /^(?:请|麻烦你?|帮我|我想让你|你要|你)?\s*(?:记住|记一下|记下来|别忘了|不要忘了|提醒我)\s*[：:，,、]?\s*/;
export function stripMemoryPrefix(text) {
  const t = String(text ?? '').trim();
  const stripped = t.replace(MEMORY_PREFIX_RE, '').trim();
  return stripped || t;
}
/** 文档分类唯一口径（kind=doc 或 source 带 doc/文档/导入），panel 共用不私造。 */
export function isDocItem(item) {
  return item.kind === 'doc' || /doc|文档|导入/.test(String(item.source || ''));
}
const isDoc = isDocItem;

// 相对+绝对时间对 {rel,abs}（rel 上屏、abs 进 title）：与 primitives.fmtTime
// （单字符串气泡时间）语义不同，不强行合并，改名明说（R3 收口）。
function fmtRelAbsTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const diff = Date.now() - ts;
  const abs = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  let rel;
  if (diff < 60_000) rel = '刚刚';
  else if (diff < 3_600_000) rel = `${Math.floor(diff / 60_000)} 分钟前`;
  else if (diff < 86_400_000) rel = `${Math.floor(diff / 3_600_000)} 小时前`;
  else if (diff < 172_800_000) rel = '昨天';
  else if (diff < 30 * 86_400_000) rel = `${Math.floor(diff / 86_400_000)} 天前`;
  else rel = abs.slice(0, 10);
  return { rel, abs };
}

// 高亮：先整串子串匹配；整串无命中时退到二元组（语义召回命中但字面不完全一致时仍有提示）
function appendHighlighted(parent, text, query) {
  const q = String(query || '').trim();
  if (!q) { parent.textContent = text; return; }
  const lower = text.toLowerCase();
  const terms = [];
  if (lower.includes(q.toLowerCase())) terms.push(q);
  else {
    const s = q.replace(/\s+/g, '');
    for (let i = 0; i + 1 < s.length; i++) {
      const g = s.slice(i, i + 2);
      if (lower.includes(g.toLowerCase()) && !terms.includes(g)) terms.push(g);
    }
  }
  if (!terms.length) { parent.textContent = text; return; }
  terms.sort((a, b) => b.length - a.length);
  let i = 0;
  while (i < text.length) {
    let hit = null;
    for (const t of terms) {
      if (lower.startsWith(t.toLowerCase(), i)) { hit = t; break; }
    }
    if (hit) {
      const mark = document.createElement('mark');
      mark.className = 'mem-item__mark';
      mark.textContent = text.slice(i, i + hit.length);
      parent.append(mark);
      i += hit.length;
    } else {
      // 累积普通文本到下一个命中点，减少节点数
      let j = i + 1;
      while (j < text.length && !terms.some(t => lower.startsWith(t.toLowerCase(), j))) j++;
      parent.append(document.createTextNode(text.slice(i, j)));
      i = j;
    }
  }
}

let itemSeq = 0;
export function mountMemoryItem(root, props) {
  const uid = `mem-item-${++itemSeq}`;
  let { item, mode = 'active', highlight = '' } = props;
  const cb = props;
  const ac = new AbortController();
  const { signal } = ac;
  let busy = false;
  let editing = false;
  let confirming = null; // 'forget' | 'reject' | null
  let menuOpen = false; // 「··」菜单（波4：纠正/忘掉不常驻外露）
  let expanded = false;
  let errorMsg = '';

  root.classList.add('mem-item');
  root.dataset.id = item.id;

  function excerpt() {
    const t = stripMemoryPrefix(item.text || '');
    return t.length > 18 ? t.slice(0, 18) + '…' : t;
  }

  async function run(fn, failText) {
    if (busy) return;
    busy = true; errorMsg = ''; render();
    try {
      const r = await fn();
      if (r === false) throw new Error(failText);
    } catch (e) {
      errorMsg = e && e.message ? e.message : failText;
      busy = false; confirming = null; render();
      return;
    }
    // 成功后通常由 C07 刷新列表并销毁/更新本条目；若仍挂载，恢复可用态
    busy = false; editing = false; confirming = null;
    if (root.isConnected) render();
  }

  function render() {
    root.replaceChildren();
    root.classList.toggle('mem-item--candidate', mode === 'candidate');
    root.classList.toggle('mem-item--busy', busy);
    root.setAttribute('aria-busy', busy ? 'true' : 'false');

    // ---- 波5 紧凑行：正文一行区 + 小字一行（来源·时间），行高收敛 64-72；
    // 「··」与正文同行右置，相关度/类型标签不上表面 ----
    const doc = isDoc(item);
    const mkBtn = (key, label, cls, aria, fn) => {
      const b = el('button', cls, label);
      b.type = 'button';
      b.dataset.op = key;
      b.disabled = busy;
      b.setAttribute('aria-label', aria);
      b.addEventListener('click', fn, { signal });
      return b;
    };
    // 待确认（波5二轮）：「确认记住」小钮与正文同行右置，纠正/拒绝
    // 收进「··」，行高 108 收敛到 ≤84；热区小钮/·· 均 44。
    const menuBtn = (!editing && !confirming)
      ? el('button', 'mem-item__menu-btn', '··') : null;
    if (menuBtn) {
      menuBtn.type = 'button';
      menuBtn.dataset.op = 'menu';
      menuBtn.disabled = busy;
      menuBtn.setAttribute('aria-label', `更多操作：${excerpt()}`);
      menuBtn.setAttribute('aria-haspopup', 'menu');
      menuBtn.setAttribute('aria-expanded', String(menuOpen));
      menuBtn.addEventListener('click', () => {
        menuOpen = !menuOpen;
        if (menuOpen) markDotsHintSeen();
        render();
      }, { signal });
    }

    // ---- 正文 / 内联编辑 ----
    if (editing) {
      const wrap = el('div', 'mem-item__edit');
      const label = el('label', 'mem-item__sr', '纠正这条记忆');
      const ta = document.createElement('textarea');
      ta.className = 'mem-item__textarea';
      ta.value = stripMemoryPrefix(item.text);
      ta.maxLength = 300;
      ta.rows = Math.min(5, Math.max(2, Math.ceil(ta.value.length / 24)));
      ta.id = `${uid}-edit`;
      label.htmlFor = ta.id;
      const foot = el('div', 'mem-item__edit-foot');
      const count = el('span', 'mem-item__count', `${ta.value.trim().length} / 300`);
      const cancel = el('button', 'mem-item__btn mem-item__btn--ghost', '取消');
      cancel.type = 'button';
      const save = el('button', 'mem-item__btn mem-item__btn--primary', busy ? '保存中…' : '保存纠正');
      save.type = 'button';
      const syncSave = () => {
        const v = ta.value.trim();
        count.textContent = `${v.length} / 300`;
        save.disabled = busy || !v || v === stripMemoryPrefix(item.text);
      };
      ta.addEventListener('input', syncSave, { signal });
      ta.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.preventDefault(); editing = false; render(); focusBtn('correct'); }
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); save.click(); }
      }, { signal });
      cancel.addEventListener('click', () => { editing = false; render(); focusBtn('correct'); }, { signal });
      save.addEventListener('click', () => {
        const v = ta.value.trim();
        if (!v || v === stripMemoryPrefix(item.text)) return;
        run(() => cb.onCorrect && cb.onCorrect(item.id, v), '纠正没保存上，再试一次');
      }, { signal });
      syncSave();
      foot.append(count, cancel, save);
      wrap.append(label, ta, foot);
      root.append(wrap);
      requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); });
    } else {
      const p = el('p', 'mem-item__text' + (expanded ? ' mem-item__text--open' : ''));
      appendHighlighted(p, stripMemoryPrefix(item.text || ''), highlight);
      const row = el('div', 'mem-item__line');
      row.append(p);
      if (mode === 'candidate' && !confirming) {
        const rivals = Array.isArray(cb.rivals) ? cb.rivals : [];
        row.append(mkBtn('approve', busy ? '处理中…' : '确认记住',
          'mem-item__btn mem-item__btn--primary mem-item__approve',
          rivals.length
            ? `确认记住这条，取代已记住的「${stripMemoryPrefix(rivals[0].text || '')}」`
            : `确认记住：${excerpt()}`,
          () => run(() => cb.onApprove && cb.onApprove(item.id), '确认失败，再试一次')));
      }
      if (menuBtn) row.append(menuBtn);
      root.append(row);
      // 长文展开：渲染后量测是否被截断
      requestAnimationFrame(() => {
        if (!root.isConnected || editing) return;
        if (!expanded && p.scrollHeight > p.clientHeight + 2 && !root.querySelector('.mem-item__expand')) {
          const btn = el('button', 'mem-item__expand', '查看全文');
          btn.type = 'button';
          btn.setAttribute('aria-expanded', 'false');
          btn.addEventListener('click', () => { expanded = true; render(); }, { signal });
          row.after(btn);
        } else if (expanded && !root.querySelector('.mem-item__expand')) {
          const btn = el('button', 'mem-item__expand', '收起');
          btn.type = 'button';
          btn.setAttribute('aria-expanded', 'true');
          btn.addEventListener('click', () => { expanded = false; render(); }, { signal });
          row.after(btn);
        }
      });
    }

    // ---- 待确认成因与后果（R7）：对照已有条目 + 确认/拒绝语义 ----
    if (mode === 'candidate' && !editing) {
      const rivals = Array.isArray(cb.rivals) ? cb.rivals : [];
      // 成因人话一句、冲突对象全文不截断（波5二轮）：确认后果进
      // 主钮 aria 与 ·· 菜单项，不再单独占一行说明。
      if (rivals.length) {
        for (const rival of rivals) {
          const rivalText = stripMemoryPrefix(rival.text || '');
          root.append(el('p', 'mem-item__meta',
            rival.status === 'candidate'
              ? `和另一条待确认的「${rivalText}」不一样`
              // 取代后果可见小字（波5三轮）：不只藏 aria，点确认前
              // 明眼就看得到旧的会被取代；一句说清不折两行撑高行。
              : `确认后取代已记住的「${rivalText}」`));
        }
        // trusted 来源被降待裁决不吃 45d 自动过期（R8）：明说不会
        // 静默消失，用户不裁决就一直挂待确认，不制造过期焦虑。
        if (item.source === 'manual' || item.source === 'chat-rule'
          || item.source === '手动' || item.source === '聊天') {
          root.append(el('p', 'mem-item__meta',
            '不裁决也不会过期，一直等你决定'));
        }
      } else if (item.source === 'import') {
        root.append(el('p', 'mem-item__meta',
          '转发来的内容，还没当你的话记住'));
      } else if (item.source === 'llm-extract' || item.source === 'dream'
        || item.source === '自动抽取' || item.source === '模型抽取') {
        root.append(el('p', 'mem-item__meta',
          '聊天里学到的，还没确认'));
      } else {
        root.append(el('p', 'mem-item__meta',
          '还没经你确认'));
      }
    }

    // ---- 小字行：来源 · 时间 · 被想起次数（待确认带状态字）----
    if (!editing) {
      // 来源小字不逐行复读（波5修复后半）：你记的/聊天里记的等常规
      // 来源不上屏，只在文档/导入/同步/自动整理等非常规来源时显示。
      const ROUTINE = new Set(['手动', 'manual', '聊天', 'chat', 'chat-rule',
        '自动抽取', '模型抽取', 'llm-extract']);
      const meta = el('p', 'mem-item__meta mem-item__meta--sub');
      const showSource = !ROUTINE.has(String(item.source || ''));
      const bits = showSource
        ? [SOURCE_LABEL[item.source] || String(item.source || '记忆')] : [];
      const t = fmtRelAbsTime(item.updated || item.created);
      if (bits.length) {
        meta.append(el('span', 'mem-item__badge' + (doc ? ' mem-item__badge--doc' : ''), bits.join(' · ')));
      }
      if (t) {
        const time = el('time', '', `${bits.length ? ' · ' : ''}${t.rel}`);
        time.dateTime = new Date(item.updated || item.created).toISOString();
        time.title = t.abs;
        meta.append(time);
      }
      if (item.hits > 0) meta.append(el('span', '', ` · 被想起 ${item.hits} 次`));
      root.append(meta);
    }

    if (errorMsg) {
      const err = el('p', 'mem-item__error', errorMsg);
      err.setAttribute('role', 'alert');
      root.append(err);
    }

    // ---- 操作区 / 内联确认 ----
    if (editing) return;
    if (confirming) {
      const strip = el('div');
      const backOp = confirming;
      const handle = mountInlineConfirm(strip, {
        className: 'mem-item__confirm',
        groupLabel: confirming === 'forget' ? '确认忘掉' : '确认拒绝',
        okLabel: busy ? '处理中…' : (confirming === 'forget' ? '确认忘掉' : '确认拒绝'),
        cancelLabel: '先不',
        danger: true,
        onCancel: () => { confirming = null; render(); focusBtn(backOp); },
        onOk: () => {
          if (confirming === 'forget') run(() => cb.onForget && cb.onForget(item.id), '忘掉失败，再试一次');
          else run(() => cb.onReject && cb.onReject(item.id), '拒绝失败，再试一次');
        },
      });
      handle.okBtn.disabled = busy;
      handle.cancelBtn.disabled = busy;
      handle.okBtn.classList.add('mem-item__btn', 'mem-item__btn--danger');
      handle.cancelBtn.classList.add('mem-item__btn', 'mem-item__btn--ghost');
      root.append(strip);
      handle.show(confirming === 'forget'
        ? `忘掉后她就不会再想起这条了；点完 ${UNDO_WINDOW_MS / 1000} 秒内可撤销。`
        : `拒绝后这条就丢弃了，不会再拿来问你；点完 ${UNDO_WINDOW_MS / 1000} 秒内可撤销。`);
      return;
    }

    if (mode === 'candidate' && menuOpen) {
      const menu = el('div', 'mem-item__menu');
      menu.setAttribute('role', 'menu');
      const rivals = Array.isArray(cb.rivals) ? cb.rivals : [];
      menu.append(mkBtn('correct', '先纠正', 'mem-item__menu-item',
        `纠正这条：${excerpt()}`, () => { menuOpen = false; editing = true; render(); }));
      menu.append(mkBtn('reject', rivals.length ? '拒绝，保留旧的' : '拒绝',
        'mem-item__menu-item mem-item__menu-item--danger',
        `拒绝这条：${excerpt()}`, () => { menuOpen = false; confirming = 'reject'; render(); }));
      root.append(menu);
    } else if (mode !== 'candidate' && menuOpen) {
      const menu = el('div', 'mem-item__menu');
      menu.setAttribute('role', 'menu');
      menu.append(mkBtn('correct', '纠正', 'mem-item__menu-item',
        `纠正：${excerpt()}`, () => { menuOpen = false; editing = true; render(); }));
      menu.append(mkBtn('forget', '忘掉', 'mem-item__menu-item mem-item__menu-item--danger',
        `忘掉：${excerpt()}`, () => { menuOpen = false; confirming = 'forget'; render(); }));
      root.append(menu);
    }
  }

  function focusBtn(op) {
    requestAnimationFrame(() => {
      const b = root.querySelector(`[data-op="${op}"]`)
        || root.querySelector('[data-op="menu"]');
      if (b) b.focus();
    });
  }

  render();

  return {
    update(next) {
      const prevItem = item; const prevMode = mode; const prevHl = highlight;
      if (next.item) item = next.item;
      if (next.mode) mode = next.mode;
      if (next.highlight != null) highlight = next.highlight;
      Object.assign(cb, next);
      // 浅比较早退：条目关键字段/mode/highlight 全等不重渲染
      const sameItem = prevItem === item || (prevItem && item
        && prevItem.id === item.id && prevItem.text === item.text
        && prevItem.kind === item.kind && prevItem.source === item.source
        && prevItem.status === item.status && prevItem.updated === item.updated
        && prevItem.hits === item.hits && prevItem.score === item.score
        && JSON.stringify(prevItem.conflict_with || []) === JSON.stringify(item.conflict_with || []));
      if (sameItem && prevMode === mode && prevHl === highlight) return;
      if (!editing) render();
    },
    destroy() {
      ac.abort();
      root.replaceChildren();
      root.classList.remove('mem-item', 'mem-item--candidate', 'mem-item--busy');
    },
  };
}
