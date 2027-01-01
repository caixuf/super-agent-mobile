// C09 记忆健康度：真数据卡（契约 §3 C09）
// props: { stats, embed, lastUpdated?, docCount?, onGotoCandidates?, writePause? }
//   writePause = llm.memoryWritePauseInfo() {paused,kind,reason,recovery}（R3 P1）
//   stats = memory.stats() -> {active, candidate, tombstones, bytes}
//   embed = embedState {ready, error}（memory.js 再导出）
// 红线：不编造健康分/百分比；无数据的指标不显示；搜索降级是内部状态，不上屏甩给用户（波5修复后半）。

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
    // 计数只留这一处（波5）；待确认数在入口行上，不重复报
    const bits = [`已记住 ${stats.active ?? 0} 条`];
    if (docCount > 0) bits.push(`文档 ${docCount} 条`);
    const when = fmtTime(lastUpdated) || null;
    if (when) bits.push(`最近更新 ${when}`);
    root.append(el('p', 'mem-health__line', bits.join(' · ')));

    // 顶部提示一行灰字人话（波5二轮）：后台成因（配置未读完/状态
    // 未确证）不上屏，只说结果与出路；真私密与未确证仍分开说，
    // 不把未确证误报成私密（R3 P1 口径不变）。
    if (stats.load_error || stats.write_blocked) {
      const warn = el('p', 'mem-health__note mem-health__note--warn');
      warn.setAttribute('role', 'alert');
      warn.textContent = '先不记新的，已记住的照常看；重启 App 再试';
      root.append(warn);
    }
    const pause = writePause?.paused ? writePause
      : stats.write_paused ? { paused: true, kind: 'unknown', reason: null, recovery: null } : null;
    if (pause) {
      // 可点感（波5三轮）：整行按钮+chevron，真跳处理页（私密→
      // 数据与私密，未确证→模型 API）；无跳转句柄时退回纯提示，
      // 不做点了没反应的假按钮。
      const onFix = current.onFixPause;
      const text = pause.kind === 'private'
        ? '私密模式开着，先不记新的；已记住的照常看'
        : '先不记新的；去「我的 → 模型 API」保存一下';
      if (typeof onFix === 'function') {
        const warn = el('button', 'mem-health__note mem-health__note--warn mem-health__note--paused mem-health__note--action');
        warn.type = 'button';
        warn.setAttribute('aria-label',
          pause.kind === 'private' ? `${text}，点按去数据与私密` : `${text}，点按去模型 API 保存`);
        warn.append(el('span', 'mem-health__note-tx', text),
          el('span', 'mem-health__note-chev', '›'));
        warn.addEventListener('click',
          () => onFix(pause.kind === 'private' ? 'privacy' : 'model'), { signal });
        root.append(warn);
      } else {
        const warn = el('p', 'mem-health__note mem-health__note--warn mem-health__note--paused');
        warn.setAttribute('role', 'alert');
        warn.textContent = text;
        root.append(warn);
      }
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
        && a.onFixPause === b.onFixPause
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
