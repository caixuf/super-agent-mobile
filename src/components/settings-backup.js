// C11 设置·记忆备份导出/导入区。引擎 memory.exportBackup/
// importBackup + storage.previewBackup（校验与计数单一真相源，本模块
// 不手抄校验）；导出裁剪计数（counts.trimmed/exportTrimmed）三处上屏
// 明说。换签名/卸载/换机前先导出：原生 Filesystem/Share 在场走原生
// 保存+分享，Web 走系统分享/下载，全部失败时备份文本可展开复制——
// 任何一路都不许假报「已导出」。解析在途有 busy 明说+取消可达。
// mountBackupSection(deps) -> { box }
//   deps: { signal, later, uid, setStatus, fmtCacheTime, getProps(), onImported() }

import { el, iconEl } from './primitives.js';
import { BACKUP_MAX_OUTER_BYTES } from '../modules/storage.js';

export function mountBackupSection(deps) {
  const { signal, later, uid, setStatus, fmtCacheTime, getProps, onImported } = deps;
  const backupBox = el('div', 'settings__backup');
  const backupHead = el('div', 'settings__backup-head');
  backupHead.append(
    el('b', null, '记忆备份（导出 / 导入）'),
    el('small', null, '卸载重装或换手机前，先导出一份存好'),
  );
  const backupDesc = el('p', 'settings__hint',
    '备份是明文记忆：拿到备份文件的人就能读到全部记忆内容，请妥善保管、别发给不信任的人。'
    + '备份含记忆库（已记住、待确认、已忘掉记录）和形象人设 soul（自定义形象含图、人设文本、'
    + '系统提示词覆盖、相处模式与亲密度），不含 API Key / 连接密码等凭据字段'
    + '（但你自己记进记忆原文里的 key / 口令会原样在备份里）、聊天记录、贴贴包、秘书与日程数据、'
    + '照片生成原图。导入也不会改这些。'
    + '导出/导入是你当场点的操作，私密模式开着也能做；私密暂停的是自动记新记忆，导入仍会按你确认的写入。');
  const backupBtnRow = el('div', 'settings__btn-row');
  const exportBtn = el('button', 'settings__btn settings__btn--primary');
  exportBtn.type = 'button';
  exportBtn.append(iconEl('arrow-down', { className: 'settings__icon' }),
    document.createTextNode('导出备份'));
  const importBtn = el('button', 'settings__btn settings__btn--ghost');
  importBtn.type = 'button';
  importBtn.append(iconEl('file-text', { className: 'settings__icon' }),
    document.createTextNode('导入备份文件'));
  const pasteToggleBtn = el('button', 'settings__btn settings__btn--ghost', '粘贴文本导入');
  pasteToggleBtn.type = 'button';
  pasteToggleBtn.setAttribute('aria-expanded', 'false');
  backupBtnRow.append(exportBtn, importBtn, pasteToggleBtn);
  const importFile = el('input', 'settings__backup-file');
  importFile.type = 'file';
  importFile.accept = '.json,application/json,text/plain';
  importFile.hidden = true;
  importFile.setAttribute('aria-label', '选择记忆备份文件');
  // 导出文本兜底区（R6 体验 P2）：裸 JSON 默认折叠不占屏，
  // 文件保存失败时展开复制走；提示与展开入口常驻不藏。
  const exportOut = el('div', 'settings__backup-out');
  exportOut.hidden = true;
  const exportOutHint = el('p', 'settings__hint');
  const exportFoldBtn = el('button', 'settings__btn settings__btn--ghost', '查看备份文本（明文）');
  exportFoldBtn.type = 'button';
  exportFoldBtn.setAttribute('aria-expanded', 'false');
  const exportFold = el('div', 'settings__backup-fold');
  exportFold.hidden = true;
  const exportText = el('textarea', 'settings__backup-text');
  exportText.readOnly = true;
  exportText.rows = 4;
  exportText.setAttribute('aria-label', '备份文本（可全选复制）');
  const copyBackupBtn = el('button', 'settings__btn settings__btn--ghost', '复制备份文本');
  copyBackupBtn.type = 'button';
  exportFold.append(exportText, copyBackupBtn);
  exportFoldBtn.addEventListener('click', () => {
    const open = exportFold.hidden;
    exportFold.hidden = !open;
    exportFoldBtn.setAttribute('aria-expanded', String(open));
    exportFoldBtn.textContent = open ? '收起备份文本' : '查看备份文本（明文）';
  }, { signal });
  exportOut.append(exportOutHint, exportFoldBtn, exportFold);
  // 粘贴导入区：文件选择器不可用时的同等路径。
  const pasteBox = el('div', 'settings__backup-out');
  pasteBox.hidden = true;
  const pasteText = el('textarea', 'settings__backup-text');
  pasteText.rows = 4;
  pasteText.placeholder = '把备份文件里的全部文本粘贴到这里';
  pasteText.setAttribute('aria-label', '粘贴备份文本');
  const pasteParseBtn = el('button', 'settings__btn settings__btn--ghost', '解析并预览');
  pasteParseBtn.type = 'button';
  const pasteHint = el('p', 'settings__hint', '粘贴上限 16MB，和文件导入同一上限；超了会拒绝解析。');
  pasteBox.append(pasteHint, pasteText, pasteParseBtn);
  // 导入预览+确认区：条数/来源先看清，合并/替换语义明说再确认。
  const previewBox = el('div', 'settings__backup-preview');
  previewBox.hidden = true;
  const previewTitle = el('b', null, '导入预览');
  const previewSummary = el('p', 'settings__hint settings__backup-summary');
  previewSummary.setAttribute('aria-live', 'polite');
  const modeGroup = el('div', 'settings__backup-modes');
  modeGroup.setAttribute('role', 'radiogroup');
  modeGroup.setAttribute('aria-label', '导入方式');
  const modeRadios = {};
  for (const [value, label] of [['merge', '合并导入（推荐）'], ['replace', '替换导入（危险）']]) {
    const lab = el('label', 'settings__backup-mode');
    const radio = el('input');
    radio.type = 'radio';
    radio.name = `${uid}-import-mode`;
    radio.value = value;
    radio.checked = value === 'merge';
    lab.append(radio, el('span', null, label));
    modeGroup.append(lab);
    modeRadios[value] = radio;
  }
  const previewSemantics = el('p', 'settings__hint settings__backup-semantics');
  const previewBtnRow = el('div', 'settings__btn-row');
  const importConfirmBtn = el('button', 'settings__btn settings__btn--primary', '确认合并导入');
  importConfirmBtn.type = 'button';
  const importCancelBtn = el('button', 'settings__btn settings__btn--ghost', '取消');
  importCancelBtn.type = 'button';
  previewBtnRow.append(importConfirmBtn, importCancelBtn);
  previewBox.append(previewTitle, previewSummary, modeGroup, previewSemantics, previewBtnRow);
  // 解析在途 busy/取消（R8 工程 P3）：大文件解析慢时不明说=静默，
  // 取消钮不能随预览区 hidden 不可达——独立 busy 区，取消 bump
  // stageSeq，晚到结果按代际丢弃不复活。
  const parseBox = el('div', 'settings__backup-parse');
  parseBox.hidden = true;
  parseBox.setAttribute('aria-live', 'polite');
  const parseTx = el('p', 'settings__hint', '');
  const parseCancelBtn = el('button', 'settings__btn settings__btn--ghost', '取消解析');
  parseCancelBtn.type = 'button';
  parseBox.append(parseTx, parseCancelBtn);
  const backupStatus = el('div', 'settings__status');
  backupStatus.setAttribute('aria-live', 'polite');
  backupStatus.hidden = true;
  backupBox.append(backupHead, backupDesc, backupBtnRow, importFile,
    exportOut, pasteBox, parseBox, previewBox, backupStatus);

  const backupEnv = () => getProps().backupEnv || {};
  async function backupMemory() {
    const injected = getProps().memory;
    if (injected && typeof injected.exportBackup === 'function') return injected;
    const mod = await import('../memory.js');
    return mod.memory;
  }
  const SOURCE_LABEL = { manual: '手动记的', 'chat-rule': '聊天里记的', 'llm-extract': '模型整理记的',
    import: '导入的', sync: '同步的', dream: '整理生成的', 'undo-restore': '撤销恢复的', test: '测试的' };
  // 备份错误人话单源（预览解析/导入确认共用口径，不两处漂移）。
  const backupErrorTx = (msg, tail, fallback) => /checksum|完整性/.test(msg)
    ? `备份文件完整性校验不过（已损坏或被改过），${tail}请重新导出一份再试。` : fallback;
  // 备份预览（只读不导入，R6 单源）：校验与计数只走引擎
  // previewBackup(text) -> {kind,schema,exported_at,counts,checksumOk}，
  // 校验失败抛 SaError；本模块不手抄 kind/schema/checksum/items
  // 校验，口径漂移面清零。来源分布仅展示统计（不参与校验/计数，
  // 解析不出就不展示），条数一律以 counts 为准。
  async function parseBackupPreview(text) {
    let preview;
    try {
      const injected = getProps().memory;
      if (injected && typeof injected.previewBackup === 'function') {
        preview = await injected.previewBackup(text);
      } else {
        const mod = await import('../modules/storage.js');
        if (typeof mod.previewBackup !== 'function') {
          return { error: '备份预览引擎未就绪，不能确认这份备份是否完好；先别导入，重启 App 再试。' };
        }
        preview = await mod.previewBackup(text);
      }
    } catch (e) {
      const msg = String(e?.message || e || '');
      return { error: backupErrorTx(msg, '不能导入；', /JSON|解析不出|不是合法/.test(msg)
        ? '这不是合法的备份文本（解析不出内容），可能没复制全或选错了文件。'
        : '这不是本 App 导出的记忆备份文件（格式对不上），请确认选的是导出时存的那个文件。') };
    }
    if (!preview || preview.checksumOk === false || !preview.counts) {
      return { error: '备份文件完整性校验不过（已损坏或被改过），不能导入；请重新导出一份再试。' };
    }
    const counts = preview.counts;
    const num = (v) => (Number.isFinite(v) ? v : 0);
    // 来源分布展示统计（display-only）：只读 source 字段计数，
    // 不做任何结构校验；与引擎 counts 不一致时以 counts 为准。
    let sources = [];
    try {
      const payload = JSON.parse(JSON.parse(text).payload);
      const bySource = {};
      for (const item of Array.isArray(payload?.items) ? payload.items : []) {
        const src = SOURCE_LABEL[item?.source] || '其它来源';
        bySource[src] = (bySource[src] || 0) + 1;
      }
      sources = Object.entries(bySource).sort((a, b) => b[1] - a[1]);
    } catch { sources = []; }
    // 导出裁剪计数上屏（R8 arch P2）：counts.trimmed=条目+墓碑+边，
    // exportTrimmed 分项；引擎计数齐全，UI 三处（导出句/预览/导入
    // 结果）必须明说，不许 legacy 库首导出静默少条目。
    const etRaw = preview.exportTrimmed && typeof preview.exportTrimmed === 'object'
      ? preview.exportTrimmed : null;
    const et = etRaw ? Object.fromEntries(
      ['items', 'live_items', 'tombstones', 'edges', 'audit', 'history_entries',
        'evidence_ledger_entries', 'vec', 'version_renumbered', 'sanitized_fields']
        .map((k) => [k, Math.max(0, Math.floor(num(etRaw[k])))])) : null;
    return {
      trimmed: Number.isFinite(counts.trimmed) ? Math.max(0, Math.floor(counts.trimmed))
        : et ? et.items + et.tombstones + et.edges : 0,
      exportTrimmed: et,
      total: num(counts.items),
      active: num(counts.active),
      candidate: num(counts.candidate),
      tombstones: num(counts.tombstones),
      expiredOrSuperseded: num(counts.expiredOrSuperseded),
      invalid: num(counts.invalid),
      sources,
      sourcesSum: sources.reduce((s, [, n]) => s + n, 0),
      exportedAt: Number.isFinite(preview.exported_at) ? preview.exported_at : null,
      soul: counts.soul && typeof counts.soul === 'object' ? counts.soul : null,
    };
  }
  // 条数构成单源句（R7 体验 P2-4）：导出句与导入预览同账——
  // total = 已记住+待确认+已过期/已被替代，已忘掉记录与无效
  // 条目单列不混进总数。invalid 口径按模式如实（R7 arch P2）：
  // preview counts 是 replace 落地口径，merge 实际可多落地
  // （同 id 异文高 version 当忘掉后新记带回并清墓碑），文案
  // 不宣称 merge 下 invalid 必跳过。
  // 裁剪明说句（导出/预览/导入结果共用）：被裁的不在备份里；
  // 导出时本机还在、卸载换机后就没了，导入时也不会回来。
  function trimmedSentence(preview, mode) {
    const et = preview.exportTrimmed || {};
    const trimmed = Number.isFinite(preview.trimmed) ? preview.trimmed
      : (et.items || 0) + (et.tombstones || 0) + (et.edges || 0);
    let tx = '';
    if (trimmed > 0) {
      const detail = [
        et.items ? `记忆条目 ${et.items} 条${et.live_items ? `（其中还没忘掉的 ${et.live_items} 条）` : ''}` : '',
        et.tombstones ? `已忘掉记录 ${et.tombstones} 条` : '',
        et.edges ? `关联边 ${et.edges} 条` : '',
      ].filter(Boolean).join('、');
      tx = `注意：这份备份导出时因超过上限裁掉了 ${trimmed} 条${detail ? `（${detail}）` : ''}，`
        + '被裁掉的不在备份文件里'
        + (mode === 'export'
          ? '；本机记忆还在，但卸载/换机后被裁掉的就找不回来了，备份不算完整。'
          : '，导入也不会回来。');
    }
    const aux = [
      et.vec ? `向量 ${et.vec} 条` : '', et.history_entries ? `历史记录 ${et.history_entries} 条` : '',
      et.evidence_ledger_entries ? `证据账本 ${et.evidence_ledger_entries} 条` : '',
      et.audit ? `审计记录 ${et.audit} 条` : '',
    ].filter(Boolean).join('、');
    if (aux) tx += `导出时还舍弃了部分附带数据（${aux}），记忆条文本身${trimmed > 0 ? '除上面裁掉的外' : ''}没少。`;
    if (et.sanitized_fields) tx += `另有 ${et.sanitized_fields} 个异常字段导出时被清洗掉。`;
    return tx;
  }
  function countsSentence(preview, mode) {
    const invalidTx = preview.invalid
      ? (mode === 'merge'
        ? `另有 ${preview.invalid} 条按替换口径算无效（重复、被已忘掉记录挡下或格式异常）：`
          + '合并导入时多数会被跳过，但个别与已忘掉记录同 id、内容已改且版本更新的条目'
          + '可能被当作忘掉后新记的带回来，并清掉那条已忘掉记录。'
        : mode === 'replace'
          ? `另有 ${preview.invalid} 条无效条目替换导入时会被跳过/拒绝，不会进记忆库。`
          : `另有 ${preview.invalid} 条条目按预览口径算无效，导入时怎么处理见导入预览。`)
      : (mode === 'merge'
        ? '没有按替换口径算无效的条目。'
        : mode === 'replace'
          ? '没有无效条目会被跳过/拒绝。'
          : '');
    return `共 ${preview.total} 条记忆`
      + `（已记住 ${preview.active} · 待确认 ${preview.candidate}`
      + (preview.expiredOrSuperseded
        ? ` · 已过期/已被替代 ${preview.expiredOrSuperseded}（导入后也不会被想起）` : '')
      + `），已忘掉记录 ${preview.tombstones} 条。`
      + invalidTx + trimmedSentence(preview, mode);
  }
  // soul 计数句（导出/预览/导入结果共用）：老备份无 soul 段明说
  // 不含形象人设、导入不会动本机现有形象；裁剪计数明说不静默。
  function soulSentence(preview) {
    const soul = preview?.soul;
    if (!soul) {
      return '这份备份不含形象人设 soul（旧版导出），导入不会改本机现有形象和人设。';
    }
    const parts = [
      soul.custom_personas ? `自定义形象 ${soul.custom_personas} 个` : '',
      soul.persona_texts ? `人设文本 ${soul.persona_texts} 份` : '',
      soul.prompt_overrides ? `系统提示词覆盖 ${soul.prompt_overrides} 份` : '',
      soul.images ? `形象图片 ${soul.images} 张` : '',
      soul.intimacy_personas ? `亲密度 ${soul.intimacy_personas} 位` : '',
    ].filter(Boolean).join('、');
    let tx = `含形象人设 soul${parts ? `（${parts}）` : ''}。`;
    const t = soul.trimmed || {};
    const cut = [
      t.generated_images ? `生成图 ${t.generated_images} 张` : '',
      t.user_images ? `头像图 ${t.user_images} 张` : '',
      t.custom_personas ? `自定义形象 ${t.custom_personas} 个` : '',
      t.invalid ? `异常条目 ${t.invalid} 个` : '',
    ].filter(Boolean).join('、');
    if (cut) {
      tx += `注意：导出时因备份大小上限，soul 裁掉了${cut}，被裁的不在备份里，`
        + '卸载/换机后找不回来；记忆条目没因此少。';
    }
    if (soul.invalid) tx += `另有 ${soul.invalid} 个 soul 异常条目导入时会被跳过。`;
    return tx;
  }
  function backupFilename(now = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    // 带秒：同分钟连导两份不再同名互相覆盖（旧名只到分钟）
    return `super-agent-memory-backup-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
      + `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.json`;
  }

  const withTimeout = (p, ms, label) => Promise.race([
    Promise.resolve(p),
    new Promise((_, rej) => setTimeout(() => rej(new Error(`export-timeout:${label}`)), ms)),
  ]);
  let exportBusy = false;
  exportBtn.addEventListener('click', async () => {
    if (exportBusy) return;
    exportBusy = true;
    exportBtn.disabled = true;
    exportBtn.setAttribute('aria-busy', 'true');
    setStatus(backupStatus, {
      kind: 'warn', title: '正在导出备份…',
      detail: '正在整理记忆和 soul 并写文件，一般几秒；超过 20 秒会自动停下并给出复制兜底，不会一直卡住。',
    });
    try {
      const memory = await backupMemory();
      const text = memory.exportBackup();
      if (typeof text !== 'string' || !text) throw new Error('empty-backup');
      const preview = await parseBackupPreview(text);
      if (preview.error) throw new Error(preview.error);
      const filename = backupFilename(backupEnv().now ? new Date(backupEnv().now()) : new Date());
      // 文本兜底先备好（默认折叠）：任何一路失败，用户都能展开复制。
      exportText.value = text;
      exportFold.hidden = true;
      exportFoldBtn.setAttribute('aria-expanded', 'false');
      exportFoldBtn.textContent = '查看备份文本（明文）';
      exportOutHint.textContent = `备份文件 ${filename}（${(text.length / 1024).toFixed(0)}KB），`
        + `${countsSentence(preview, 'export')}${soulSentence(preview)}`
        + '这是明文备份，拿到文件就能读全部记忆，妥善保管；文件没存好时点「查看备份文本」展开复制保存。';
      exportOut.hidden = false;
      const env = backupEnv();
      const cap = env.capacitor ?? globalThis.Capacitor;
      // 原子写 + 回读校验：先写同目录临时文件，读回逐字比对
      // （checksum 同义）通过才改名成正式文件；写一半/截断的
      // 坏文件永远不会以正式名出现，分享也不会读到半成品。
      // 插件缺 rename/readFile 时降级直写并明说未回读。
      let writeVerified = false;
      const writeVerifiedFile = async (fsPlugin, path, directory) => {
        const canAtomic = typeof fsPlugin.rename === 'function'
          && typeof fsPlugin.readFile === 'function';
        if (!canAtomic) {
          return withTimeout(fsPlugin.writeFile({
            path, data: text, directory, encoding: 'utf8', recursive: true,
          }), 20000, 'write');
        }
        const tmpPath = `${path}.tmp-${Date.now().toString(36)}`;
        try {
          const written = await withTimeout(fsPlugin.writeFile({
            path: tmpPath, data: text, directory, encoding: 'utf8', recursive: true,
          }), 20000, 'write');
          const back = await withTimeout(fsPlugin.readFile({
            path: tmpPath, directory, encoding: 'utf8',
          }), 20000, 'readback');
          if (String(back?.data ?? '') !== text) {
            throw new Error('backup-readback-mismatch');
          }
          await withTimeout(fsPlugin.rename({
            from: tmpPath, to: path, directory, toDirectory: directory,
          }), 10000, 'rename');
          writeVerified = true;
          let uri = written?.uri || '';
          if (typeof fsPlugin.getUri === 'function') {
            try {
              uri = (await fsPlugin.getUri({ path, directory }))?.uri || uri;
            } catch { /* 用临时文件 uri 推导 */ }
          }
          if (uri && uri.includes(tmpPath.split('/').pop())) {
            uri = uri.replace(tmpPath.split('/').pop(), path.split('/').pop());
          }
          return { uri };
        } catch (e) {
          if (typeof fsPlugin.deleteFile === 'function') {
            try {
              await fsPlugin.deleteFile({ path: tmpPath, directory });
            } catch { /* 临时文件清理失败不掩盖原错误 */ }
          }
          throw e;
        }
      };
      const fs = cap?.Plugins?.Filesystem;
      const share = cap?.Plugins?.Share;
      const nav = env.navigator ?? globalThis.navigator;
      let savedHow = '';
      let shareCancelled = false;
      if (fs && typeof fs.writeFile === 'function') {
        try {
          const written = await writeVerifiedFile(fs, filename, 'DOCUMENTS');
          savedHow = 'native';
          if (share && typeof share.share === 'function' && written?.uri) {
            try {
              await withTimeout(share.share({ title: '记忆备份', url: written.uri }), 20000, 'share');
              savedHow = 'native-share';
            } catch { /* 已落盘，分享取消不算导出失败 */ }
          }
        } catch { savedHow = ''; }
        // DOCUMENTS 写失败兜底（R5 T 插件评估）：Android 11+ 分区
        // 存储下公共 Documents 目录 File 直写大概率被系统拒
        // （targetSdk 34），插件又不申请权限——只靠 DOCUMENTS
        // 等于真机导出假通。兜底写 App 缓存子目录（FileProvider
        // 已放行 memory-backup/）再走原生 Share，用户存到 App 外
        // 才算导出；缓存随卸载清，分享没成绝不报「已保存」。
        if (!savedHow && share && typeof share.share === 'function') {
          try {
            const written = await writeVerifiedFile(
              fs, `memory-backup/${filename}`, 'CACHE');
            if (!written?.uri) throw new Error('no-uri');
            await withTimeout(share.share({ title: '记忆备份', url: written.uri }), 20000, 'share');
            savedHow = 'native-cache-share';
          } catch (e) {
            if (/cancel/i.test(String(e?.message || e))) shareCancelled = true;
          }
        }
      }
      if (!savedHow && nav && typeof nav.share === 'function' && typeof File === 'function') {
        try {
          const file = new File([text], filename, { type: 'application/json' });
          if (typeof nav.canShare !== 'function' || nav.canShare({ files: [file] })) {
            await nav.share({ title: '记忆备份', files: [file] });
            savedHow = 'share';
          }
        } catch (e) {
          if (e?.name === 'AbortError') shareCancelled = true;
        }
      }
      if (!savedHow && !shareCancelled) {
        try {
          if (typeof env.download === 'function') env.download(filename, text);
          else {
            const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
            const a = el('a');
            a.href = url;
            a.download = filename;
            document.body.append(a);
            a.click();
            a.remove();
            later(() => URL.revokeObjectURL(url), 4000);
          }
          savedHow = 'download';
        } catch { savedHow = ''; }
      }
      const exportOutcome = {
        native: ['ok', `备份已保存：${filename}`,
          `共 ${preview.total} 条记忆，已存到手机文档目录。确认文件真的在，再卸载旧版或换机。`],
        'native-share': ['ok', `备份已保存：${filename}`,
          `共 ${preview.total} 条记忆，已存到手机文档目录并打开了分享。确认文件真的在，再卸载旧版或换机。`],
        share: ['ok', '已打开系统分享',
          `请把 ${filename} 存到文件/网盘/发给自己，确认存好再卸载旧版。没存成的话点「查看备份文本」展开复制。`],
        'native-cache-share': ['ok', '已打开系统分享',
          `请把 ${filename} 存到文件/网盘/发给自己，确认存好再卸载旧版。备份文件暂存在 App 缓存里，卸载会一起清掉，必须先分享存到 App 外。`],
        download: ['warn', `已触发下载：${filename}`,
          '请确认文件真的下载存好了再卸载旧版；如果 App 内没弹出保存，点「查看备份文本」展开后用「复制备份文本」保存。这是明文备份，妥善保管。'],
      }[savedHow] || (shareCancelled
        ? ['warn', '你取消了分享，备份还没导出',
          '完整备份文本可点「查看备份文本」展开复制，保存好再卸载旧版；也可以再点一次导出。']
        : ['warn', '文件没能自动保存，可展开备份文本复制',
          '点「查看备份文本」展开，再点「复制备份文本」粘贴保存到文件/备忘录，确认存好再卸载旧版。这是明文备份，妥善保管。']);
      setStatus(backupStatus, {
        kind: exportOutcome[0], title: exportOutcome[1],
        detail: exportOutcome[2]
          + (writeVerified ? '文件已回读校验完整性，内容完整。' : '')
          + soulSentence(preview) + trimmedSentence(preview, 'export'),
      });
    } catch (e) {
      const msg = String(e?.message || '');
      setStatus(backupStatus, {
        kind: 'error', title: '导出没成功',
        detail: /readback|完整性|自检/.test(msg)
          ? '备份写出后回读校验没通过，已拦下没让你拿走坏文件；现有记忆和形象都没动。'
            + '检查手机存储空间后点「导出备份」重试，一直失败先别卸载旧版。'
          : /上限|放不进|清理/.test(msg)
            ? `${msg}。`
            : '现有记忆没动。可以重启 App 再点「导出备份」重试；一直失败先别卸载旧版。',
        techDetail: msg && msg !== 'empty-backup' ? msg : '',
      });
    } finally {
      exportBusy = false;
      exportBtn.disabled = false;
      exportBtn.removeAttribute('aria-busy');
    }
  }, { signal });

  copyBackupBtn.addEventListener('click', async () => {
    const text = exportText.value;
    if (!text) return;
    const env = backupEnv();
    try {
      if (typeof env.copyText === 'function') await env.copyText(text);
      else if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else {
        exportText.focus();
        exportText.select();
        if (!document.execCommand?.('copy')) throw new Error('copy-failed');
      }
      setStatus(backupStatus, {
        kind: text.length > 512_000 ? 'warn' : 'ok',
        title: '备份文本已复制',
        detail: '粘贴保存到文件或备忘录里，确认存好再卸载旧版。导入时选「粘贴文本导入」粘回来即可。'
          + (text.length > 512_000
            ? `注意这份备份有 ${(text.length / 1024 / 1024).toFixed(1)}MB，手机剪贴板可能截断大文本，`
              + '粘贴后先导入预览验一下条数；更稳的是用文件分享保存。'
            : ''),
      });
    } catch {
      exportFold.hidden = false;
      exportFoldBtn.setAttribute('aria-expanded', 'true');
      exportFoldBtn.textContent = '收起备份文本';
      exportText.focus();
      exportText.select();
      setStatus(backupStatus, {
        kind: 'warn', title: '自动复制没成，已帮你全选',
        detail: '长按文本框选「复制」，把完整备份保存好再卸载旧版。',
      });
    }
  }, { signal });

  let pendingImport = null; // {text, preview, replaceArmed}
  function renderImportPreview() {
    if (!pendingImport) { previewBox.hidden = true; return; }
    const { preview } = pendingImport;
    const mode = modeRadios.replace.checked ? 'replace' : 'merge';
    // 来源分布是备份原文展示统计（含无效条目），与 counts 总数
    // 对不上时明说口径，不让两个数字自相矛盾（R7 工程 P3）。
    const sourceTx = preview.sources.length
      ? preview.sources.map(([k, n]) => `${k} ${n} 条`).join('、')
        + (preview.sourcesSum !== preview.total
          ? '（按备份原文统计，含不会导入的无效条目，所以和上面条数对不上）' : '')
      : (preview.total ? '未统计' : '无条目');
    previewSummary.textContent = `这份备份${countsSentence(preview, mode)}`
      + `${soulSentence(preview)}来源：${sourceTx}。`
      + (preview.exportedAt ? `导出于 ${fmtCacheTime(preview.exportedAt)}。` : '');
    previewSemantics.textContent = (mode === 'merge'
      ? '合并导入：备份里的记忆并进现有记忆库，同条以较新的为准；和你已经忘掉内容相同的不会被带回来，'
        + '但同 id 内容已改、版本更新的条目可能被当作忘掉后新记的带回来（见上方无效条目说明），现有记忆不删。'
      : '替换导入：现有记忆库会被这份备份整库替换，备份里没有的现有记忆会被删掉且不可恢复；'
        + '本机现有的已忘掉记录（墓碑）也会被抹掉，你在这台手机上忘掉、但备份里还留着的内容可能重新回来。'
        + '建议先导出一份当前备份再替换。')
      + (preview.soul
        ? (mode === 'merge'
          ? '形象人设 soul 合并恢复：本机已有的不顶掉，只补缺和新增自定义形象，亲密度取较大值。'
          : '形象人设 soul 随替换整段恢复：本机现有自定义形象/人设/覆盖会被备份里的取代'
            + '（未入库草稿和照片原图不碰）。')
        : '')
      + '备份不含 API Key / 连接密码等凭据字段（记进记忆原文的 key 除外）、聊天记录、贴贴包、秘书与日程数据，导入不会改这些。';
    importConfirmBtn.textContent = mode === 'merge'
      ? '确认合并导入'
      : pendingImport.replaceArmed ? '再点一次确认替换（现有记忆将被删）' : '确认替换导入';
    importConfirmBtn.classList.toggle('settings__btn--danger', mode === 'replace');
    importConfirmBtn.classList.toggle('settings__btn--primary', mode !== 'replace');
    previewBox.hidden = false;
  }
  for (const radio of Object.values(modeRadios)) {
    radio.addEventListener('change', () => {
      if (pendingImport) pendingImport.replaceArmed = false;
      renderImportPreview();
    }, { signal });
  }
  // 与 storage 备份入境帽同口径（R10-3）：16MiB 字节。旧 UI 帽
  // 20MB 字符，16–20MB 文件过 UI 后被 storage 拒绝、口径打架；
  // 现以入境帽为准，文件按 size 字节、粘贴按 UTF-8 字节判。
  // 常量单源（R11-3④）：引用 storage 定义，不再手写数值防漂移。
  const BACKUP_MAX_BYTES = BACKUP_MAX_OUTER_BYTES;
  // UTF-8 字节数（超帽早退，不整串 encode 复制大文本）
  const utf8BytesOver = (str, cap) => {
    let bytes = 0;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      if (c < 0x80) bytes += 1;
      else if (c < 0x800) bytes += 2;
      else if (c >= 0xd800 && c <= 0xdbff
        && i + 1 < str.length
        && str.charCodeAt(i + 1) >= 0xdc00 && str.charCodeAt(i + 1) <= 0xdfff) {
        bytes += 4; i += 1; // 代理对
      } else bytes += 3;
      if (bytes > cap) return true;
    }
    return false;
  };
  // 预览竞态代际守卫（R7 P2）：每次发起解析（粘贴/选文件）领一个
  // 序号，只有最新序号的结果能上屏成为 pendingImport；先发起后
  // resolve 的旧结果直接丢弃，不覆盖新预览、不抢状态/焦点。
  // 发起新解析即作废旧预览（确认按钮只绑当前预览，不许在新解析
  // 在途时确认旧备份）；取消同样 bump 序号防晚到复活。
  let stageSeq = 0;
  function setParsing(on, label = '') {
    parseBox.hidden = !on;
    if (on) parseTx.textContent = `正在${label}…大备份可能要等一会儿，现有记忆没动；不想等了点「取消解析」。`;
  }
  parseCancelBtn.addEventListener('click', () => {
    stageSeq += 1; // 在途解析晚到不许复活已取消的预览
    setParsing(false);
    pendingImport = null;
    renderImportPreview();
    setStatus(backupStatus, {
      kind: 'info', title: '已取消解析',
      detail: '没有导入，现有记忆没动。',
    });
  }, { signal });
  async function stageImport(text, fromLabel, seq = ++stageSeq) {
    if (seq !== stageSeq) return; // 已被更新的一次发起取代
    const clean = String(text || '').trim();
    // R9 P3：空/超大早退也收 busy——本 seq 已是最新（上方守卫），
    // 旧解析 finally 因 seq 被取代不清，不收会永久显示「正在解析」。
    if (clean.length > BACKUP_MAX_BYTES || utf8BytesOver(clean, BACKUP_MAX_BYTES)) {
      setParsing(false);
      pendingImport = null;
      renderImportPreview();
      setStatus(backupStatus, {
        kind: 'error', title: '内容太大了，不像记忆备份',
        detail: `${fromLabel}超过 16MB 上限（和文件导入同一上限），没有导入，现有记忆没动。请确认这是导出时存的那份备份。`,
      });
      return;
    }
    if (!clean) {
      setParsing(false);
      pendingImport = null;
      renderImportPreview();
      setStatus(backupStatus, {
        kind: 'error', title: '没有可导入的内容',
        detail: `${fromLabel}是空的，没有导入，现有记忆没动。`,
      });
      return;
    }
    pendingImport = null;
    renderImportPreview();
    setParsing(true, `解析${fromLabel}`);
    let preview;
    try {
      preview = await parseBackupPreview(clean);
    } finally {
      if (seq === stageSeq) setParsing(false);
    }
    if (seq !== stageSeq) return; // 旧结果丢弃，新预览/新状态不被覆盖
    if (preview.error) {
      pendingImport = null;
      renderImportPreview();
      setStatus(backupStatus, {
        kind: 'error', title: '这份备份导入不了',
        detail: `${preview.error}没有导入，现有记忆没动。`,
      });
      return;
    }
    pendingImport = { text: clean, preview, replaceArmed: false, seq };
    modeRadios.merge.checked = true;
    modeRadios.replace.checked = false;
    renderImportPreview();
    setStatus(backupStatus, {
      kind: 'info', title: '备份已解析，先看预览再确认',
      detail: '确认条数和导入方式没问题，再点确认按钮；现在还没导入。',
    });
    importConfirmBtn.focus();
  }
  importBtn.addEventListener('click', () => { importFile.click(); }, { signal });
  importFile.addEventListener('change', async () => {
    const file = importFile.files?.[0];
    importFile.value = '';
    if (!file) return;
    // 序号在选文件当刻领取：读文件慢于后一次粘贴解析时，旧文件
    // 结果按代际丢弃，不覆盖新预览（R7 P2）。
    const seq = ++stageSeq;
    pendingImport = null;
    renderImportPreview();
    setParsing(true, '读取选的文件');
    try {
      if (file.size > BACKUP_MAX_BYTES) {
        if (seq === stageSeq) setParsing(false);
        if (seq !== stageSeq) return;
        setStatus(backupStatus, {
          kind: 'error', title: '文件太大了，不像记忆备份',
          detail: '没有导入，现有记忆没动。请确认选的是导出时存的备份文件。',
        });
        return;
      }
      const text = typeof file.text === 'function'
        ? await file.text()
        : await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(reader.error);
          reader.readAsText(file);
        });
      await stageImport(text, '选的文件', seq);
    } catch {
      if (seq !== stageSeq) return;
      setParsing(false);
      setStatus(backupStatus, {
        kind: 'error', title: '文件没读出来',
        detail: '没有导入，现有记忆没动。可以改用「粘贴文本导入」把备份文本粘进来。',
      });
    }
  }, { signal });
  pasteToggleBtn.addEventListener('click', () => {
    const open = pasteBox.hidden;
    pasteBox.hidden = !open;
    pasteToggleBtn.setAttribute('aria-expanded', String(open));
    if (open) pasteText.focus();
  }, { signal });
  pasteParseBtn.addEventListener('click', () => {
    void stageImport(pasteText.value, '粘贴的文本');
  }, { signal });
  importCancelBtn.addEventListener('click', () => {
    stageSeq += 1; // 在途解析晚到不许复活已取消的预览
    setParsing(false); // seq 已 bump，旧解析 finally 不清 busy，这里收（R9 P3 同族）
    pendingImport = null;
    renderImportPreview();
    setStatus(backupStatus, {
      kind: 'info', title: '已取消导入',
      detail: '没有导入，现有记忆没动。',
    });
  }, { signal });
  let importBusy = false;
  importConfirmBtn.addEventListener('click', async () => {
    if (!pendingImport || importBusy) return;
    // 确认绑当前预览对象（R7 P2）：捕获目标，导入期间新解析出
    // 的预览不被本次导入清掉，本次也只导捕获的这份。
    const target = pendingImport;
    const mode = modeRadios.replace.checked ? 'replace' : 'merge';
    if (mode === 'replace' && !target.replaceArmed) {
      target.replaceArmed = true;
      renderImportPreview();
      setStatus(backupStatus, {
        kind: 'warn', title: '替换会删掉现有记忆',
        detail: '备份里没有的现有记忆将被整库替换删掉且不可恢复，本机已忘掉记录（墓碑）也会被抹掉、忘掉的内容可能回来。确定就再点一次确认按钮；不确定先取消，导出一份当前备份再来。',
      });
      return;
    }
    importBusy = true;
    importConfirmBtn.disabled = true;
    importConfirmBtn.setAttribute('aria-busy', 'true');
    importConfirmBtn.textContent = '导入中…';
    try {
      const memory = await backupMemory();
      const r = memory.importBackup(target.text, { mode });
      const added = r?.added ?? 0;
      const skipped = r?.skipped ?? 0;
      const tombstoned = r?.tombstoned ?? 0;
      const rejected = r?.rejected ?? 0;
      const nearMarked = r?.govern?.near_dup_marked ?? 0;
      // 导入结果明说裁剪（R8 arch P2）：引擎结果若带 trimmed/
      // exportTrimmed 以它为准，否则用确认绑定的预览计数（同一份备份）。
      const soulTx = r?.soul
        ? `形象人设 soul 已恢复（自定义形象 ${r.soul.custom_personas} 个`
          + `${r.soul.added_personas ? `，新增 ${r.soul.added_personas} 个` : ''}`
          + `、人设文本 ${r.soul.persona_texts} 份、图片 ${r.soul.images} 张）。`
        : r?.soul_error
          ? `但形象人设 soul 没恢复成：${r.soul_error} 记忆已导入不用重导，`
            + '处理好存储空间后重新导入这份备份补 soul 即可。'
          : r?.soul_skipped
            ? '这份备份含 soul 但本机存储不可用，形象人设没恢复；重启 App 后重新导入补上。'
            : '';
      const resultTrimmed = trimmedSentence({
        trimmed: typeof r?.trimmed === 'number' ? r.trimmed : target.preview.trimmed,
        exportTrimmed: r?.exportTrimmed || target.preview.exportTrimmed,
      }, 'import');
      if (pendingImport === target) {
        pendingImport = null;
        renderImportPreview();
        pasteText.value = '';
      }
      setStatus(backupStatus, {
        kind: r?.soul_error || r?.soul_skipped ? 'warn' : 'ok',
        title: r?.soul_error || r?.soul_skipped
          ? '记忆已导入，形象人设没恢复'
          : mode === 'merge' ? '合并导入完成' : '替换导入完成',
        detail: mode === 'merge'
          ? `新增/更新 ${added} 条，跳过 ${skipped} 条（重复、已被忘掉或无效），已忘掉记录 ${tombstoned} 条生效，拒绝 ${rejected} 条异常条目。${nearMarked ? `另有 ${nearMarked} 条和已记住的太像，已放成待你确认。` : ''}去记忆页能看到导入的记忆。${soulTx}${resultTrimmed}`
          : `记忆库已替换为备份内容：共 ${added} 条，已忘掉记录 ${tombstoned} 条，跳过 ${skipped} 条无效，拒绝 ${rejected} 条异常条目。原有记忆已被替换。${soulTx}${resultTrimmed}`,
      });
      if (typeof getProps().onBackupImported === 'function') getProps().onBackupImported();
      onImported?.();
    } catch (e) {
      const msg = String(e?.message || e || '');
      const detail = backupErrorTx(msg, '没有导入，现有记忆没动。',
        /JSON|格式|结构|kind|schema|payload/.test(msg)
          ? '这不是本 App 导出的记忆备份文件，没有导入，现有记忆没动。'
          : '导入没完成，请重试；不确定现有记忆状态时，先导出一份当前备份再试。');
      setStatus(backupStatus, {
        kind: 'error', title: '导入没成功', detail,
        techDetail: msg && !detail.includes(msg) ? msg : '',
      });
    } finally {
      importBusy = false;
      importConfirmBtn.disabled = false;
      importConfirmBtn.removeAttribute('aria-busy');
      renderImportPreview(); // 恢复确认钮文案（成功时预览已清、保持 hidden）
    }
  }, { signal });
  return { box: backupBox };
}
