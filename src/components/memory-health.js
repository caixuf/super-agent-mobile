// C09 记忆健康度：真数据卡（契约 §3 C09）
// props: { stats, embed, lastUpdated?, docCount?, onGotoCandidates?, writePause? }
//   writePause = llm.memoryWritePauseInfo() {paused,kind,reason,recovery}（R3 P1）
//   stats = memory.stats() -> {active, candidate, tombstones, bytes}
//   embed = embedState {ready, error}（memory.js 再导出）
// 红线：不编造健康分/百分比；无数据的指标不显示；语义未就绪明说关键词兜底，不假装。

import { el, fmtBytes, fmtTime } from './primitives.js';

// 更新时间走 primitives fmtTime 单份（今天 HH:MM / M月D日 HH:MM，R3 收口；
// 原本地 fmtWhen 与之同义异名，已删）。

export function mountMemoryHealth(root, props) {
  let current = props;
  const ac = new AbortController();
  const { signal } = ac;
  root.classList.add('mem-health');
  root.setAttribute('aria-label', '记忆健康度');

  function render() {
    const { stats, embed, lastUpdated, docCount, onGotoCandidates, writePause } = current;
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

    // 记忆库只读/写被拦必须用户可见（R2 门面 stats.load_error/write_blocked）：
    // 原文可能还在、禁止写覆盖，明说原因与下一步，不静默假装能记。
    if (stats.load_error || stats.write_blocked) {
      const warn = el('p', 'mem-health__note mem-health__note--warn');
      warn.setAttribute('role', 'alert');
      warn.textContent = stats.load_error
        ? '记忆库暂时只读：上次没能读出原有记忆，为防覆盖原文，先不写入新记忆。请重启 App 重试；原有记忆可能还在，没有被删。'
        : `记忆库暂时只读，写入被拦：${stats.write_blocked}`;
      root.append(warn);
    }

    // 写入暂停常驻明说（R3 P1）：原因+恢复路径，区分真私密/状态未确证；
    // 已有记忆照常可查，别让用户以为记忆丢了。writePause 缺省时退到
    // stats.write_paused 布尔——但布尔分不清真因，只说暂停不编原因。
    const pause = writePause?.paused ? writePause
      : stats.write_paused ? { paused: true, kind: 'unknown', reason: null, recovery: null } : null;
    if (pause) {
      const warn = el('p', 'mem-health__note mem-health__note--warn mem-health__note--paused');
      warn.setAttribute('role', 'alert');
      // reason 可能自带尾巴「，记忆写入已暂停」（llm 原文）：剥掉再加
      // 前缀，与 modeBar 同口径，不出现同义重复（R5 恢复横幅时一并修）。
      const reason = pause.reason
        ? String(pause.reason).replace(/[，；]记忆写入已暂停$/, '') : '';
      warn.textContent = reason
        ? `记忆写入已暂停：${reason}。${pause.recovery || ''}。已有记忆照常可查，没有丢。`
        : '记忆写入已暂停，新的记不进去；已有记忆照常可查。去「我的 → 数据与私密 / 模型 API」检查私密模式与模型配置。';
      root.append(warn);
    }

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
    const bytes = stats.bytes > 0 ? fmtBytes(stats.bytes) : null;
    if (bytes) grid.append(metric('本地占用', bytes));
    root.append(grid);

    // 文档占比：真实推导（docCount 由 C07 按 kind/source 分类计数），默认不混排的依据摆明
    const foot = [];
    if (docCount > 0 && stats.active > 0) {
      foot.push(`其中文档参考 ${docCount} 条（占已记住 ${Math.round(docCount / stats.active * 100)}%），默认不和个人事实混排。`);
    }
    const when = fmtTime(lastUpdated) || null;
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
    update(next) {
      const merged = { ...current, ...next };
      // 浅比较早退：stats 关键字段/embed 状态/计数全等不重渲染
      const a = current; const b = merged;
      const same = a.docCount === b.docCount && a.lastUpdated === b.lastUpdated
        && a.onGotoCandidates === b.onGotoCandidates
        && !!a.writePause?.paused === !!b.writePause?.paused
        && (a.writePause?.kind || null) === (b.writePause?.kind || null)
        && (a.writePause?.reason || null) === (b.writePause?.reason || null)
        && (a.writePause?.recovery || null) === (b.writePause?.recovery || null)
        && (a.stats === b.stats || (a.stats && b.stats
          && a.stats.active === b.stats.active && a.stats.candidate === b.stats.candidate
          && a.stats.tombstones === b.stats.tombstones && a.stats.bytes === b.stats.bytes
          && !!a.stats.write_paused === !!b.stats.write_paused
          && (a.stats.load_error || null) === (b.stats.load_error || null)
          && (a.stats.write_blocked || null) === (b.stats.write_blocked || null)))
        && (a.embed === b.embed || (!!a.embed?.ready === !!b.embed?.ready
          && String(a.embed?.error || '') === String(b.embed?.error || '')));
      current = merged;
      if (!same) render();
    },
    destroy() {
      ac.abort();
      root.replaceChildren();
      root.classList.remove('mem-health');
    },
  };
}
