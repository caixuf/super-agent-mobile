// avatar-picker — 形象选择页 / 我的头像页（v1.1 线 A）
// mode='assistant'：四预设形象墙 + 上传方裁 + AI 生成（线 B
//   image-gen，费用明示确认后才生成）+ 生成图集 + 亲密程度 +
//   恢复默认。选好后经 modules/avatar.js 单源同步全 App。
// mode='user'：昵称 + 渐变字预设头像 + 上传 + AI 生成 + 恢复默认。
// 去面板化（用户口径）：沉浸式大预览 + 形象图墙 + 列表行 +
// 发丝分隔线，零卡片堆叠；暧昧靠光晕色温，不露骨。
// props: { mode, theme, onBack(), onGoto(route), llm?, store?,
//          deps?: { generateAvatarImages, estimateAvatarSetCost,
//                   imageGenCapability, fileToSquareDataUrl } }
// deps 为测试缝；生产缺省走线 B 真实现与 avatar 单例。
import { el, iconEl } from './primitives.js';
import {
  avatarStore, ASSISTANT_PRESETS, USER_AVATAR_PRESETS, userPresetSrc,
  fileToSquareDataUrl as defaultFileToSquare, imageToSquareDataUrl,
  MAX_IMAGE_DATA_URL,
} from '../modules/avatar.js';
import {
  generateAvatarImages as defaultGenerate,
  estimateAvatarSetCost as defaultEstimate,
  imageGenCapability as defaultCapability,
} from '../modules/image-gen.js';
import { mountAvatarStage } from './avatar-stage.js';

const GEN_COUNTS = [2, 4];

