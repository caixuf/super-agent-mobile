// 设置·插件包区（2026-12-24 贴贴包）：导入（文件/粘贴）→ 预览
// 确认 → 即生效；导出可分享 JSON；卸载恢复导入前状态。
// 安全口径明说：包只放人设/记忆种子/主动/语音偏好，不带密钥、
// 不执行代码、不带链接，校验不过整包拒绝；全部本地存储不上传。
// 内置「贴贴包」一键装（满亲密度种子），与外部导入同一条路径。
// mountPluginPackSection(deps) -> { box, refresh() }
//   deps: { signal, setStatus, getProps(), onChanged() }
import { el, iconEl } from './primitives.js';
import {
  TIETIE_PACK, previewPluginPack, installPluginPack,
  uninstallPluginPack, exportPluginPack, pluginPackStatus,
} from '../modules/plugin-pack.js';

export function mountPluginPackSection(deps) {
  const { signal, setStatus, getProps, onChanged } = deps;
  const box = el('div', 'settings__backup settings__plugin-pack');
  const head = el('div', 'settings__pack-head');
  head.append(
    el('b', null, '插件包（贴贴包）'),
    el('small', null, '导入即生效 · 可导出分享 · 可卸载 · 只存本机不上传'),
  );
  const desc = el('p', 'settings__hint',
    '插件包是纯数据：人设深度、关系规则、记忆种子、主动规则、语音偏好。'
    + '不带 API Key、不执行代码、不带链接，校验不过整包拒绝。'
    + '导入会切到暧昧陪伴档并按包拉亲密度、开启包里的主动规则；卸载恢复导入前的样子并删掉包带的记忆种子。'
    + '尺度由你选的模型定，包只负责把亲密度和主动性拉满。');
  const statusLine = el('p', 'settings__hint settings__pack-summary');
  statusLine.setAttribute('aria-live', 'polite');

  const btnRow = el('div', 'settings__btn-row');
  const tietieBtn = el('button', 'settings__btn settings__btn--primary', '一键装贴贴包（满亲密度）');
  tietieBtn.type = 'button';
  const importBtn = el('button', 'settings__btn settings__btn--ghost');
  importBtn.type = 'button';
  importBtn.append(iconEl('file-text', { className: 'settings__icon' }),
    document.createTextNode('导入插件包文件'));
  const pasteToggleBtn = el('button', 'settings__btn settings__btn--ghost', '粘贴包文本导入');
  pasteToggleBtn.type = 'button';
  pasteToggleBtn.setAttribute('aria-expanded', 'false');
  const exportBtn = el('button', 'settings__btn settings__btn--ghost');
  exportBtn.type = 'button';
  exportBtn.append(iconEl('arrow-down', { className: 'settings__icon' }),
    document.createTextNode('导出当前包'));
  const uninstallBtn = el('button', 'settings__btn settings__btn--danger-ghost', '卸载当前包');
  uninstallBtn.type = 'button';
  btnRow.append(tietieBtn, importBtn, pasteToggleBtn, exportBtn, uninstallBtn);

  const importFile = el('input', 'settings__pack-file');
  importFile.type = 'file';
  importFile.accept = '.json,application/json,text/plain';
  importFile.hidden = true;
  importFile.setAttribute('aria-label', '选择插件包文件');

  const pasteBox = el('div', 'settings__pack-out');
  pasteBox.hidden = true;
  const pasteText = el('textarea', 'settings__pack-text');
  pasteText.rows = 4;
  pasteText.placeholder = '把插件包文件里的全部文本粘贴到这里';
  pasteText.setAttribute('aria-label', '粘贴插件包文本');
  const pasteParseBtn = el('button', 'settings__btn settings__btn--ghost', '解析包并预览');
  pasteParseBtn.type = 'button';
  pasteBox.append(pasteText, pasteParseBtn);

  const previewBox = el('div', 'settings__pack-preview');
  previewBox.hidden = true;
  const previewTitle = el('b', null, '导入预览');
  const previewSummary = el('p', 'settings__hint settings__pack-summary');
  previewSummary.setAttribute('aria-live', 'polite');
  const previewBtnRow = el('div', 'settings__btn-row');
  const confirmBtn = el('button', 'settings__btn settings__btn--primary', '确认导入并生效');
  confirmBtn.type = 'button';
  const cancelBtn = el('button', 'settings__btn settings__btn--ghost', '取消');
  cancelBtn.type = 'button';
  previewBtnRow.append(confirmBtn, cancelBtn);
  previewBox.append(previewTitle, previewSummary, previewBtnRow);

  const exportOut = el('div', 'settings__pack-out');
  exportOut.hidden = true;
  const exportHint = el('p', 'settings__hint');
  const exportText = el('textarea', 'settings__pack-text');
  exportText.readOnly = true;
  exportText.rows = 4;
  exportText.setAttribute('aria-label', '插件包文本（可全选复制分享）');
  const copyBtn = el('button', 'settings__btn settings__btn--ghost', '复制包文本');
  copyBtn.type = 'button';
  exportOut.append(exportHint, exportText, copyBtn);

  const status = el('div', 'settings__status');
  status.setAttribute('aria-live', 'polite');
  status.hidden = true;
  box.append(head, desc, statusLine, btnRow, importFile, pasteBox, previewBox, exportOut, status);

  let pendingPack = null;
  let busy = false;

  async function memoryEngine() {
    const injected = getProps().memory;
    if (injected && typeof injected.add === 'function') return injected;
    const mod = await import('../memory.js');
    return mod.memory;
  }
  function refresh() {
    const { active } = pluginPackStatus();
    statusLine.textContent = active
      ? `当前生效：${active.name} v${active.version}（记忆种子 ${active.seedMemoryCount} 条已记下）`
      : '当前没有生效的插件包。装上贴贴包，亲密度直接拉满、主动招呼全开。';
    exportBtn.disabled = !active;
    uninstallBtn.disabled = !active;
    const tietieCurrent = active?.id === TIETIE_PACK.id && active?.version === TIETIE_PACK.version;
    tietieBtn.disabled = busy || tietieCurrent;
    tietieBtn.textContent = tietieCurrent
      ? '贴贴包已生效'
      : (active?.id === TIETIE_PACK.id
        ? `升级贴贴包到 v${TIETIE_PACK.version}（覆盖旧记忆）`
        : '一键装贴贴包（满亲密度）');
  }
  function showPreview(input) {
    try {
      const { pack, summary } = previewPluginPack(input);
      pendingPack = pack;
      previewSummary.textContent =
        `「${summary.name}」v${summary.version}${summary.description ? `：${summary.description}` : ''} `
        + `导入后：${summary.mode === 'companion' ? '暧昧陪伴档' : '普通助理档'}、亲密度 ${summary.intimacyScore}、`
        + `关系规则 ${summary.relationshipRules} 条、记忆种子 ${summary.memorySeeds} 条、`
        + `主动${summary.proactiveEnabled ? '开' : '不开'}（话题 ${summary.topics} 类、触发 ${summary.triggers} 条）`
        + `${summary.ttsMode ? `、语音${summary.ttsMode === 'auto' ? '自动朗读' : '手动朗读'}` : ''}。`
        + '已有生效包会被先卸载恢复，再装这个。';
      previewBox.hidden = false;
      status.hidden = true;
    } catch (e) {
      pendingPack = null;
      previewBox.hidden = true;
      setStatus(status, { kind: 'error', title: '这个包没导入', detail: e?.message || '校验没过' });
    }
  }
  async function doInstall(pack) {
    if (busy) return;
    busy = true; refresh();
    try {
      const memory = await memoryEngine().catch(() => null);
      const r = await installPluginPack(pack, { memory });
      previewBox.hidden = true;
      pendingPack = null;
      const seedTx = r.seedsSkipped
        ? `记忆种子 ${r.seedsSkipped} 条没写成（记忆引擎没就绪），其余已生效`
        : `记忆种子记下 ${r.seedsWritten} 条${r.seedsAbsorbed ? `、与旧记忆合并 ${r.seedsAbsorbed} 条` : ''}${r.seedsFailed ? `、失败 ${r.seedsFailed} 条` : ''}`;
      setStatus(status, {
        kind: r.seedsFailed || r.seedsSkipped ? 'warn' : 'ok',
        title: `「${r.pack.name}」已生效`,
        detail: `亲密度已拉到 ${r.pack.persona.intimacyScore}，主动规则已开，${seedTx}${r.overwrittenSeeds ? `，旧包记忆种子已覆盖清掉 ${r.overwrittenSeeds} 条不叠加` : ''}。去聊一句试试，她会主动贴过来。`,
      });
      onChanged?.();
    } catch (e) {
      setStatus(status, { kind: 'error', title: '导入没成', detail: e?.message || '本地存储不可用' });
    } finally {
      busy = false; refresh();
    }
  }

  tietieBtn.addEventListener('click', () => showPreview(TIETIE_PACK), { signal });
  importBtn.addEventListener('click', () => importFile.click(), { signal });
  importFile.addEventListener('change', async () => {
    const file = importFile.files?.[0];
    importFile.value = '';
    if (!file) return;
    try { showPreview(await file.text()); } catch {
      setStatus(status, { kind: 'error', title: '文件读不出来', detail: '换个文件或用粘贴文本导入' });
    }
  }, { signal });
  pasteToggleBtn.addEventListener('click', () => {
    pasteBox.hidden = !pasteBox.hidden;
    pasteToggleBtn.setAttribute('aria-expanded', String(!pasteBox.hidden));
  }, { signal });
  pasteParseBtn.addEventListener('click', () => showPreview(pasteText.value), { signal });
  confirmBtn.addEventListener('click', () => { if (pendingPack) void doInstall(pendingPack); }, { signal });
  cancelBtn.addEventListener('click', () => {
    pendingPack = null; previewBox.hidden = true;
  }, { signal });

  exportBtn.addEventListener('click', async () => {
    const out = exportPluginPack();
    if (!out) {
      setStatus(status, { kind: 'warn', title: '没有可导出的包', detail: '先装一个插件包再导出' });
      return;
    }
    exportText.value = out.text;
    exportOut.hidden = false;
    // 原生分享/下载尽力而为，失败就展开文本复制，绝不假报已导出。
    let shared = false;
    try {
      const file = new File([out.text], out.filename, { type: 'application/json' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: out.filename });
        shared = true;
      }
    } catch { /* 用户取消/不支持：走文本兜底 */ }
    if (!shared) {
      try {
        const url = URL.createObjectURL(new Blob([out.text], { type: 'application/json' }));
        const a = document.createElement('a');
        a.href = url; a.download = out.filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        shared = true;
      } catch { /* 下载也失败：文本复制兜底 */ }
    }
    exportHint.textContent = shared
      ? `已导出 ${out.filename}，也可以复制下面的包文本分享。包里不含任何密钥和本机状态。`
      : '自动导出没成，复制下面的包文本保存/分享即可。包里不含任何密钥和本机状态。';
  }, { signal });
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(exportText.value);
      setStatus(status, { kind: 'ok', title: '包文本已复制', detail: '发给朋友，对方在插件包区粘贴导入即可' });
    } catch {
      exportText.select();
      setStatus(status, { kind: 'warn', title: '自动复制没成', detail: '已选中文本，手动复制即可' });
    }
  }, { signal });

  uninstallBtn.addEventListener('click', async () => {
    if (busy) return;
    busy = true; refresh();
    try {
      const memory = await memoryEngine().catch(() => null);
      const removed = await uninstallPluginPack({ memory });
      if (!removed) {
        setStatus(status, { kind: 'warn', title: '没有生效的包', detail: '不用卸载' });
      } else {
        setStatus(status, {
          kind: 'ok', title: `「${removed.name}」已卸载`,
          detail: `相处模式、亲密度、主动和语音设置已恢复导入前，包带的记忆种子删掉 ${removed.forgottenSeeds}/${removed.seedTotal} 条。`,
        });
        onChanged?.();
      }
    } catch (e) {
      setStatus(status, { kind: 'error', title: '卸载没成', detail: e?.message || '本地存储不可用' });
    } finally {
      busy = false; refresh();
    }
  }, { signal });

  refresh();
  return { box, refresh };
}
