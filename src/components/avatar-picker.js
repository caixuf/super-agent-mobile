// avatar-picker — 形象选择页 / 我的头像页（v1.1 线 A）
// mode='assistant'：预设形象墙 + 上传方裁 + AI 生成（线 B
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
import { createProactive, formatProactiveLedger } from '../modules/proactive.js';
import { createGreeting, formatGreetingLedger, readTtsMode } from '../modules/greeting.js';
import { loadJealousy, saveJealousy } from '../modules/chat-threads.js';
import { composeIdentityPrompt } from '../modules/identity-anchor.js';
import { applyImagePreset } from '../modules/image-preset.js';
import { customPersonaStore } from '../modules/custom-persona.js';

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
        videoSrc: store.currentAssistant().liveSrc || '',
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
    const cost = deps.estimate(genCount, imageGenCfg());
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
      const referenceImages = mode === 'assistant' && refCheck.checked
        ? [store.currentAssistant().src].filter(s => /^data:image\//.test(s))
        : [];
      // 形象固定化：勾了参考当前形象就前置身份子句（有参考图
      // 强约束、无参考图描述锚定），防生成新形象时脸漂移。
      // 内置生图预设：助理形象手写 prompt 没指定服装默认补
      // 最 sao 档，指定了以用户为准；用户头像不套造型预设。
      const prompt = mode === 'assistant'
        ? applyImagePreset(refCheck.checked
          ? composeIdentityPrompt(store.currentAssistant().presetId,
            promptInput.value.trim(),
            { hasReference: referenceImages.length > 0 })
          : promptInput.value.trim())
        : promptInput.value.trim();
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

  // ---------- 照片生成专属形象（v1.1 追加口径，assistant 专属） ----------
  // 同意硬闸三层：①未勾选同意，上传/生成按钮禁用；②点击生成时
  // 代码复查勾选；③store.setPhotoSource 无 consent:true 拒绝入账。
  // 不提供绕过入口。原图与生成图只存手机本地；生成那一刻照片作
  // 参考图发给用户自己配置的模型供应商（edits），文案明说。
  // 生成图 origin='photo' 标注 AI 生成，可一键彻底删除（原图+生成图）。
  // 多状态一套：idle/thinking/speaking/happy。逐状态单独调用、
  // 每状态 n=1——旧法一条提示词写「四种状态各一张」+ 一次 n=4，
  // 模型把四状态理解成同一画面内容，实测每张都是双人拼图。
  // 拆开后每条提示词只描述一种状态，并明说单人/不拼图。
  // 总张数仍 4、按张计费，费用不变。
  const PHOTO_GEN_STATES = [
    { id: 'idle', label: '待机微笑', prompt: '待机状态，神情放松，轻轻微笑' },
    { id: 'thinking', label: '思考', prompt: '思考状态，表情若有所思' },
    { id: 'speaking', label: '说话', prompt: '说话状态，嘴唇自然微张，像在亲切交谈' },
    { id: 'happy', label: '开心', prompt: '开心状态，笑容灿烂，眼睛弯起' },
  ];
  const PHOTO_GEN_COUNT = PHOTO_GEN_STATES.length;
  let photoGenerating = false;
  let photoConfirmArmed = false;
  let photoDeleteArmed = false;
  const photoSection = el('section', 'avatar-picker__gen avatar-picker__photo');
  photoSection.hidden = true;
  const photoIntro = el('p', 'avatar-picker__photo-intro',
    '上传一张照片，生成只属于你的专属助理形象：多状态图（待机/思考/说话/开心）'
    + ' + 活形象动效，生成图会标注「AI 生成」。原图与生成图只存手机本地，'
    + '不上传我们的服务器；生成时照片会作为参考图发给你自己配置的模型供应商。'
    + '随时可一键彻底删除原图与生成图。');
  const consentLabel = el('label', 'avatar-picker__consent');
  const consentCheck = el('input');
  consentCheck.type = 'checkbox';
  consentCheck.setAttribute('aria-label', '肖像同意确认');
  consentLabel.append(consentCheck, el('span', '',
    '我确认：照片里的人是我本人，或我已获得肖像本人的明确同意，'
    + '同意用这张照片生成 AI 形象。未经本人同意，请不要上传他人的照片。'));
  const photoPreview = el('img', 'avatar-picker__photo-preview');
  photoPreview.alt = '已上传的照片原图（只存本地）';
  photoPreview.hidden = true;
  const photoFileInput = el('input');
  photoFileInput.type = 'file';
  photoFileInput.accept = 'image/*';
  photoFileInput.hidden = true;
  photoFileInput.setAttribute('aria-label', '上传照片生成形象');
  const photoUploadBtn = el('button', 'avatar-picker__photo-btn m-press-soft', '上传照片');
  photoUploadBtn.type = 'button';
  const photoPrompt = el('textarea', 'avatar-picker__prompt');
  photoPrompt.rows = 2;
  photoPrompt.maxLength = 300;
  photoPrompt.value = '保持参考照片人物的长相与气质，生成精致的助理形象半身像，'
    + '成年女性，正面看镜头，干净背景，柔和光线，3D 渲染质感';
  photoPrompt.setAttribute('aria-label', '照片生成风格描述');
  const photoFee = el('p', 'avatar-picker__fee');
  const photoGenBtn = el('button', 'avatar-picker__gen-btn m-press',
    `生成多状态形象（${PHOTO_GEN_COUNT} 张）`);
  photoGenBtn.type = 'button';
  const photoConfirmRow = el('div', 'avatar-picker__confirm');
  photoConfirmRow.hidden = true;
  const photoConfirmTx = el('p', 'avatar-picker__confirm-tx');
  const photoConfirmYes = el('button', 'avatar-picker__confirm-yes m-press', '确认生成');
  photoConfirmYes.type = 'button';
  const photoConfirmNo = el('button', 'avatar-picker__confirm-no m-press-soft', '取消');
  photoConfirmNo.type = 'button';
  photoConfirmRow.append(photoConfirmTx, photoConfirmYes, photoConfirmNo);
  const photoDeleteBtn = el('button', 'avatar-picker__photo-del m-press-soft',
    '一键彻底删除（原图 + 生成图）');
  photoDeleteBtn.type = 'button';
  photoDeleteBtn.hidden = true;
  photoSection.append(photoIntro, consentLabel, photoPreview, photoFileInput,
    photoUploadBtn, photoPrompt, photoFee, photoGenBtn, photoConfirmRow,
    photoDeleteBtn);

  function paintPhoto() {
    if (mode !== 'assistant') return;
    const photo = store.photoSource();
    const hasPhotoGen = store.getState().generated.some(g => g.origin === 'photo');
    if (photo && !consentCheck.checked && photo.consentAt) consentCheck.checked = true;
    const consented = consentCheck.checked;
    photoPreview.hidden = !photo;
    if (photo && photoPreview.getAttribute('src') !== photo.src) photoPreview.src = photo.src;
    photoUploadBtn.disabled = !consented || photoGenerating;
    photoUploadBtn.textContent = !consented ? '先勾选上方同意确认'
      : photo ? '换一张照片' : '上传照片';
    const cap = capability();
    const cost = deps.estimate(PHOTO_GEN_COUNT, imageGenCfg());
    photoFee.textContent = !cap.supported
      ? (cap.reason || '当前供应商不支持生图，可改用上传。')
      : `用你已配置的供应商图像模型生成 ${PHOTO_GEN_COUNT} 张多状态图`
        + '（四种状态逐张单独调用、每张只画一个状态），'
        + `${Number.isFinite(cost) ? `约 ¥${cost}` : '按供应商计费'}（1K，`
        + '总费用与一次生成 4 张相同，不多收费），'
        + '照片只在生成时作为参考图发给该供应商，图片只存手机本地。';
    photoGenBtn.disabled = !consented || !photo || photoGenerating || !cap.supported;
    photoGenBtn.textContent = photoGenerating ? '生成中…（可能要等一会儿）'
      : !consented ? '勾选同意确认后才能生成'
        : !photo ? '先上传照片再生成'
          : `生成多状态形象（${PHOTO_GEN_COUNT} 张）`;
    photoConfirmRow.hidden = !photoConfirmArmed || photoGenerating;
    if (photoConfirmArmed) {
      photoConfirmTx.textContent = `${photoFee.textContent}确认后立即调用并计费，`
        + '生成失败以供应商实际扣费为准。';
    }
    photoDeleteBtn.hidden = !(photo || hasPhotoGen);
    photoDeleteBtn.textContent = photoDeleteArmed
      ? '再点一次确认彻底删除（不可恢复）' : '一键彻底删除（原图 + 生成图）';
  }
  consentCheck.addEventListener('change', () => {
    photoConfirmArmed = false;
    paintPhoto();
  });
  photoUploadBtn.addEventListener('click', () => {
    if (!consentCheck.checked) { say('先勾选肖像同意确认，才能上传照片', 'error'); return; }
    photoFileInput.click();
  });
  photoFileInput.addEventListener('change', async () => {
    const file = photoFileInput.files?.[0];
    photoFileInput.value = '';
    if (!file) return;
    if (!consentCheck.checked) { say('未勾选肖像同意确认，照片没有保存', 'error'); return; }
    say('正在裁切压缩照片…', 'busy');
    try {
      const src = await deps.fileToSquare(file);
      store.setPhotoSource(src, { consent: consentCheck.checked === true });
      say('照片已存手机本地，点生成多状态形象', 'ok');
    } catch (e) {
      say(e?.message || '照片没处理成，换一张试试', 'error');
    }
    paintPhoto();
  });
  photoGenBtn.addEventListener('click', () => {
    if (photoGenerating) return;
    if (!consentCheck.checked) { say('须先勾选肖像同意确认，才能生成', 'error'); return; }
    if (!store.photoSource()) { say('先上传照片再生成', 'error'); return; }
    photoConfirmArmed = true; // 费用明示确认后才生成
    paintPhoto();
    photoConfirmYes.focus({ preventScroll: true });
  });
  photoConfirmNo.addEventListener('click', () => { photoConfirmArmed = false; paintPhoto(); });
  photoConfirmYes.addEventListener('click', async () => {
    if (photoGenerating) return;
    // 硬闸复查：确认生成瞬间再验同意与原图，不靠按钮禁用态
    if (!consentCheck.checked) {
      photoConfirmArmed = false; paintPhoto();
      say('未勾选肖像同意确认，已取消生成', 'error');
      return;
    }
    const photo = store.photoSource();
    if (!photo) { say('照片原图不在了，先重新上传', 'error'); return; }
    photoGenerating = true;
    photoConfirmArmed = false;
    paintPhoto();
    try {
      const basePrompt = photoPrompt.value.trim();
      const srcs = [];
      let totalCost = 0;
      let failedState = null;
      let failure = null;
      // 逐状态单独调用、每状态 n=1（防拼图，见 PHOTO_GEN_STATES）。
      // 顺序调用：某个状态失败就停，不再继续扣后面的费；已生成
      // 的是付过费的图，必须保存，不能整批丢弃。
      for (const [i, state] of PHOTO_GEN_STATES.entries()) {
        say(`正在按照片逐张生成多状态形象：第 ${i + 1}/${PHOTO_GEN_COUNT} 张`
          + `（${state.label}），图片回来后自动存进图集…`, 'busy');
        try {
          const prompt = `${basePrompt}。本次只生成一张图，只表现这一种状态：`
            + `${state.prompt}。画面中只有一个人，不要拼图/分屏/多格，`
            + '不要出现第二个人，也不要出现同一人物的多个分身';
          // eslint-disable-next-line no-await-in-loop
          const result = await deps.generate({
            cfg: imageGenCfg(), prompt,
            referenceImages: [photo.src], count: 1,
          });
          const images = Array.isArray(result) ? result
            : Array.isArray(result?.images) ? result.images : [];
          const img = images[0];
          const raw = typeof img === 'string' ? img
            : img?.dataUrl || img?.src || img?.url || '';
          if (!raw) throw new Error('供应商没返回图片');
          // eslint-disable-next-line no-await-in-loop
          const src = await compressGenerated(raw);
          if (!src) throw new Error('生成的图片没处理成');
          srcs.push(src);
          totalCost += Number.isFinite(result?.costCny)
            ? result.costCny : (deps.estimate(1, imageGenCfg()) || 0);
        } catch (e) {
          failedState = state;
          failure = e;
          break;
        }
      }
      totalCost = Math.round(totalCost * 1000) / 1000;
      if (!srcs.length) {
        throw failure || new Error('供应商没返回图片，没存上任何图');
      }
      store.addGenerated(srcs, { prompt: basePrompt, select: true, origin: 'photo' });
      if (failure) {
        say(`已生成 ${srcs.length}/${PHOTO_GEN_COUNT} 张并保存启用（AI 生成），`
          + `「${failedState.label}」没生成成：${failure?.message || '生成失败'}。`
          + '已停下、后面的状态没有继续调用计费，可稍后重新生成补齐'
          + `${totalCost ? `，本次约 ¥${totalCost}` : ''}`, 'error');
      } else {
        say(`已生成 ${srcs.length} 张专属形象并启用（AI 生成，活形象动效已开）`
          + `${totalCost ? `，约 ¥${totalCost}` : ''}`, 'ok');
      }
    } catch (e) {
      say(e?.message || '生成失败，照片原图还在本地，可重试或彻底删除', 'error');
    } finally {
      photoGenerating = false;
      if (!destroyed) paintPhoto();
    }
  });
  photoDeleteBtn.addEventListener('click', () => {
    if (!photoDeleteArmed) { photoDeleteArmed = true; paintPhoto(); return; }
    photoDeleteArmed = false;
    try {
      const r = store.clearPhotoGen();
      consentCheck.checked = false;
      say(`已彻底删除：原图${r.removedPhoto ? ' 1 张' : '无'}、生成图 ${r.removedGenerated} 张，本地不再保留`, 'ok');
    } catch (e) { say(e?.message || '没删掉', 'error'); }
    paintPhoto();
  });


  // ---------- 助理模式主体 ----------
  const presetBtns = new Map();
  let generatedWrap = null;
  let intimacyBtns = new Map();
  let personaInputEl = null; // 自定义人设输入框（按 bot 分账，切 bot 换她的那份）
  let personaForId = '';
  if (mode === 'assistant') {
    // 未读主动角标数据源（proactive 未读账，读后清归装配层进聊天时）
    const careEarly = props.proactive || createProactive();
    let unreadByBot = {};
    try { unreadByBot = careEarly.unreadCounts().byBot; } catch { unreadByBot = {}; }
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
      const unread = unreadByBot[preset.id] || 0;
      if (unread > 0) {
        const badge = el('i', 'avatar-picker__tile-badge', unread > 99 ? '99+' : String(unread));
        badge.setAttribute('aria-hidden', 'true');
        b.append(badge);
        b.setAttribute('aria-label', `${preset.name}，她主动找了你 ${unread} 次还没看`);
      }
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

    // 主动关怀（P0-③）：默认关，用户主动开；分信号可关；
    // 深夜 23:00–07:00 静默、每天最多 3 条、间隔至少 2 小时（proactive 闸门）。
    root.append(sectionTitle('主动惦记'));
    const care = careEarly;
    const careRows = el('div', 'avatar-picker__care');
    const careToggle = (label, sub, get, set) => {
      const row = el('button', 'avatar-picker__care-row m-press-soft');
      row.type = 'button';
      row.setAttribute('role', 'switch');
      const paint = () => row.setAttribute('aria-checked', get() ? 'true' : 'false');
      row.append(el('span', 'avatar-picker__care-text',
        ''), el('span', 'avatar-picker__care-switch'));
      row.firstChild.append(el('b', '', label), el('small', '', sub));
      row.addEventListener('click', async () => { await set(!get()); paint(); });
      paint();
      return row;
    };
    const requestCarePerm = async (id) => {
      const native = globalThis.Capacitor?.Plugins?.Secretary;
      if (!native?.requestPermission) { say('这台设备不支持读本地数据', 'error'); return false; }
      try {
        const r = await native.requestPermission({ id });
        return !r?.status || r.status === 'granted';
      } catch { return false; }
    };
    const greeting = props.greeting || createGreeting();
    careRows.append(
      careToggle('进 App 主动问候', '打开 App 或切回来时她先开口，结合时段/日程/天气；同日每时段至多一次',
        () => greeting.settings().enabled,
        (on) => {
          greeting.updateSettings({ enabled: on });
          say(on ? '好，进 App 她会先跟你打招呼' : '已关，进 App 她不再主动问候', 'ok');
        }),
      careToggle('沉默时她先开口', '在 App 里 25 分钟没跟她说话她先开口；亲密度心动档 15 分钟、专属档 10 分钟；深夜 23 点后静默',
        () => greeting.settings().silence,
        (on) => {
          greeting.updateSettings({ silence: on });
          say(on ? '好，冷场了她会先开口' : '已关，沉默时她不再主动开口', 'ok');
        }),
      careToggle('情绪高点主动发', '她开心、低落或紧绷时主动跟你说一句（App 内卡片，不发通知）',
        () => greeting.settings().emotion,
        (on) => {
          greeting.updateSettings({ emotion: on });
          say(on ? '好，她情绪上来会主动找你' : '已关，她不再因情绪主动开口', 'ok');
        }),
      careToggle('饭点下班关心你', '午饭/晚饭/下班等时段到点，她主动关心一句（App 内卡片）',
        () => greeting.settings().timeContext,
        (on) => {
          greeting.updateSettings({ timeContext: on });
          say(on ? '好，到饭点下班她会惦记你' : '已关，不再按时段主动关心', 'ok');
        }),
      careToggle('主动开口时出声', '默认关；只在 App 前台出声（后台只发通知不出声），需自动朗读开着（手动档不出声，卡片会明说）、深夜静默不出声；打开先试听一句',
        () => greeting.settings().speak,
        async (on) => {
          greeting.updateSettings({ speak: on });
          if (!on) { say('已关，她主动开口只出文字', 'ok'); return; }
          // 试听一句：出声链路当场验证，模型没下好等失败明说不假装能念
          const speak = globalThis.__saVoice?.speak;
          if (typeof speak !== 'function') {
            say('开关开了，但这个安装包还没有语音，她主动开口时只出文字；更新 App 后能出声', 'error');
            return;
          }
          try {
            await speak('是我，主动找你的时候，我就这样叫你');
            // 试听是手动点播照念；ttsMode fail-closed 同口径
            // （I线 P2）：手动档/读不出来（垃圾值/读失败）时她
            // 主动开口不出声，明说不误导，不许读不到按自动。
            const ttsMode = readTtsMode(localStorage);
            say(ttsMode === 'manual'
              ? '试听念出来了；但自动朗读现在是手动档，她主动开口时只出文字（卡片会明说），切到自动朗读才会念'
              : ttsMode === 'unknown'
                ? '试听念出来了；但朗读模式读不出来（设置可能损坏），她主动开口时先只出文字，去语音里点自动朗读开关重新选一下才会念'
                : '好，她主动开口时会这样出声叫你（只在 App 前台）',
            ttsMode === 'auto' ? 'ok' : 'error');
          } catch (e) {
            say(`开关开了，但刚才没念出来：${e?.message || '语音没准备好'}。她主动开口时先出文字`, 'error');
          }
        }),
      careToggle('吃醋联动', '每位形象独立聊天线；开后你切去找别人，她可能在朋友圈吃醋发一条（不看你们的私聊）',
        () => loadJealousy(localStorage).enabled,
        (on) => {
          saveJealousy(localStorage, on);
          say(on ? '吃醋联动开啦，她们会互相惦记' : '已关，各聊各的互不打扰', 'ok');
        }),
      careToggle('让她主动惦记我', '久未聊、提醒、日程、重要短信、天气变化时轻轻叫你',
        () => care.settings().enabled,
        async (on) => {
          if (on) {
            // 开启先要通知权限，没权限明说不假装开着
            const native = globalThis.Capacitor?.Plugins?.Secretary;
            if (native?.requestPermission) {
              try {
                const r = await native.requestPermission({ id: 'notifications' });
                if (r?.status && r.status !== 'granted') {
                  say('通知权限没给，她叫不到你；去系统设置开通知再来', 'error');
                  return;
                }
              } catch { /* 权限桥异常不拦开启，投递时会明说 */ }
            }
          }
          care.updateSettings({ enabled: on });
          say(on ? '好，她会惦记你了：深夜静默、每天最多 3 条' : '已关，她不会主动打扰', 'ok');
        }),
      careToggle('被冷落的她也会惦记你', '久未聊的非当前形象偶尔主动找你（至少 12 小时没聊），通知点开直达她、未读角标攒在她头像上；和当前形象共用每天上限，不刷屏',
        () => care.settings().haremIdle,
        (on) => {
          care.updateSettings({ haremIdle: on });
          say(on ? '好，被冷落的她久了也会惦记你（共用每天上限）' : '已关，只有当前形象会主动找你', 'ok');
        }),
      careToggle('久未聊想念', '超过 8 小时没聊问候一句；亲密度心动档 5 小时、专属档 4 小时就惦记',
        () => care.settings().signals.idle,
        (on) => care.updateSettings({ signals: { idle: on } })),
      careToggle('提醒与任务报信', '提醒到点、后台任务办完时报信',
        () => care.settings().signals.reminder && care.settings().signals.task,
        (on) => care.updateSettings({ signals: { reminder: on, task: on } })),
      careToggle('深夜催睡', '22:30 后还聊着时催你休息，23 点后静默',
        () => care.settings().signals['late-night'],
        (on) => care.updateSettings({ signals: { 'late-night': on } })),
      careToggle('情绪高点发通知', '不在 App 里时，她开心/低落/紧绷也发一条通知找你（需先开主动惦记）',
        () => care.settings().signals.emotion,
        (on) => care.updateSettings({ signals: { emotion: on } })),
      careToggle('饭点下班发通知', '不在 App 里时，饭点/下班时段发通知关心你（需先开主动惦记）',
        () => care.settings().signals['time-context'],
        (on) => care.updateSettings({ signals: { 'time-context': on } })),
      // 本地情境四路：逐项开关，开启时才申请对应权限；拒绝明说降级。
      careToggle('知道我的日程', '读本地日历提前预告下一场；日程标题会告诉她（发给你的模型）',
        () => care.settings().signals.calendar,
        async (on) => {
          if (on && !(await requestCarePerm('calendar'))) {
            say('日历权限没给，她看不到日程；可去系统设置 > 权限里开，其余照常', 'error'); return;
          }
          care.updateSettings({ signals: { calendar: on } });
          say(on ? '好，下一场日程会提前叫你' : '已关，她不再看日程', 'ok');
        }),
      careToggle('帮我留意重要短信', '本地识别快递/账单/重要短信提醒你看，正文和验证码永不上传',
        () => care.settings().signals.sms,
        async (on) => {
          if (on && !(await requestCarePerm('sms'))) {
            say('短信权限没给，她不会读短信；可去系统设置 > 权限里开，其余照常', 'error'); return;
          }
          care.updateSettings({ signals: { sms: on } });
          say(on ? '好，有快递或重要短信我提醒你' : '已关，她不再看短信', 'ok');
        }),
      careToggle('出门前说天气', '需要位置权限：用公里级粗位置查天气，下雨降温提前说',
        () => care.settings().signals.weather,
        async (on) => {
          if (on && !(await requestCarePerm('location'))) {
            say('位置权限没给，查不了你那边的天气；可去系统设置 > 权限里开，其余照常', 'error'); return;
          }
          care.updateSettings({ signals: { weather: on } });
          say(on ? '好，下雨降温我提前说' : '已关，不再报天气', 'ok');
        }),
      careToggle('到家跟我打招呼', '用你设的位置提醒围栏判断到家/出门，不记轨迹',
        () => care.settings().signals.place,
        (on) => {
          care.updateSettings({ signals: { place: on } });
          say(on ? '好，到家出门我招呼你（先在秘书里设好位置提醒）' : '已关', 'ok');
        }),
    );
    // 暂停/恢复 + 频率账提关怀区顶部（先看到能不能停、今天几次，
    // 再往下是分项开关）。暂停走装配层同一通路事件：世代作废在途
    // 生成/预约 + 原生预约立即取消；装配层不在场时本地直达原生取消。
    const ledgerLine = el('p', 'avatar-picker__ledger');
    const pauseBtn = el('button', 'avatar-picker__pause-today m-press-soft');
    pauseBtn.type = 'button';
    const paintLedger = () => {
      const pid = store.currentAssistant().presetId;
      const gl = greeting.ledger(pid);
      const pl = care.ledger();
      // 两本账拆行（J线 P2）：问候账一行、通知账一行，不挤
      // 一行分号串；静默时段只报一遍——问候账已报则通知账
      // 省静默段，问候关着没报静默时通知账照报。
      const greetLine = formatGreetingLedger(gl);
      const careLine = pl.enabled
        ? formatProactiveLedger(pl, Date.now(), { quiet: !greetLine.includes('静默') })
        : '';
      ledgerLine.textContent = [greetLine, careLine].filter(Boolean).join('\n');
      const paused = gl.pausedToday || pl.pausedToday;
      pauseBtn.textContent = paused ? '恢复今天的主动' : '暂停今天的主动';
      pauseBtn.setAttribute('aria-pressed', paused ? 'true' : 'false');
    };
    pauseBtn.addEventListener('click', async () => {
      const pid = store.currentAssistant().presetId;
      const paused = greeting.ledger(pid).pausedToday || care.ledger().pausedToday;
      const wantPause = !paused;
      // 同步段：先落暂停态+刷 UI（不让用户等原生往返才看到生效）
      const detail = { paused: wantPause, handled: false, resultPromise: null };
      try {
        const ev = new Event('sa:proactive-pause');
        ev.detail = detail;
        (globalThis.window || globalThis).dispatchEvent?.(ev);
      } catch { /* 事件通路不可用走本地直达 */ }
      let result;
      if (detail.handled && detail.resultPromise) {
        paintLedger();
        result = await detail.resultPromise;
      } else {
        // 装配层不在场：本地落盘 + 直达原生预约取消，不等下轮评估
        const g = wantPause ? greeting.pauseToday() : greeting.resumeToday();
        const c = wantPause ? care.pauseToday() : care.resumeToday();
        paintLedger();
        let nativeOk = true;
        // 明日预约保留账时不取消原生（与装配层同口径，I线 P1）
        if (wantPause && !c?.retainedWake) {
          const native = globalThis.Capacitor?.Plugins?.Secretary;
          if (native?.scheduleCare) {
            try { await native.scheduleCare({ fireAt: 0 }); }
            catch { nativeOk = false; }
          }
        }
        result = { ok: g?.ok !== false && c?.ok !== false, nativeOk };
      }
      paintLedger();
      if (!result?.ok) {
        say(wantPause
          ? '暂停没存上（存储可能满了），她今天可能还会主动找你，再点一次试试'
          : '恢复没存上，再点一次试试', 'error');
      } else if (wantPause && result.nativeOk === false) {
        say('今天的主动已暂停，但系统里那条预约没取消成，关掉 App 后可能还会收到一条；打开 App 后会再清', 'error');
      } else {
        say(wantPause ? '好，今天她不再主动找你了，明天自动恢复'
          : '好，今天她又会主动惦记你了', 'ok');
      }
    });
    paintLedger();
    root.append(pauseBtn, ledgerLine, careRows);
    root.append(el('p', 'avatar-picker__hint',
      '进 App 问候、沉默开场、情绪与时段关心默认开（App 内卡片，不发通知，每位形象每天最多 6 次、深夜 23:00–07:00 静默）；主动通知默认关，开启后深夜静默，全形象合计每天最多 3 条（被冷落形象的惦记也算在内，提醒/日程这类要紧事最多多发 2 条）、间隔至少 2 小时，触发时刻带一点随机不踩整点。短信正文永不上传；日程标题会告诉她；天气只用公里级粗位置。'));
    // 自定义人设（空=跟随所选形象独立人设包；填了按你的来）
    root.append(sectionTitle('她的人设'));
    root.append(el('p', 'avatar-picker__hint',
      '每个形象是独立的她：人设、相处模式、聊天、亲密度、心情、朋友圈都各记各的。这里写的是当前形象的专属人设，只对她生效；清空恢复跟随她的人设包。'));
    const personaInput = el('textarea', 'avatar-picker__persona-input');
    personaInputEl = personaInput;
    personaForId = store.currentAssistant().presetId;
    personaInput.rows = 4; personaInput.maxLength = 2000;
    personaInput.placeholder = '留空跟随形象人设；或写你想要的她：性格、语气、怎么称呼你…';
    personaInput.setAttribute('aria-label', '自定义人设');
    personaInput.value = store.getState().personaText || '';
    const personaSave = el('button', 'avatar-picker__name-save m-press', '保存人设');
    personaSave.type = 'button';
    personaSave.addEventListener('click', () => {
      try { store.setPersonaText(personaInput.value);
        say(personaInput.value.trim() ? '人设已保存，她按这个来' : '已恢复跟随形象人设', 'ok');
      } catch (e) { say(e?.message || '人设没存上', 'error'); }
    });
    root.append(personaInput, personaSave);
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
    ...(mode === 'assistant' ? [actionRow('camera', '照片生成专属形象',
      '上传照片生成多状态形象，须本人或已获肖像本人同意', () => {
        photoSection.hidden = !photoSection.hidden;
        if (!photoSection.hidden) paintPhoto();
      })] : []),
    actionRow('undo', '恢复默认', mode === 'user' ? '昵称与头像回到默认' : '回到主题默认形象', () => {
      try {
        if (mode === 'user') { store.resetUser(); nameInput.value = ''; }
        else store.resetAssistant(theme === 'nova' ? 'lanjie' : 'xiaotao');
        say('已恢复默认', 'ok');
      } catch (e) { say(e?.message || '没恢复成', 'error'); }
    }),
  );
  root.append(rows, genSection, ...(mode === 'assistant' ? [photoSection] : []), status);

  // ---------- 绘制（订阅单源，输入框内容不被重建冲掉） ----------
  function paint() {
    if (destroyed) return;
    const state = store.getState();
    if (mode === 'assistant') {
      const a = store.currentAssistant();
      if (stageHandle) stageHandle.update({ src: a.src, state: 'idle', videoSrc: a.liveSrc || '' });
      else if (previewImg.getAttribute('src') !== a.src) previewImg.src = a.src;
      previewName.textContent = a.name;
      previewTag.textContent = a.kind === 'custom-persona' ? a.tag
        : a.kind === 'preset' ? a.tag
        : a.kind === 'custom' ? `${a.tag} · 自定义图`
          : a.photoGenerated ? `${a.tag} · 照片生成 · AI 生成` : `${a.tag} · AI 生成图`;
      for (const [id, b] of presetBtns) {
        const on = state.assistantKind === 'preset' && state.presetId === id;
        b.setAttribute('aria-checked', String(on));
        b.dataset.on = String(on);
      }
      // 自定义形象（聊天内生成入库，独立的人）
      generatedWrap.replaceChildren();
      const customs = customPersonaStore.list();
      if (customs.length) {
        generatedWrap.append(sectionTitle('我的新形象 · AI 生成'));
        const grid = el('div', 'avatar-picker__grid avatar-picker__grid--gen');
        for (const c of customs) {
          const cell = el('div', 'avatar-picker__gen-cell');
          const b = el('button', 'avatar-picker__tile m-press-soft');
          b.type = 'button';
          b.dataset.customPersona = c.id;
          const on = state.presetId === c.id;
          b.dataset.on = String(on);
          b.setAttribute('aria-label', on ? `当前形象${c.name}` : `切换到${c.name}`);
          const img = el('img', 'avatar-picker__tile-img');
          img.src = c.image; img.alt = ''; img.loading = 'lazy';
          const check = el('span', 'avatar-picker__tile-mark');
          check.append(iconEl('check'));
          b.append(img, check, el('span', 'avatar-picker__tile-name', on ? `${c.name} · 使用中` : c.name));
          b.addEventListener('click', () => {
            try { store.setPreset(c.id); say(`切换到${c.name}了，皮肤不变`, 'ok'); }
            catch (e) { say(e?.message || '没切换成', 'error'); }
          });
          const del = el('button', 'avatar-picker__gen-del m-press-icon');
          del.type = 'button';
          del.setAttribute('aria-label', `删除形象${c.name}`);
          del.append(iconEl('trash'));
          let armed = false;
          del.addEventListener('click', () => {
            if (!armed) { armed = true; say(`再点一次删除「${c.name}」：形象图和人设包会删掉，聊天线保留在本地`, 'error'); return; }
            try {
              customPersonaStore.remove(c.id);
              if (store.getState().presetId === c.id) store.setPreset('xiaotao');
              say(`已删除「${c.name}」`, 'ok'); paint();
            } catch (e) { say(e?.message || '没删掉', 'error'); }
          });
          cell.append(b, del);
          grid.append(cell);
        }
        generatedWrap.append(grid);
      }
      // 生成图集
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
          b.append(img, check, el('span', 'avatar-picker__tile-name',
            on ? '使用中' : g.origin === 'photo' ? 'AI 生成 · 点选启用' : '点选启用'));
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
      // 切 bot 后人设框换成她的那份（编辑中不冲掉未保存内容）
      if (personaInputEl && personaForId !== a.presetId
        && document.activeElement !== personaInputEl) {
        personaForId = a.presetId;
        personaInputEl.value = state.personaText || '';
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
    if (mode === 'assistant' && !photoSection.hidden) paintPhoto();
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
