// C09 记忆健康度：真数据卡（契约 §3 C09）
// props: { stats, embed, lastUpdated?, docCount?, onGotoCandidates? }
//   stats = memory.stats() -> {active, candidate, tombstones, bytes}
//   embed = embedState {ready, error}（memory.js 再导出）
// 红线：不编造健康分/百分比；无数据的指标不显示；语义未就绪明说关键词兜底，不假装。

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function fmtBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function fmtWhen(ts) {
  if (!ts) return null;
  const d = new Date(ts);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return sameDay ? `今天 ${hm}` : `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

export function mountMemoryHealth(root, props) {
  let current = props;
  const ac = new AbortController();
  const { signal } = ac;
  root.classList.add('mem-health');
  root.setAttribute('aria-label', '记忆健康度');

  function render() {
    const { stats, embed, lastUpdated, docCount, onGotoCandidates } = current;
    root.replaceChildren();
    if (!stats) return;

    const head = el('div', 'mem-health__head');
    head.append(el('h3', 'mem-health__title', '记忆健康度'));
    const ready = !!(embed && embed.ready);
    const err = embed && embed.error ? String(embed.error) : '';
    const status = el('span',
      'mem-health__status' + (ready ? ' mem-health__status--ok' : ' mem-health__status--warn'),
      ready ? '本地语义模型就绪' : '先按关键词找');
    head.append(status);
    root.append(head);

    // 引擎状态说明：就绪 / 加载失败 / 未就绪，三态都明说，不假装语义
    const note = el('p', 'mem-health__note');
    if (ready) {
      note.textContent = '本地语义模型在手机上理解意思相近的说法，记忆库不出手机，飞行模式照常查。';
    } else if (err) {
      note.textContent = '本地语义模型没加载上，搜索先按关键词找，不假装能懂意思相近的说法。';
      note.title = err; // 原始错误留 title 供排查，不糊用户一脸 URL
    } else {
      note.textContent = '本地语义模型还没就绪，搜索先按关键词找；就绪后自动升级，不用你操作。';
    }
    root.append(note);

    const grid = el('div', 'mem-health__grid');
    const metric = (label, value, sub) => {
      const cell = el('div', 'mem-health__metric');
      cell.append(el('b', 'mem-health__value', value));
      cell.append(el('span', 'mem-health__label', label));
      if (sub) cell.append(el('small', 'mem-health__sub', sub));
      return cell;
    };
    grid.append(metric('已记住', String(stats.active ?? 0)));
    grid.append(metric('待确认', String(stats.candidate ?? 0),
      stats.candidate > 0 ? '还没生效' : null));
    grid.append(metric('已忘掉记录', String(stats.tombstones ?? 0),
      stats.tombstones > 0 ? '不会被带回来' : null));
    const bytes = fmtBytes(stats.bytes);
    if (bytes) grid.append(metric('本地占用', bytes));
    root.append(grid);

    // 文档占比：真实推导（docCount 由 C07 按 kind/source 分类计数），默认不混排的依据摆明
    const foot = [];
    if (docCount > 0 && stats.active > 0) {
      foot.push(`其中文档参考 ${docCount} 条（占已记住 ${Math.round(docCount / stats.active * 100)}%），默认不和个人事实混排。`);
    }
    const when = fmtWhen(lastUpdated);
    if (when) foot.push(`最近更新 ${when}。`);
    if (foot.length) root.append(el('p', 'mem-health__foot', foot.join('')));

    if (stats.candidate > 0 && typeof onGotoCandidates === 'function') {
      const btn = el('button', 'mem-health__cta', `去确认 ${stats.candidate} 条候选记忆`);
      btn.type = 'button';
      btn.addEventListener('click', () => onGotoCandidates(), { signal });
      root.append(btn);
    }
  }

  render();
  return {
    update(next) { current = { ...current, ...next }; render(); },
    destroy() {
      ac.abort();
      root.replaceChildren();
      root.classList.remove('mem-health');
    },
  };
}
