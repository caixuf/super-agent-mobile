// 设置页「本地模型」二级页区（local-llm）：双档下载/暂停/删除、
// 离线兜底开关、存储占用。状态机与桥契约在 modules/local-llm.js，
// 本文件只渲染+转发，不自创状态。
// 语义定版（2026-12-23 合入集成线）：大模型永远优先，本地小模型
// 只离线兜底——开关开 = 兜底已开启，不是「只走本地」。
// 诚实口径：无原生桥（网页版）明说只能在 App 里下载使用并列双档
// 目录，不放假下载钮；小模型能力边界（短回复、只记得最近几轮、
// 发热耗电）写在明面上；下载中勿杀 App 明说（后台下载存活未做，
// 靠断点续传兜底）。桥晚注入时 refresh() 重查并重建，不永久停在
// 「网页版不可用」。
import { el } from './primitives.js';
import {
  LOCAL_MODELS, formatBytes, readLocalLlmPref, writeLocalLlmPref,
} from '../modules/local-llm.js';

const STATE_TEXT = {
  missing: '还没下载',
  downloading: '下载中',
  paused: '已暂停，可接着下',
  verifying: '校验中',
  ready: '已下载',
  failed: '没下完，可重试',
};

function networkType() {
  try {
    const c = navigator.connection;
    if (c?.type === 'cellular') return 'cellular';
    if (c?.type === 'wifi') return 'wifi';
  } catch { /* 读不到按 unknown，不猜 */ }
  return 'unknown';
}