export function mountAvatarPicker(root, props = {}) {
  const mode = props.mode === 'user' ? 'user' : 'assistant';
  const store = props.store || avatarStore;
  const deps = {
    generate: props.deps?.generateAvatarImages || defaultGenerate,
    estimate: props.deps?.estimateAvatarSetCost || props.deps?.estimateCost || defaultEstimate,
    capability: props.deps?.imageGenCapability || defaultCapability,
    fileToSquare: props.deps?.fileToSquareDataUrl || defaultFileToSquare,
    imageToSquare: props.deps?.imageToSquareDataUrl || imageToSquareDataUrl,
  };
  let theme = props.theme === 'nova' ? 'nova' : 'xiaotao';
  let destroyed = false;
  let generating = false;
  let genCount = 2;
  let confirmArmed = false;

  root.classList.add('avatar-picker');
  root.replaceChildren();

  // ---------- 头部 ----------
  const head = el('div', 'avatar-picker__head');
  const backBtn = el('button', 'avatar-picker__back m-press-icon');
  backBtn.type = 'button';
  backBtn.setAttribute('aria-label', '返回我的');
  backBtn.append(iconEl('arrow-left'));
  backBtn.addEventListener('click', () => {
    if (typeof props.onBack === 'function') props.onBack();
    else if (typeof props.onGoto === 'function') props.onGoto('me');
  });
  head.append(backBtn, el('h1', 'avatar-picker__title',
    mode === 'user' ? '我的头像' : '换个形象'));
  root.append(head);

  // ---------- 沉浸预览 ----------
  const preview = el('section', 'avatar-picker__preview');
  const stageWrap = el('div', 'avatar-picker__stage');
  const previewImg = el('img', 'avatar-picker__preview-img');
  previewImg.alt = '';
  const previewName = el('p', 'avatar-picker__preview-name');
  const previewTag = el('p', 'avatar-picker__preview-tag');
  preview.append(stageWrap, previewName, previewTag);
  root.append(preview);
  let stageHandle = null;
  if (mode === 'assistant') {
    try {
      stageHandle = mountAvatarStage(stageWrap, {
        src: store.currentAssistant().src, state: 'idle', animate: true, alt: '',
      });
    } catch (e) {
      console.error('[avatar-picker] stage 装配失败，回落静态图', e);
      stageWrap.append(previewImg);
    }
  } else {
    stageWrap.append(previewImg);
  }

  const status = el('p', 'avatar-picker__status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const say = (msg, kind = '') => {
    status.textContent = msg || '';
    status.dataset.kind = kind;
    status.hidden = !msg;
  };
  say('');

  // ---------- 列表行骨架（去面板化） ----------
  function sectionTitle(text) {
    return el('h2', 'avatar-picker__section', text);
  }
  function actionRow(icon, title, sub, onClick) {
    const b = el('button', 'avatar-picker__row m-press-soft');
    b.type = 'button';
    const tx = el('span', 'avatar-picker__row-tx');
    tx.append(el('b', '', title), el('small', '', sub));
    b.append(iconEl(icon, { className: 'avatar-picker__row-ic' }), tx,
      iconEl('chevron-right', { className: 'avatar-picker__chev' }));
    b.addEventListener('click', onClick);
    return b;
  }

  // ---------- 上传（共用） ----------
  const fileInput = el('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*';
  fileInput.hidden = true;
  fileInput.setAttribute('aria-label', mode === 'user' ? '上传头像图片' : '上传形象图片');
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    say('正在裁切压缩…', 'busy');
    try {
      const src = await deps.fileToSquare(file);
      if (mode === 'user') store.setUserCustom(src);
      else store.setCustom(src);
      say(mode === 'user' ? '头像已换好，聊天里同步了' : '形象已换好，全 App 同步了', 'ok');
    } catch (e) {
      say(e?.message || '图片没处理成，换一张试试', 'error');
    }
  });
  root.append(fileInput);

  // ---------- AI 生成区（共用，费用确认后才调用线 B） ----------
  const genSection = el('section', 'avatar-picker__gen');
  genSection.hidden = true;
  const promptInput = el('textarea', 'avatar-picker__prompt');
  promptInput.rows = 3;
  promptInput.maxLength = 300;
  promptInput.setAttribute('aria-label', '生成提示词');
  const countRow = el('div', 'avatar-picker__counts');
  countRow.setAttribute('role', 'radiogroup');
  countRow.setAttribute('aria-label', '生成张数');
  const countBtns = GEN_COUNTS.map(n => {
    const b = el('button', 'avatar-picker__count', `${n} 张`);
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.dataset.count = String(n);
    b.addEventListener('click', () => { genCount = n; confirmArmed = false; paintGen(); });
    countRow.append(b);
    return b;
  });
  const refLabel = el('label', 'avatar-picker__ref');
  const refCheck = el('input');
  refCheck.type = 'checkbox';
  refLabel.append(refCheck, el('span', '', '用当前形象作参考（保持长相一致）'));
  const feeLine = el('p', 'avatar-picker__fee');
  const genBtn = el('button', 'avatar-picker__gen-btn m-press');
  genBtn.type = 'button';
  const confirmRow = el('div', 'avatar-picker__confirm');
  confirmRow.hidden = true;
  const confirmTx = el('p', 'avatar-picker__confirm-tx');
  const confirmYes = el('button', 'avatar-picker__confirm-yes m-press', '确认生成');
  confirmYes.type = 'button';
  const confirmNo = el('button', 'avatar-picker__confirm-no m-press-soft', '取消');
  confirmNo.type = 'button';
  confirmRow.append(confirmTx, confirmYes, confirmNo);
  genSection.append(promptInput, countRow,
    ...(mode === 'assistant' ? [refLabel] : []), feeLine, genBtn, confirmRow);

  function imageGenCfg() {
    const llm = props.llm;
    const cfg = { ...(llm?.cfg || {}) };
    if (llm && typeof llm.privateMode === 'boolean') cfg.privateMode = llm.privateMode;
    return cfg;
  }
  function capability() {
    try { return deps.capability(imageGenCfg()); }
    catch { return { supported: false, reason: '生图能力判定失败，可改用上传。' }; }
  }
  function feeText() {
    const cap = capability();
    if (!cap.supported) return cap.reason || '当前供应商不支持生图，可改用上传。';
    const cost = deps.estimate(genCount);
    const costTx = Number.isFinite(cost) ? `约 ¥${cost}` : '按供应商计费';
    return `用你已配置的供应商图像模型生成 ${genCount} 张，${costTx}（1K），图片只存手机本地。`;
  }
  function paintGen() {
    for (const b of countBtns) {
      const on = Number(b.dataset.count) === genCount;
      b.setAttribute('aria-checked', String(on));
      b.dataset.on = String(on);
    }
    feeLine.textContent = feeText();
    genBtn.textContent = generating ? '生成中…（可能要等一会儿）'
      : confirmArmed ? '已确认费用，点下方生成' : '生成形象';
    genBtn.disabled = generating || !capability().supported;
    confirmRow.hidden = !confirmArmed || generating;
    if (confirmArmed) {
      confirmTx.textContent = `${feeText()}确认后立即调用并计费，生成失败以供应商实际扣费为准。`;
    }
  }
  genBtn.addEventListener('click', () => {
    if (generating) return;
    if (!promptInput.value.trim()) { say('先写一句想要的样子', 'error'); promptInput.focus(); return; }
    confirmArmed = true; // 费用明示确认后才生成（第一步只亮确认条）
    paintGen();
    confirmYes.focus({ preventScroll: true });
  });
  confirmNo.addEventListener('click', () => { confirmArmed = false; paintGen(); });

  async function compressGenerated(dataUrl) {
    if (typeof dataUrl !== 'string' || !dataUrl) return '';
    if (dataUrl.length <= MAX_IMAGE_DATA_URL && /^data:image\//.test(dataUrl)) {
      // 已够小也方裁一遍保头像构图；裁切失败用原图（不丢付费图）
      try { return await deps.imageToSquare(dataUrl); } catch { return dataUrl; }
    }
    return deps.imageToSquare(dataUrl);
  }

  confirmYes.addEventListener('click', async () => {
    if (generating) return;
    generating = true;
    confirmArmed = false;
    paintGen();
    say('正在生成，图片回来后自动存进图集…', 'busy');
    try {
      const prompt = promptInput.value.trim();
      const referenceImages = mode === 'assistant' && refCheck.checked
        ? [store.currentAssistant().src].filter(s => /^data:image\//.test(s))
        : [];
      const result = await deps.generate({
        cfg: imageGenCfg(), prompt, referenceImages, count: genCount,
      });
      const images = Array.isArray(result) ? result
        : Array.isArray(result?.images) ? result.images : [];
      const srcs = [];
      for (const img of images) {
        const raw = typeof img === 'string' ? img : img?.dataUrl || img?.src || img?.url || '';
        if (raw) srcs.push(await compressGenerated(raw));
      }
      if (!srcs.length) throw new Error('供应商没返回图片，没存上任何图');
      if (mode === 'user') {
        store.setUserGenerated(srcs[0]);
        say(`头像已生成并换好${result?.costCny ? `（约 ¥${result.costCny}）` : ''}`, 'ok');
      } else {
        store.addGenerated(srcs, { prompt, select: false });
        say(`生成了 ${srcs.length} 张，已存进图集，点一张启用${result?.costCny ? `（约 ¥${result.costCny}）` : ''}`, 'ok');
      }
    } catch (e) {
      say(e?.message || '生成失败，可改用上传', 'error');
    } finally {
      generating = false;
      if (!destroyed) paintGen();
    }
  });

  // ---------- 助理模式主体 ----------
  const presetBtns = new Map();
  let generatedWrap = null;
  let intimacyBtns = new Map();
  if (mode === 'assistant') {
    root.append(sectionTitle('预设形象'));
    const grid = el('div', 'avatar-picker__grid');
    grid.setAttribute('role', 'radiogroup');
    grid.setAttribute('aria-label', '选择预设形象');
    for (const preset of ASSISTANT_PRESETS) {
      const b = el('button', 'avatar-picker__tile m-press-soft');
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.dataset.preset = preset.id;
      const img = el('img', 'avatar-picker__tile-img');
      img.src = preset.heroSrc;
      img.alt = '';
      img.loading = 'lazy';
      const check = el('span', 'avatar-picker__tile-mark');
      check.append(iconEl('check'));
      b.append(img, check,
        el('span', 'avatar-picker__tile-name', preset.name),
        el('small', 'avatar-picker__tile-tag', preset.tag));
      b.addEventListener('click', () => {
        try {
          store.setPreset(preset.id);
          promptInput.value = preset.genPrompt;
          say(`已换成${preset.name}，人设语气同步切换`, 'ok');
        } catch (e) { say(e?.message || '没换成', 'error'); }
      });
      presetBtns.set(preset.id, b);
      grid.append(b);
    }
    root.append(grid);
    root.append(el('p', 'avatar-picker__hint',
      '选好后首页、聊天头像、抽屉全 App 同步；人设语气随形象切换。上传/生成的图只换长相，名字与人设跟随当前预设。'));

    generatedWrap = el('div', 'avatar-picker__generated');
    root.append(generatedWrap);

    // 亲密程度（D 线契约 sa_intimacy_mode，默认普通助理）
    root.append(sectionTitle('相处模式'));
    const seg = el('div', 'avatar-picker__modes');
    seg.setAttribute('role', 'radiogroup');
    seg.setAttribute('aria-label', '亲密程度');
    for (const [value, label, sub] of [
      ['assistant', '普通助理', '专业可靠'],
      ['companion', '暧昧陪伴', '亲近撩人，有分寸'],
    ]) {
      const b = el('button', 'avatar-picker__mode-btn m-press-soft');
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.dataset.intimacy = value;
      b.append(el('b', '', label), el('small', '', sub));
      b.addEventListener('click', () => {
        try {
          store.setIntimacy(value);
          say(value === 'companion' ? '暧昧陪伴已开，语气会更亲近' : '已切回普通助理', 'ok');
        } catch (e) { say(e?.message || '没切成', 'error'); }
      });
      intimacyBtns.set(value, b);
      seg.append(b);
    }
    root.append(seg);
  }

  // ---------- 用户模式主体 ----------
  let nameInput = null;
  const userPresetBtns = new Map();
  if (mode === 'user') {
    root.append(sectionTitle('昵称'));
    const nameRow = el('div', 'avatar-picker__namebar');
    nameInput = el('input', 'avatar-picker__name-input');
    nameInput.type = 'text';
    nameInput.maxLength = 24;
    nameInput.placeholder = '她怎么称呼你';
    nameInput.setAttribute('aria-label', '昵称');
    nameInput.value = store.getState().userName || '';
    const nameSave = el('button', 'avatar-picker__name-save m-press', '保存');
    nameSave.type = 'button';
    const saveName = () => {
      try {
        store.setUserName(nameInput.value);
        say(nameInput.value.trim() ? '昵称已保存，她会这样称呼你' : '昵称已清空', 'ok');
      } catch (e) { say(e?.message || '昵称没存上', 'error'); }
    };
    nameSave.addEventListener('click', saveName);
    nameInput.addEventListener('keydown', e => { if (e.key === 'Enter') saveName(); });
    nameRow.append(nameInput, nameSave);
    root.append(nameRow);

    root.append(sectionTitle('预设头像'));
    const rail = el('div', 'avatar-picker__user-rail');
    rail.setAttribute('role', 'radiogroup');
    rail.setAttribute('aria-label', '选择预设头像');
    for (const preset of USER_AVATAR_PRESETS) {
      const b = el('button', 'avatar-picker__user-tile m-press-soft');
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.dataset.userPreset = preset.id;
      b.setAttribute('aria-label', preset.label);
      const img = el('img', 'avatar-picker__user-img');
      img.alt = '';
      b.append(img, el('small', '', preset.label));
      b.addEventListener('click', () => {
        try { store.setUserPreset(preset.id); say('头像已换好，聊天里同步了', 'ok'); }
        catch (e) { say(e?.message || '没换成', 'error'); }
      });
      userPresetBtns.set(preset.id, { btn: b, img });
      rail.append(b);
    }
    root.append(rail);
  }

  // ---------- 动作列表行 ----------
  const rows = el('nav', 'avatar-picker__rows');
  rows.setAttribute('aria-label', mode === 'user' ? '头像操作' : '形象操作');
  rows.append(
    actionRow('image', '上传图片', '方裁压缩后只存手机本地', () => fileInput.click()),
    actionRow('sparkles', 'AI 生成专属形象', '用你的模型 API，费用确认后才生成', () => {
      genSection.hidden = !genSection.hidden;
      if (!genSection.hidden) {
        if (!promptInput.value.trim()) {
          promptInput.value = mode === 'user'
            ? '简洁高级的个人头像，半身像，干净背景，3D 渲染质感'
            : store.currentAssistant().genPrompt;
        }
        paintGen();
        promptInput.focus({ preventScroll: true });
      }
    }),
    actionRow('undo', '恢复默认', mode === 'user' ? '昵称与头像回到默认' : '回到主题默认形象', () => {
      try {
        if (mode === 'user') { store.resetUser(); nameInput.value = ''; }
        else store.resetAssistant(theme === 'nova' ? 'lanjie' : 'xiaotao');
        say('已恢复默认', 'ok');
      } catch (e) { say(e?.message || '没恢复成', 'error'); }
    }),
  );
  root.append(rows, genSection, status);

  // ---------- 绘制（订阅单源，输入框内容不被重建冲掉） ----------
  function paint() {
    if (destroyed) return;
    const state = store.getState();
    if (mode === 'assistant') {
      const a = store.currentAssistant();
      if (stageHandle) stageHandle.update({ src: a.src, state: 'idle' });
      else if (previewImg.getAttribute('src') !== a.src) previewImg.src = a.src;
      previewName.textContent = a.name;
      previewTag.textContent = a.kind === 'preset' ? a.tag
        : a.kind === 'custom' ? `${a.tag} · 自定义图` : `${a.tag} · AI 生成图`;
      for (const [id, b] of presetBtns) {
        const on = state.assistantKind === 'preset' && state.presetId === id;
        b.setAttribute('aria-checked', String(on));
        b.dataset.on = String(on);
      }
      // 生成图集
      generatedWrap.replaceChildren();
      if (state.generated.length) {
        generatedWrap.append(sectionTitle('我的生成图'));
        const grid = el('div', 'avatar-picker__grid avatar-picker__grid--gen');
        for (const g of [...state.generated].reverse()) {
          const cell = el('div', 'avatar-picker__gen-cell');
          const b = el('button', 'avatar-picker__tile m-press-soft');
          b.type = 'button';
          b.dataset.generated = g.id;
          const on = state.assistantKind === 'generated' && state.generatedId === g.id;
          b.dataset.on = String(on);
          b.setAttribute('aria-label', on ? '当前生成形象' : '启用这张生成形象');
          const img = el('img', 'avatar-picker__tile-img');
          img.src = g.src;
          img.alt = '';
          img.loading = 'lazy';
          const check = el('span', 'avatar-picker__tile-mark');
          check.append(iconEl('check'));
          b.append(img, check, el('span', 'avatar-picker__tile-name', on ? '使用中' : '点选启用'));
          b.addEventListener('click', () => {
            try { store.selectGenerated(g.id); say('已启用这张生成形象', 'ok'); }
            catch (e) { say(e?.message || '没启用成', 'error'); }
          });
          const del = el('button', 'avatar-picker__gen-del m-press-icon');
          del.type = 'button';
          del.setAttribute('aria-label', '删除这张生成图');
          del.append(iconEl('trash'));
          del.addEventListener('click', () => {
            try { store.removeGenerated(g.id); say('已删除这张生成图', 'ok'); }
            catch (e) { say(e?.message || '没删掉', 'error'); }
          });
          cell.append(b, del);
          grid.append(cell);
        }
        generatedWrap.append(grid);
      }
      const intimacy = store.getIntimacy();
      for (const [value, b] of intimacyBtns) {
        const on = intimacy === value;
        b.setAttribute('aria-checked', String(on));
        b.dataset.on = String(on);
      }
    } else {
      const u = store.currentUser();
      if (previewImg.getAttribute('src') !== u.src) previewImg.src = u.src;
      previewName.textContent = u.name;
      previewTag.textContent = u.kind === 'preset' ? '预设头像'
        : u.kind === 'custom' ? '上传头像' : 'AI 生成头像';
      for (const [id, { btn, img }] of userPresetBtns) {
        const on = state.userKind === 'preset' && state.userPresetId === id;
        btn.setAttribute('aria-checked', String(on));
        btn.dataset.on = String(on);
        const src = userPresetSrc(id, u.name);
        if (img.getAttribute('src') !== src) img.src = src;
      }
    }
    if (!genSection.hidden) paintGen();
  }
  const unsubscribe = store.subscribe(paint);
  paint();

  return {
    update(next = {}) {
      if (destroyed) return;
      if (next.theme) theme = next.theme === 'nova' ? 'nova' : 'xiaotao';
      if (next.llm) props.llm = next.llm;
      paint();
    },
    destroy() {
      destroyed = true;
      unsubscribe();
      stageHandle?.destroy?.();
      root.replaceChildren();
      root.classList.remove('avatar-picker');
    },
  };
}
