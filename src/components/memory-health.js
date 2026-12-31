// C09 记忆健康度：真数据卡（契约 §3 C09）
// props: { stats, embed, lastUpdated?, docCount?, onGotoCandidates?, writePause? }
//   writePause = llm.memoryWritePauseInfo() {paused,kind,reason,recovery}（R3 P1）
//   stats = memory.stats() -> {active, candidate, tombstones, bytes}
//   embed = embedState {ready, error}（memory.js 再导出）
// 红线：不编造健康分/百分比；无数据的指标不显示；语义未就绪明说关键词兜底，不假装。

import { el, fmtTime } from './primitives.js';

// 更新时间走 primitives fmtTime 单份（今天 HH:MM / M月D日 HH:MM，R3 收口；
// 原本地 fmtWhen 与之同义异名，已删）。

export function mountMemoryHealth(root, props) {
  let current = props;
  const ac = new AbortController();
  const { signal } = ac;
  root.classList.add('mem-health');
  root.setAttribute('aria-label', '记忆计数');

  function render() {
    const { stats, embed, lastUpdated, docCount, writePause } = current;
    root.replaceChildren();
    if (!stats) return;
    // 波3：砍健康度仪表盘+说明墙，顶部只留计数小字一行；
    // 只有真异常（只读/写入暂停/搜索降级）才多一行小字明说。
    const bits = [`已记住 ${stats.active ?? 0} 条`];
    if (stats.candidate > 0) bits.push(`待确认 ${stats.candidate} 条`);
    if (docCount > 0) bits.push(`文档 ${docCount} 条`);
    const when = fmtTime(lastUpdated) || null;
    if (when) bits.push(`最近更新 ${when}`);
    if (!(embed && embed.ready)) bits.push('搜索先按关键词找');
    root.append(el('p', 'mem-health__line', bits.join(' · ')));

    if (stats.load_error || stats.write_blocked) {
      const warn = el('p', 'mem-health__note mem-health__note--warn');
      warn.setAttribute('role', 'alert');
      warn.textContent = stats.load_error
        ? '记忆暂时只读，先不写入新记忆；原有记忆可能还在，没有被删。重启 App 再试。'
        : `记忆暂时只读：${stats.write_blocked}`;
      root.append(warn);
    }
    const pause = writePause?.paused ? writePause
      : stats.write_paused ? { paused: true, kind: 'unknown', reason: null, recovery: null } : null;
    if (pause) {
      const warn = el('p', 'mem-health__note mem-health__note--warn mem-health__note--paused');
      warn.setAttribute('role', 'alert');
      const reason = pause.reason
        ? String(pause.reason).replace(/[，；]记忆写入已暂停$/, '') : '';
      warn.textContent = reason
        ? `记忆写入已暂停：${reason}。${pause.recovery || ''}。已有记忆照常可查，没有丢。`
        : '记忆写入已暂停，新的记不进去；已有记忆照常可查。去「我的」检查一下。';
      root.append(warn);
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