export function mountLocalLlmSection({ localLlm, confirmDlg, toast } = {}) {
  const section = el('section', 'settings__local-llm');
  let inner = null; // {paint, destroy, hasBridge}

  function build() {
    inner?.destroy();
    section.replaceChildren();
    // 设计稿 v2 屏9：顶部状态卡 + 说明收底部小字
    const statusCard = el('div', 'settings__status-card');
    statusCard.append(el('b', null, '离线兜底'),
      el('small', null, '断网时可用本地小模型兜底，聊天内容不出手机'));
    const hint = el('p', 'settings__hint',
      '大模型优先，平时永远先走你的云端大模型，本地只作离线兜底，不抢主聊：回复短、只记得最近几轮、'
      + '生成时手机会发热耗电。模型不占安装包，下载后可随时删除。');
    section.append(statusCard);

    // 每次 build 现读 getter：桥晚注入后 refresh 重建能拿到真桥。
    const manager = localLlm?.manager || null;
    const bridge = localLlm?.bridge || null;
    if (!manager || !bridge) {
      for (const model of LOCAL_MODELS) {
        const row = el('div', 'settings__local-llm-row');
        const tx = el('div', 'settings__local-llm-tx');
        tx.append(
          el('b', null,
            `${model.tierLabel} · ${model.label} · ${formatBytes(model.approxBytes)}`),
          el('small', null, model.note),
          el('small', 'settings__local-llm-state', '在安卓 App 里下载'));
        row.append(tx);
        section.append(row);
      }
      section.append(el('p', 'settings__hint',
        '本地模型只能在安卓 App 里下载和使用（网页版跑不了端侧模型），现在先用云端模型聊天吧。'), hint);
      inner = { paint() {}, destroy() {}, hasBridge: false };
      return;
    }

    const statusLine = el('p', 'settings__hint');
    statusLine.setAttribute('role', 'status');
    const rows = new Map();
    const say = (text) => { statusLine.textContent = text; };

    async function doDownload(model) {
      try {
        const r = await manager.download(model.id, { networkType: networkType() });
        if (r && r.ok === false && r.reason === 'metered') {
          const ok = confirmDlg
            ? await confirmDlg({
              title: '用移动网络下载？', body: r.message,
              okLabel: '用流量下载', cancelLabel: '连 Wi-Fi 再下',
            })
            : false;
          if (!ok) { say('好，连上 Wi-Fi 再下，不偷偷烧流量。'); return; }
          await manager.download(model.id,
            { networkType: 'cellular', allowMetered: true });
        }
        say(`「${model.label}」下载好了，点「开启离线兜底」，断网时它就顶上。`);
      } catch (e) {
        if (e?.code === 'local-llm/aborted') say(e.message);
        else say(e?.message || '没下载完，已下载的部分保留着，连上网后重新下载会接着传。');
      }
      paint();
    }

    for (const model of LOCAL_MODELS) {
      const row = el('div', 'settings__local-llm-row');
      const tx = el('div', 'settings__local-llm-tx');
      const title = el('b', null,
        `${model.tierLabel} · ${model.label} · ${formatBytes(model.approxBytes)}`);
      const sub = el('small', null, model.note);
      const state = el('small', 'settings__local-llm-state');
      state.setAttribute('role', 'status');
      const bar = el('div', 'settings__local-llm-bar');
      const fill = el('i');
      bar.append(fill);
      bar.hidden = true;
      tx.append(title, sub, state, bar);

      const btns = el('div', 'settings__local-llm-btns');
      const mainBtn = el('button', 'settings__btn settings__btn--primary');
      mainBtn.type = 'button';
      const delBtn = el('button', 'settings__btn settings__btn--ghost', '删除');
      delBtn.type = 'button';
      btns.append(mainBtn, delBtn);
      row.append(tx, btns);
      section.append(row);
      rows.set(model.id, { model, state, bar, fill, mainBtn, delBtn });

      mainBtn.addEventListener('click', async () => {
        const snap = manager.getSnapshot().models[model.id];
        const pref = readLocalLlmPref();
        try {
          if (snap.state === 'downloading') {
            await manager.pause(model.id);
            say(`「${model.label}」已暂停，已下载的部分保留着。`);
          } else if (snap.state === 'ready') {
            if (pref.enabled && pref.modelId === model.id) {
              writeLocalLlmPref({ enabled: false, modelId: model.id });
              say('离线兜底已关闭，断网时就没法聊了（模型还在，随时能再开）。');
            } else {
              writeLocalLlmPref({ enabled: true, modelId: model.id });
              say(`好，离线兜底开好了：平时还是走云端大模型，`
                + `断网或云端连不上时「${model.label}」在手机本地顶上，`
                + '第一次顶上要先加载模型，稍等几秒。');
              toast?.(`离线兜底已开启（${model.label}）`);
            }
          } else {
            void doDownload(model);
            return;
          }
        } catch (e) {
          say(e?.message || '没操作成，再试一次');
        }
        paint();
      });
      delBtn.addEventListener('click', async () => {
        const ok = confirmDlg
          ? await confirmDlg({
            title: `删除「${model.label}」？`,
            body: `会释放约 ${formatBytes(model.approxBytes)} 空间，之后想用要重新下载。`,
            okLabel: '删除', cancelLabel: '先留着', danger: true,
          })
          : true;
        if (!ok) return;
        try {
          const pref = readLocalLlmPref();
          if (pref.enabled && pref.modelId === model.id) {
            writeLocalLlmPref({ enabled: false, modelId: model.id });
          }
          const r = await manager.remove(model.id);
          say(`已删除，释放了 ${formatBytes(r.freedBytes)}。`);
        } catch (e) {
          say(e?.message || '没删成，再试一次');
        }
        paint();
      });
    }

    const usageLine = el('p', 'settings__hint');
    section.append(statusLine, usageLine, hint);

    function paint() {
      const snap = manager.getSnapshot();
      const pref = readLocalLlmPref();
      for (const { model, state, bar, fill, mainBtn, delBtn } of rows.values()) {
        const e = snap.models[model.id];
        const armed = pref.enabled && pref.modelId === model.id;
        const loaded = snap.loadedModelId === model.id;
        let text = STATE_TEXT[e.state] || e.state;
        if (e.state === 'downloading' || e.state === 'paused'
          || e.state === 'verifying') {
          text += ` ${formatBytes(e.downloadedBytes)} / ${formatBytes(e.totalBytes)}`
            + `（${Math.floor(e.progress * 100)}%）`;
          if (e.state === 'downloading') text += '，下载中别杀 App，断了能接着下';
        }
        if (e.state === 'failed' && e.error) text = e.error;
        if (e.state === 'ready') {
          text = armed
            ? `离线兜底已开启 · 平时走云端大模型${loaded ? '（本地已加载）' : ''}`
            : '已下载 · 兜底还没开';
          if (e.sha256Verified) text += ' · 文件校验通过';
        }
        state.textContent = text;
        bar.hidden = !(e.state === 'downloading' || e.state === 'paused');
        fill.style.width = `${Math.round(e.progress * 100)}%`;
        mainBtn.textContent = e.state === 'downloading' ? '暂停'
          : e.state === 'ready' ? (armed ? '关闭兜底' : '开启离线兜底')
            : e.state === 'paused' || e.state === 'failed' ? '接着下载'
              : '下载';
        mainBtn.disabled = e.state === 'verifying';
        delBtn.hidden = e.state === 'missing' || e.state === 'downloading';
      }
      const st = snap.lastStats;
      const usage = manager.storageUsage();
      const statsTx = st?.decodeTokPerSec
        ? `上次生成 ${st.genTokens} token，速度约 ${st.decodeTokPerSec} tok/s`
          + (st.firstTokenMs >= 0 ? `，首字 ${(st.firstTokenMs / 1000).toFixed(1)} 秒。` : '。')
        : '';
      usageLine.textContent = (usage.totalBytes > 0
        ? `本地模型共占 ${usage.formatted}（含没下完的部分）。`
        : '还没下载本地模型，不占空间。') + statsTx;
    }

    const unsub = manager.subscribe(paint);
    paint();
    // 进设置页与原生对账（App 重启后半成品/已下载状态恢复）
    manager.refresh().then(paint).catch(() => {});
    inner = { paint, destroy: () => unsub(), hasBridge: true };
  }

  build();
  return {
    el: section,
    refresh() {
      // 桥在场状态变了（晚注入）才重建；没变只重绘+原生对账。
      const hasBridge = !!(localLlm?.manager && localLlm?.bridge);
      if (hasBridge !== inner.hasBridge) build();
      else inner.paint();
    },
    destroy() { inner?.destroy(); },
  };
}
