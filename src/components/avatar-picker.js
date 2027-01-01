// avatar-picker — 好友通讯录/资料/创建/导入（线 D 多好友）+ 我的头像页
// mode='assistant'：微信通讯录式好友列表（方头像+名字+一句话，
//   表面不放亲密度/当前标记，亲密度只在资料页深处）+ 点行进
//   资料页 + 创建=加好友三步（完成第一条招呼进线程+未读+1）+
//   导入记录生成人设 + 通话浮层 + 形象工具 + 陪伴开关共享。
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
import { createProactive } from '../modules/proactive.js';
import { composeIdentityPrompt } from '../modules/identity-anchor.js';
import { applyImagePreset } from '../modules/image-preset.js';
import {
  customPersonaStore, greetingForCustom,
} from '../modules/custom-persona.js';
import { friendPrefs } from '../modules/friend-prefs.js';
import { parseChatRecord, personaDraftFromRecord } from '../modules/chat-import.js';
import { appendProactiveMessage } from '../modules/chat-threads.js';
import { createIntimacy } from '../modules/persona.js';
import { createMoments } from '../modules/moments.js';
import { mountCompanionSettings } from './companion-settings.js';
import { mountPluginPackSection } from './settings-plugin-pack.js';
import { lifeNowFor } from '../modules/alive.js';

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

  // ---------- 头部 + 子视图（通讯录/资料/创建/导入） ----------
  const head = el('div', 'avatar-picker__head');
  const backBtn = el('button', 'avatar-picker__back m-press-icon');
  backBtn.type = 'button';
  backBtn.setAttribute('aria-label', '返回我的');
  backBtn.append(iconEl('arrow-left'));
  const headTitle = el('h1', 'avatar-picker__title',
    mode === 'user' ? '我的头像' : '好友');
  const headSearchBtn = el('button', 'avatar-picker__head-btn m-press-icon');
  headSearchBtn.type = 'button';
  headSearchBtn.setAttribute('aria-label', '搜索好友');
  headSearchBtn.append(iconEl('search'));
  const headAddBtn = el('button', 'avatar-picker__head-btn m-press-icon');
  headAddBtn.type = 'button';
  headAddBtn.setAttribute('aria-label', '加好友');
  headAddBtn.append(iconEl('plus'));
  if (mode === 'assistant') head.append(backBtn, headTitle, headSearchBtn, headAddBtn);
  else head.append(backBtn, headTitle);
  // 子页自带返回钮兜底
  root.append(head);

  const wallView = el('div', 'avatar-picker__view avatar-picker__wall-view');
  const profileView = el('div', 'avatar-picker__view avatar-picker__profile-view');
  const createView = el('div', 'avatar-picker__view avatar-picker__create-view');
  const importView = el('div', 'avatar-picker__view avatar-picker__import-view');
  const addView = el('div', 'avatar-picker__view avatar-picker__add-view');
  const packView = el('div', 'avatar-picker__view avatar-picker__pack-view');
  profileView.hidden = true; createView.hidden = true; importView.hidden = true; addView.hidden = true; packView.hidden = true;
  const bodyRoot = mode === 'assistant' ? wallView : root;
  let currentView = 'wall';
  // 波5 改名明说：创建页叫「描述生成新朋友」，与微信「新的朋友」（好友申请列表）明确区分；
  // 通讯录功能行与添加页统一叫「添加朋友」。
  const VIEW_TITLES = { wall: null, profile: '', create: '描述生成新朋友', import: '导入聊天记录', add: '添加朋友', pack: '导入贴贴包' };
  function showView(name) {
    currentView = name;
    wallView.hidden = name !== 'wall';
    profileView.hidden = name !== 'profile';
    createView.hidden = name !== 'create';
    importView.hidden = name !== 'import';
    addView.hidden = name !== 'add';
    packView.hidden = name !== 'pack';
    headTitle.textContent = VIEW_TITLES[name] || '通讯录';
    {
      try { document.dispatchEvent(new CustomEvent('sa:subview',
        { detail: { title: VIEW_TITLES[name] } })); } catch { /* 壳未挂 */ }
    }
    root.scrollTop = 0;
  }
  document.addEventListener('sa:subview-back', () => {
    if (currentView === 'wall' && mode === 'assistant') return;
    if (mode !== 'assistant') { props.onBack?.() || props.onGoto?.('me'); return; }
    if (currentView === 'create' || currentView === 'import' || currentView === 'pack') { showView('add'); renderAdd(); return; }
    showView('wall'); renderWall();
  });
  backBtn.addEventListener('click', () => {
    if (mode === 'assistant' && currentView !== 'wall') { showView('wall'); return; }
    if (typeof props.onBack === 'function') props.onBack();
    else if (typeof props.onGoto === 'function') props.onGoto('me');
  });
  headAddBtn.addEventListener('click', () => { showView('add'); renderAdd(); });
  headSearchBtn.addEventListener('click', () => {
    searchRow.hidden = !searchRow.hidden;
    if (!searchRow.hidden) searchInput.focus({ preventScroll: true });
    else { searchInput.value = ''; renderWall(); }
  });
  const searchRow = el('div', 'avatar-picker__search-row');
  const searchInput = el('input', 'avatar-picker__search-input');
  searchInput.type = 'search';
  searchInput.placeholder = '搜索';
  searchRow.append(iconEl('search', { className: 'avatar-picker__search-ic' }));
  searchInput.setAttribute('aria-label', '搜索好友');
  searchInput.addEventListener('input', () => renderWall());
  searchRow.append(searchInput);

  // ---------- 沉浸预览 ----------
  const preview = el('section', 'avatar-picker__preview');
  const stageWrap = el('div', 'avatar-picker__stage');
  const previewImg = el('img', 'avatar-picker__preview-img');
  previewImg.alt = '';
  const previewName = el('p', 'avatar-picker__preview-name');
  const previewTag = el('p', 'avatar-picker__preview-tag');
  preview.append(stageWrap, previewName, previewTag);
  if (mode === 'user') root.append(preview);
  else preview.hidden = true; // 助理模式无沉浸预览，元素保留给状态文案
  let stageHandle = null;
  stageWrap.append(previewImg);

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
  bodyRoot.append(fileInput);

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
  refLabel.append(refCheck, el('span', '', '用她现在的样子作参考（保持长相一致）'));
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

  // ---------- 照片生成她的形象（v1.1 追加口径，assistant 专属） ----------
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
    '上传一张照片，生成只属于你的助理形象：多状态图（待机/思考/说话/开心）'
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
        say(`已生成 ${srcs.length} 张她的形象并启用（AI 生成，活形象动效已开）`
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


  let generatedWrap = null;
  // ---------- 好友通讯录（微信式列表，表面无亲密度/当前标记） ----------
  let companionHandle = null;
  const VOICE_LABEL = {
    sweet: '甜妹音', gentle: '温柔姐姐音', mature: '御姐音',
    cool: '清冷音', soft: '软糯音',
  };
  const PRESET_VOICE = {
    xiaotao: '甜妹音', lanjie: '御姐音', 'tu-er': '软糯音',
    'xiao-emo': '御姐音', qingchun: '温柔姐姐音', tangtang: '甜妹音',
    shuangxu: '清冷音', nuanjie: '温柔姐姐音',
  };
  function friendList() {
    const customs = customPersonaStore.list().map((c) => ({
      id: c.id, name: c.name, tag: c.personality || c.concept,
      img: c.name === '小小飞' ? 'assets/presets/xiaoxiaofei-real-avatar.jpg' : c.image, custom: true, voice: VOICE_LABEL[c.voiceStyle] || '甜妹音',
      concept: c.concept, createdAt: c.createdAt || 0,
    }));
    const presets = ASSISTANT_PRESETS.map((preset) => ({
      id: preset.id, name: preset.name, tag: preset.tag,
      img: preset.avatarSrc, custom: false,
      voice: PRESET_VOICE[preset.id] || '甜妹音', concept: preset.tag,
      createdAt: 0,
    }));
    return [...presets, ...customs];
  }
  function intimacyOf(id) {
    try { return createIntimacy().get(id); } catch { return null; }
  }
  const wallList = el('div', 'avatar-picker__friend-list');
  wallList.setAttribute('aria-label', '好友列表');
  const wallEmpty = el('p', 'avatar-picker__hint avatar-picker__wall-empty');
  wallEmpty.hidden = true;
  const PINYIN_INITIAL = {
    xiaotao: 'X', lanjie: 'L', 'tu-er': 'R', 'xiao-emo': 'Y',
    qingchun: 'Q', tangtang: 'T', shuangxu: 'S', nuanjie: 'N',
  };
  // 自定义好友拼音首字母：按 zh 拼音序的边界字二分（无拼音库的
  // 经典做法），不再全落 # 组；生僻字/符号才落 #，且 # 排最后。
  const PINYIN_BOUNDS = [
    ['A', '阿'], ['B', '八'], ['C', '擦'], ['D', '搭'], ['E', '蛾'],
    ['F', '发'], ['G', '噶'], ['H', '哈'], ['J', '击'], ['K', '喀'],
    ['L', '垃'], ['M', '妈'], ['N', '拿'], ['O', '哦'], ['P', '啪'],
    ['Q', '期'], ['R', '然'], ['S', '撒'], ['T', '塌'], ['W', '挖'],
    ['X', '昔'], ['Y', '压'], ['Z', '匝'],
  ];
  const initialOfName = (name) => {
    const ch = String(name || '').trim()[0] || '';
    if (/^[A-Za-z]/.test(ch)) return ch.toUpperCase();
    if (/^[0-9]/.test(ch) || !/[\u4e00-\u9fff]/.test(ch)) return '#';
    let lo = 0, hi = PINYIN_BOUNDS.length - 1, hit = '#';
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (ch.localeCompare(PINYIN_BOUNDS[mid][1], 'zh') >= 0) {
        hit = PINYIN_BOUNDS[mid][0]; lo = mid + 1;
      } else hi = mid - 1;
    }
    return hit;
  };
  const initialOf = (f) => PINYIN_INITIAL[f.id] || initialOfName(f.name);
  const initialRank = (ini) => (ini === '#' ? 99 : ini.charCodeAt(0));
  function renderWall() {
    if (mode !== 'assistant') return;
    const q = searchInput.value.trim().toLowerCase();
    const care = props.proactive || createProactive();
    let unreadByBot = {};
    try { unreadByBot = care.unreadCounts().byBot; } catch { unreadByBot = {}; }
    const prefs = friendPrefs.all();
    const all = friendList();
    const friends = all
      .filter((f) => !q || f.name.toLowerCase().includes(q))
      .sort((a, b) => initialRank(initialOf(a)) - initialRank(initialOf(b))
        || a.name.localeCompare(b.name, 'zh'));
    wallList.replaceChildren();
    if (!q) {
      // 微信通讯录功能行：新的朋友/群聊（彩色方图标）
      const fnRow = (icon, label, tone, fn) => {
        const b = el('button', 'avatar-picker__friend-row avatar-picker__fn-row m-press-soft');
        b.type = 'button';
        b.setAttribute('aria-label', label);
        const ic = el('span', `avatar-picker__fn-ic avatar-picker__fn-ic--${tone}`);
        ic.append(iconEl(icon, { size: 24, strokeWidth: 1.7 }));
        b.append(ic, el('span', 'avatar-picker__friend-name', label));
        b.addEventListener('click', fn);
        return b;
      };
      // 群聊无真功能不占行（波5 修复：死入口比没有更差）
      wallList.append(
        fnRow('user-plus', '添加朋友', 'gold', () => { showView('add'); renderAdd(); }),
      );
    }
    let lastInitial = '';
    const initials = [];
    for (const f of friends) {
      const ini = initialOf(f);
      if (ini !== lastInitial) {
        lastInitial = ini;
        initials.push(ini);
        const gh = el('p', 'avatar-picker__group-head', ini);
        gh.id = `contacts-group-${ini}`;
        wallList.append(gh);
      }
      const pref = prefs[f.id] || {};
      const row = el('button', 'avatar-picker__friend-row m-press-soft');
      row.type = 'button';
      if (f.custom) row.dataset.customPersona = f.id;
      else row.dataset.preset = f.id;
      row.dataset.friendId = f.id;
      const unread = unreadByBot[f.id] || 0;
      row.setAttribute('aria-label',
        `${f.name}的资料${unread ? `，${unread} 条未读` : ''}${pref.muted ? '，免打扰' : ''}`);
      const avWrap = el('span', 'avatar-picker__friend-avwrap');
      const img = el('img', 'avatar-picker__friend-avatar');
      img.src = f.img; img.alt = ''; img.loading = 'lazy';
      avWrap.append(img);
      // 波5：通讯录不挂未读徽标（微信式），未读数只在消息列表与 Tab 出现
      // 微信通讯录只有名字：人设标签不上表面
      row.append(avWrap, el('span', 'avatar-picker__friend-name', f.name));
      if (pref.muted) {
        row.append(iconEl('bell-off', { className: 'avatar-picker__friend-muted-ic' }));
      }
      row.addEventListener('click', () => openProfile(f.id));
      wallList.append(row);
    }
    if (!q && friends.length) {
      wallList.append(el('p', 'avatar-picker__contacts-count', `${all.length} 位朋友`));
    }
    // 右侧字母索引
    const rail = el('nav', 'avatar-picker__index-rail');
    rail.setAttribute('aria-label', '字母索引');
    for (const ini of [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ#']) {
      const has = initials.includes(ini);
      const b = el('button',
        `avatar-picker__index-letter${has ? ' is-on' : ''}`, ini);
      b.type = 'button';
      b.disabled = !has;
      b.setAttribute('aria-label', has ? `跳到 ${ini} 组` : `${ini} 组暂无好友`);
      if (has) b.addEventListener('click', () => {
        root.querySelector(`#contacts-group-${ini}`)
          ?.scrollIntoView?.({ block: 'start' });
      });
      rail.append(b);
    }
    wallList.append(rail);
    wallEmpty.hidden = friends.length > 0;
    wallEmpty.textContent = q ? `没找到叫「${searchInput.value.trim()}」的好友` : '';
  }
  if (mode === 'assistant') {
    bodyRoot.append(searchRow, wallList, wallEmpty);
    generatedWrap = el('div', 'avatar-picker__generated');
    // 陪伴开关/形象工具不占通讯录表面，进好友资料深处（微信式）
    companionHandle = mountCompanionSettings({
      store, proactive: props.proactive, greeting: props.greeting, say,
    });
    companionHandle.el.hidden = true;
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
    actionRow('sparkles', 'AI 生成她的形象', '用你的模型 API，费用确认后才生成', () => {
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
    ...(mode === 'assistant' ? [
      actionRow('camera', '照片生成她的形象',
        '上传照片生成多状态形象，须本人或已获肖像本人同意', () => {
          photoSection.hidden = !photoSection.hidden;
          if (!photoSection.hidden) paintPhoto();
        }),
      actionRow('chat', '导入聊天记录生成好友',
        '微信/QQ 记录本地解析，提炼她的人设', () => openImport()),
    ] : []),
    actionRow('undo', '恢复默认', mode === 'user' ? '昵称与头像回到默认' : '回到主题默认形象', () => {
      try {
        if (mode === 'user') { store.resetUser(); nameInput.value = ''; }
        else store.resetAssistant(theme === 'nova' ? 'lanjie' : 'xiaotao');
        say('已恢复默认', 'ok');
      } catch (e) { say(e?.message || '没恢复成', 'error'); }
    }),
  );
  const toolsWrap = el('div', 'avatar-picker__tools');
  if (mode === 'assistant') {
    const companionEntry = actionRow('heart', '陪伴与主动',
      '她主动找你的节奏，点开调整', () => {
        companionHandle.el.hidden = !companionHandle.el.hidden;
        if (!companionHandle.el.hidden) companionHandle.refresh();
      });
    toolsWrap.append(companionEntry, companionHandle.el,
      sectionTitle('形象工具'),
      el('p', 'avatar-picker__hint', '换她的长相，不换她的人设和聊天记录。'),
      generatedWrap, rows, genSection, photoSection);
  } else {
    bodyRoot.append(rows, genSection);
  }
  if (mode === 'assistant') root.append(wallView, profileView, createView, importView, addView, packView, status);
  else root.append(status);

  // ---------- 好友资料页 + 通话浮层 ----------
  // 表面像微信资料页：头像/名字/一句话 + 动作 + 列表行；
  // 亲密度只放在页面深处（开关与人设之后），不进表面层级。
  let profileFriendId = '';
  function gotoRoute(route) {
    if (typeof props.onGoto === 'function') props.onGoto(route);
    else location.hash = `#/${route}`;
  }
  function openChatWith(id) {
    try { store.setPreset(id); } catch (e) { say(e?.message || '没切换成', 'error'); return; }
    gotoRoute('chat');
  }
  function switchRow(label, sub, on, onToggle) {
    const row = el('button', 'avatar-picker__care-row m-press-soft');
    row.type = 'button';
    row.setAttribute('role', 'switch');
    row.setAttribute('aria-checked', String(on));
    row.setAttribute('aria-label', label);
    const tx = el('span', 'avatar-picker__care-text');
    tx.append(el('b', '', label), el('small', '', sub));
    row.append(tx, el('span', 'avatar-picker__care-switch'));
    row.addEventListener('click', () => onToggle(!on));
    return row;
  }
  function openProfile(id) {
    profileFriendId = id;
    renderProfile(id);
    showView('profile');
  }
  function renderProfile(id, { keepScroll = false } = {}) {
    const f = friendList().find((x) => x.id === id);
    if (!f) { showView('wall'); return; }
    const pref = friendPrefs.get(id);
    const scroll = keepScroll ? root.scrollTop : 0;
    profileView.replaceChildren();
    // 微信资料页：小方头像+名字+状态人话，无全幅 hero/人设标签
    const headCard = el('section', 'avatar-picker__profile-head');
    const headImg = el('img', 'avatar-picker__profile-avatar');
    headImg.src = f.img; headImg.alt = '';
    const headTx = el('div', 'avatar-picker__profile-head-tx');
    let statusLine = '';
    try { statusLine = lifeNowFor(id).statusLine || ''; } catch { statusLine = ''; }
    headTx.append(el('h2', 'avatar-picker__profile-name', f.name),
      el('p', 'avatar-picker__profile-status', statusLine || '随时陪你'));
    headCard.append(headImg, headTx);
    profileView.append(headCard);
    const menuRow = (label, fn, extra) => {
      const b = el('button', 'avatar-picker__menu-row m-press-soft');
      b.type = 'button';
      b.append(el('span', 'avatar-picker__menu-label', label));
      if (extra) b.append(extra);
      b.append(iconEl('chevron-right', { className: 'avatar-picker__chev' }));
      b.addEventListener('click', fn);
      return b;
    };
    const scrollToSel = (sel) => () => {
      profileView.querySelector(sel)?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    };
    let momentThumbs = null;
    try {
      const posts = createMoments().list().filter((post) => post.personaId === id);
      const imgs = posts.flatMap((post) => post.images || []).slice(0, 3);
      if (imgs.length) {
        momentThumbs = el('span', 'avatar-picker__moment-thumbs');
        for (const src of imgs) {
          const im = el('img', 'avatar-picker__moment-thumb');
          im.src = src; im.alt = ''; im.loading = 'lazy';
          momentThumbs.append(im);
        }
      }
    } catch { momentThumbs = null; }
    const menu = el('nav', 'avatar-picker__menu');
    menu.append(
      menuRow('备注和标签', scrollToSel('[data-persona-edit="1"]')),
      menuRow('朋友权限', scrollToSel('.avatar-picker__care-row')),
      menuRow('更多信息', scrollToSel('.avatar-picker__profile-deep')),
      menuRow('朋友圈', () => { try { store.setPreset(id); } catch { /* 同下 */ } gotoRoute('moments'); }, momentThumbs),
      menuRow('摸摸她', () => { try { store.setPreset(id); } catch { /* 互动页兜底 */ } gotoRoute('touch'); }),
    );
    profileView.append(menu);
    const sendBtn = el('button', 'avatar-picker__send-btn m-press', '发消息');
    sendBtn.type = 'button';
    sendBtn.addEventListener('click', () => openChatWith(id));
    const callBtn2 = el('button', 'avatar-picker__call-btn2 m-press-soft', '音视频通话');
    callBtn2.type = 'button';
    callBtn2.addEventListener('click', () => openCall(f));
    profileView.append(sendBtn, callBtn2);
    let momentCount = 0; let latestMoment = '';
    try {
      const posts = createMoments().list().filter((post) => post.personaId === id);
      momentCount = posts.length;
      latestMoment = posts[0]?.text || '';
    } catch { momentCount = 0; }
    const voiceRow = el('div', 'avatar-picker__row avatar-picker__row--static');
    const voiceTx = el('span', 'avatar-picker__row-tx');
    voiceTx.append(el('b', '', '她的声音'),
      el('small', '', `${f.voice} · 聊天里点朗读就是这个声音`));
    voiceRow.append(iconEl('mic', { className: 'avatar-picker__row-ic' }), voiceTx);
    profileView.append(voiceRow);
    profileView.append(sectionTitle('相处模式'));
    const seg = el('div', 'avatar-picker__modes');
    seg.setAttribute('role', 'radiogroup');
    seg.setAttribute('aria-label', `${f.name}的相处模式`);
    for (const [value, label, sub] of [
      ['assistant', '普通助理', '专业可靠'],
      ['companion', '暧昧陪伴', '亲近撩人，有分寸'],
    ]) {
      const b = el('button', 'avatar-picker__mode-btn m-press-soft');
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.dataset.intimacy = value;
      const on = store.getIntimacy(id) === value;
      b.setAttribute('aria-checked', String(on));
      b.dataset.on = String(on);
      b.append(el('b', '', label), el('small', '', sub));
      b.addEventListener('click', () => {
        try {
          store.setIntimacy(value, id);
          say(value === 'companion' ? `${f.name}切到暧昧陪伴了` : `${f.name}切回普通助理`, 'ok');
          renderProfile(id, { keepScroll: true });
        } catch (e) { say(e?.message || '没切成', 'error'); }
      });
      seg.append(b);
    }
    profileView.append(seg);
    profileView.append(
      switchRow('置顶好友', '她会排在消息列表最前面', pref.pinned, (on) => {
        try { friendPrefs.setPinned(id, on); } catch (e) { say(e.message, 'error'); return; }
        say(on ? `已置顶${f.name}` : `已取消置顶${f.name}`, 'ok');
        renderProfile(id, { keepScroll: true }); renderWall();
      }),
      switchRow('消息免打扰', '她找你时不弹通知，未读只留灰点', pref.muted, (on) => {
        try { friendPrefs.setMuted(id, on); } catch (e) { say(e.message, 'error'); return; }
        say(on ? `${f.name}已免打扰` : `${f.name}恢复提醒`, 'ok');
        renderProfile(id, { keepScroll: true }); renderWall();
      }),
    );
    profileView.append(sectionTitle('她的人设'));
    profileView.append(el('p', 'avatar-picker__hint',
      `这里写的是${f.name}的人设，只对她生效；清空恢复跟随她的人设包。`));
    const personaInput = el('textarea', 'avatar-picker__persona-input');
    personaInput.rows = 4; personaInput.maxLength = 2000;
    personaInput.dataset.personaEdit = '1';
    personaInput.placeholder = '留空跟随她的人设；或写你想要的她：性格、语气、怎么称呼你…';
    personaInput.setAttribute('aria-label', `${f.name}的自定义人设`);
    personaInput.value = store.getState().personaTexts?.[id] || '';
    const personaSave = el('button', 'avatar-picker__name-save m-press', '保存人设');
    personaSave.type = 'button';
    personaSave.addEventListener('click', () => {
      try {
        store.setPersonaText(personaInput.value, id);
        say(personaInput.value.trim() ? '人设已保存，她按这个来' : '已恢复跟随她的人设', 'ok');
      } catch (e) { say(e?.message || '人设没存上', 'error'); }
    });
    profileView.append(personaInput, personaSave);
    // 亲密度深处区：只在资料页底部，不进任何表面列表
    const iv = intimacyOf(id);
    const deep = el('section', 'avatar-picker__profile-deep');
    deep.append(sectionTitle('你们的相处'));
    const bar = el('span', 'avatar-picker__intimacy-bar');
    const fill = el('span', 'avatar-picker__intimacy-fill');
    fill.style.width = `${iv ? Math.round((iv.score / 999) * 100) : 0}%`;
    bar.append(fill);
    deep.append(
      el('p', 'avatar-picker__hint', iv
        ? `亲密度 ${iv.score} · ${iv.levelName} · 聊过 ${iv.turns} 轮 · 她记住你 ${iv.facts} 件事`
        : '还没开始聊，慢慢来'),
      bar);
    profileView.append(deep);
    const danger = el('section', 'avatar-picker__profile-danger');
    if (f.custom) {
      const delBtn = el('button', 'avatar-picker__delete-friend m-press-soft', '删除好友');
      delBtn.type = 'button';
      const confirm = el('div', 'avatar-picker__confirm');
      confirm.hidden = true;
      const confirmTx = el('p', 'avatar-picker__confirm-tx',
        `删掉${f.name}？她的形象和人设包会删掉，聊天记录保留在本地但不再出现在列表里。这个操作不可恢复。`);
      const yes = el('button', 'avatar-picker__confirm-yes m-press', '确认删除');
      yes.type = 'button';
      const no = el('button', 'avatar-picker__confirm-no m-press-soft', '取消');
      no.type = 'button';
      confirm.append(confirmTx, yes, no);
      delBtn.addEventListener('click', () => {
        confirm.hidden = false;
        no.focus({ preventScroll: true });
      });
      no.addEventListener('click', () => { confirm.hidden = true; delBtn.focus(); });
      yes.addEventListener('click', () => {
        try {
          customPersonaStore.remove(id);
          friendPrefs.remove(id);
          if (store.getState().presetId === id) store.setPreset('xiaotao');
          say(`已删除好友${f.name}`, 'ok');
          profileFriendId = '';
          showView('wall');
          renderWall();
        } catch (e) { say(e?.message || '没删掉', 'error'); }
      });
      danger.append(delBtn, confirm);
    } else {
      danger.append(el('p', 'avatar-picker__hint',
        `${f.name}是内置好友，不能删除；不想被打扰可以开上面的免打扰。`));
    }
    profileView.append(danger);
    profileView.append(toolsWrap);
    if (keepScroll) root.scrollTop = scroll;
  }

  // 通话浮层：真计时 + 真 TTS 招呼 + 挂断停播；双工循环未做不假装。
  let callTimer = null;
  function openCall(f) {
    closeCall();
    const overlay = el('section', 'avatar-picker__call');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', `和${f.name}语音通话`);
    const img = el('img', 'avatar-picker__call-img');
    img.src = f.custom ? f.img
      : (ASSISTANT_PRESETS.find((x) => x.id === f.id)?.heroSrc || f.img);
    img.alt = '';
    const name = el('h2', 'avatar-picker__call-name', f.name);
    const state = el('p', 'avatar-picker__call-state', '正在接通…');
    const quote = el('p', 'avatar-picker__call-quote',
      `“${f.custom ? '是我，刚来到你身边，声音先认一下。' : '是我。先听听我的声音，想聊什么慢慢说。'}”`);
    const btns = el('div', 'avatar-picker__call-btns');
    let muted = false;
    const mkBtn = (icon, label, fn, cls = '') => {
      const b = el('button', `avatar-picker__call-btn m-press-soft ${cls}`);
      b.type = 'button';
      b.setAttribute('aria-label', label);
      b.append(iconEl(icon), el('small', '', label));
      b.addEventListener('click', () => fn(b));
      return b;
    };
    const muteBtn = mkBtn('mic', '静音', (b) => {
      muted = !muted;
      b.dataset.on = String(muted);
      b.querySelector('small').textContent = muted ? '已静音' : '静音';
      if (muted) globalThis.__saVoice?.stopSpeaking?.();
      state.textContent = muted ? '已静音，她听不到你这边' : '通话中';
    });
    const speakerBtn = mkBtn('bell', '扬声器', (b) => {
      const on = b.dataset.on !== 'true';
      b.dataset.on = String(on);
      state.textContent = on ? '扬声器已开' : '通话中';
    });
    speakerBtn.dataset.on = 'true';
    const hangBtn = mkBtn('x', '挂断', () => closeCall(), 'avatar-picker__call-btn--hang');
    const videoBtn = mkBtn('camera', '视频', () => {
      state.textContent = '视频通话还没开通，先语音陪你';
    });
    btns.append(muteBtn, speakerBtn, hangBtn, videoBtn);
    overlay.append(img, name, state, quote, btns);
    root.append(overlay);
    overlay.dataset.callOverlay = '1';
    const startedAt = Date.now();
    const tick = () => {
      const sec = Math.floor((Date.now() - startedAt) / 1000);
      if (!muted) {
        state.textContent = `通话中 · ${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
      }
    };
    setTimeout(() => {
      if (!overlay.isConnected) return;
      tick();
      callTimer = setInterval(tick, 1000);
      const speak = globalThis.__saVoice?.speak;
      if (typeof speak === 'function') {
        speak(`是我，${f.name}。想聊什么，慢慢说，我听着呢。`).catch(() => {
          if (overlay.isConnected) state.textContent = '通话中 · 语音没念出来，先打字聊也行';
        });
      } else {
        state.textContent = '通话中 · 这个安装包还没语音引擎，她先用文字陪你';
      }
    }, 600);
    hangBtn.focus({ preventScroll: true });
  }
  function closeCall() {
    if (callTimer) { clearInterval(callTimer); callTimer = null; }
    globalThis.__saVoice?.stopSpeaking?.();
    root.querySelector('[data-call-overlay="1"]')?.remove();
  }

  // ---------- 添加朋友（设计稿 09）：列表承接三入口，向导降二级 ----------
  // 导入贴贴包直达导入流程（波5 修复：不再跳「我」页让人自己找）
  let packSection = null;
  function renderPack() {
    if (!packSection) {
      packSection = mountPluginPackSection({
        signal: undefined,
        setStatus: (box, st) => {
          box.hidden = false;
          box.textContent = [st?.title, st?.detail].filter(Boolean).join('：');
        },
        getProps: () => props,
        onChanged: () => { renderWall(); },
      });
      packView.append(packSection.box);
    }
    packSection.refresh?.();
    showView('pack');
  }

  function renderAdd() {
    addView.replaceChildren();
    const bar = el('div', 'avatar-picker__add-search');
    bar.append(iconEl('search', { className: 'avatar-picker__search-ic' }));
    const input = el('input', 'avatar-picker__search-input');
    input.type = 'search';
    input.placeholder = '搜索她，或描述一个新朋友';
    input.setAttribute('aria-label', '搜索她，或描述一个新朋友');
    bar.append(input);
    addView.append(bar);
    const list = el('div', 'avatar-picker__add-list');
    const addRow = (icon, label, tone, fn) => {
      const b = el('button', 'avatar-picker__friend-row m-press-soft');
      b.type = 'button';
      b.setAttribute('aria-label', label);
      const ic = el('span', `avatar-picker__fn-ic avatar-picker__fn-ic--${tone}`);
      ic.append(iconEl(icon, { size: 24, strokeWidth: 1.7 }));
      b.append(ic, el('span', 'avatar-picker__friend-name', label),
        iconEl('chevron-right', { className: 'avatar-picker__chev' }));
      b.addEventListener('click', fn);
      return b;
    };
    list.append(
      addRow('sparkles', '描述生成新朋友', 'gold', () => {
        const desc = input.value.trim();
        openCreate(desc ? { desc } : {});
      }),
      addRow('inbox', '导入贴贴包', 'green', () => renderPack()),
      // 功能图标不玫红（红色语义表）：导入聊天记录改蓝灰
      addRow('chat', '导入聊天记录生成', 'blue', () => openImport()),
    );
    addView.append(list);
    // 搜索真搜真滤（波5 修复）：打字即滤通讯录里的人，点进资料；
    // 无输入不摆「可能认识的人」已在册死行充数。
    const resultHead = el('p', 'avatar-picker__group-head', '通讯录里的人');
    resultHead.hidden = true;
    const results = el('div', 'avatar-picker__add-list');
    const empty = el('p', 'avatar-picker__hint avatar-picker__add-empty', '');
    empty.hidden = true;
    addView.append(resultHead, results, empty);
    const renderResults = () => {
      const q = input.value.trim().toLowerCase();
      results.replaceChildren();
      if (!q) { resultHead.hidden = true; empty.hidden = true; return; }
      const hits = friendList().filter((f) => f.name.toLowerCase().includes(q));
      resultHead.hidden = !hits.length;
      empty.hidden = !!hits.length;
      empty.textContent = hits.length ? ''
        : `通讯录里没有「${input.value.trim()}」，点上面「描述生成新朋友」把她加进来`;
      for (const f of hits) {
        const b = el('button', 'avatar-picker__friend-row m-press-soft');
        b.type = 'button';
        b.setAttribute('aria-label', `${f.name}，已在通讯录`);
        const img = el('img', 'avatar-picker__friend-avatar');
        img.src = f.img; img.alt = ''; img.loading = 'lazy';
        const tx = el('span', 'avatar-picker__friend-tx');
        tx.append(el('span', 'avatar-picker__friend-name', f.name),
          el('small', 'avatar-picker__friend-sub', '已在通讯录'));
        b.append(img, tx);
        b.addEventListener('click', () => openProfile(f.id));
        results.append(b);
      }
    };
    input.addEventListener('input', renderResults);
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const first = results.querySelector('.avatar-picker__friend-row');
      if (first) first.click();
      else if (input.value.trim()) openCreate({ desc: input.value.trim() });
    });
  }

  // ---------- 创建好友（描述 → 选图 → 她来了） ----------
  const PERSONALITY_CHIPS = ['温柔', '有主见', '会撒娇', '御姐', '清纯', '粘人', '毒舌', '治愈'];
  const createState = {
    step: 1, name: '', desc: '', chips: new Set(), voiceStyle: 'gentle',
    candidates: [], selected: 0, generating: false, feeArmed: false, voiceOpen: false,
    persona: null, greeting: '',
  };
  function openCreate(prefill = {}) {
    createState.step = 1;
    createState.candidates = [];
    createState.selected = 0;
    createState.feeArmed = false;
    createState.persona = null;
    if (prefill.desc) createState.desc = prefill.desc;
    if (prefill.name) createState.name = prefill.name;
    renderCreate();
    showView('create');
  }
  function stepsHead(step, title) {
    // 波5修复后半：「第 N 步」kicker 删净，只留标题（步序靠内容本身）
    void step;
    const wrap = el('div', 'avatar-picker__steps');
    wrap.append(el('h2', 'avatar-picker__steps-title', title));
    return wrap;
  }
  function renderCreate() {
    createView.replaceChildren();
    if (createState.step === 1) renderCreateDescribe();
    else if (createState.step === 2) renderCreatePick();
    else renderCreateDone();
  }
  function renderCreateDescribe() {
    createView.append(stepsHead(1, '加一位新好友'));
    const nameInput = el('input', 'avatar-picker__create-name');
    nameInput.type = 'text'; nameInput.maxLength = 12;
    nameInput.placeholder = '给她起个名字（可留空）';
    nameInput.setAttribute('aria-label', '新好友名字');
    nameInput.value = createState.name;
    nameInput.addEventListener('input', () => { createState.name = nameInput.value; });
    const desc = el('textarea', 'avatar-picker__create-desc');
    desc.rows = 3; desc.maxLength = 200;
    desc.placeholder = '比如：江南水乡的姐姐，温柔但有主见';
    desc.setAttribute('aria-label', '描述她');
    desc.value = createState.desc;
    desc.addEventListener('input', () => { createState.desc = desc.value; });
    const nameRow = el('label', 'avatar-picker__form-row');
    nameRow.append(el('span', 'avatar-picker__form-label', '名字'), nameInput);
    const descRow = el('label', 'avatar-picker__form-row avatar-picker__form-row--col');
    descRow.append(el('span', 'avatar-picker__form-label', '描述她'), desc);
    const formGroup = el('div', 'avatar-picker__form-group');
    formGroup.append(nameRow, descRow);
    createView.append(formGroup);
    createView.append(el('h3', 'avatar-picker__create-label', '性格（多选）'));
    const chips = el('div', 'avatar-picker__chips');
    for (const chip of PERSONALITY_CHIPS) {
      const b = el('button', 'avatar-picker__chip m-press-soft', chip);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(createState.chips.has(chip)));
      b.dataset.on = String(createState.chips.has(chip));
      b.addEventListener('click', () => {
        if (createState.chips.has(chip)) createState.chips.delete(chip);
        else createState.chips.add(chip);
        b.dataset.on = String(createState.chips.has(chip));
        b.setAttribute('aria-pressed', String(createState.chips.has(chip)));
      });
      chips.append(b);
    }
    createView.append(chips);
    const VOICE_LABELS = { gentle: '温柔姐姐音', sweet: '甜妹音', mature: '御姐音', cool: '清冷音', soft: '软糯音' };
    const voiceToggle = el('button', 'avatar-picker__voice-toggle m-press-soft');
    voiceToggle.type = 'button';
    voiceToggle.setAttribute('aria-expanded', String(createState.voiceOpen));
    voiceToggle.append(el('span', 'avatar-picker__voice-toggle-label', '声音'),
      el('span', 'avatar-picker__voice-toggle-val', VOICE_LABELS[createState.voiceStyle] || ''),
      el('span', `avatar-picker__voice-toggle-chev${createState.voiceOpen ? ' is-open' : ''}`, '›'));
    voiceToggle.addEventListener('click', () => {
      createState.voiceOpen = !createState.voiceOpen;
      renderCreate();
    });
    createView.append(voiceToggle);
    const voices = el('div', 'avatar-picker__voices');
    voices.hidden = !createState.voiceOpen; // 声音列表默认折叠，主 CTA 进首屏（波3）
    voices.setAttribute('role', 'radiogroup');
    voices.setAttribute('aria-label', '选择声音');
    for (const [style, label] of [['gentle', '温柔姐姐音'], ['sweet', '甜妹音'],
      ['mature', '御姐音'], ['cool', '清冷音'], ['soft', '软糯音']]) {
      const row = el('div', 'avatar-picker__voice-row');
      const pick = el('button', 'avatar-picker__voice-pick m-press-soft');
      pick.type = 'button';
      pick.setAttribute('role', 'radio');
      pick.setAttribute('aria-checked', String(createState.voiceStyle === style));
      pick.dataset.on = String(createState.voiceStyle === style);
      pick.append(iconEl('mic', { className: 'avatar-picker__row-ic' }),
        el('span', '', label));
      pick.addEventListener('click', () => {
        createState.voiceStyle = style;
        renderCreate();
      });
      const tryBtn = el('button', 'avatar-picker__voice-try m-press-soft', '试听');
      tryBtn.type = 'button';
      tryBtn.setAttribute('aria-label', `试听${label}`);
      tryBtn.addEventListener('click', async () => {
        const speak = globalThis.__saVoice?.speak;
        if (typeof speak !== 'function') {
          say('还没有语音引擎，试听不了', 'error');
          return;
        }
        try { await speak('你好呀，以后就用这个声音陪你说话。'); }
        catch (e) { say(e?.message || '没念出来，语音还没准备好', 'error'); }
      });
      row.append(pick, tryBtn);
      voices.append(row);
    }
    createView.append(voices);
    const cap = capability();
    const fee = el('p', 'avatar-picker__fee');
    fee.id = 'create-fee-note';
    fee.textContent = cap.supported
      ? `生成 4 张她的样子${Number.isFinite(deps.estimate(4, imageGenCfg())) ? `约 ¥${deps.estimate(4, imageGenCfg())}` : '，费用按你配的生图服务算'}，确认后才生成`
      : '还没配能生图的模型，这条路走不通。可以从相册选一张她的样子，或去「我 → 模型 API」配好再来。';
    const goBtn = el('button', 'avatar-picker__gen-btn m-press',
      createState.feeArmed ? '确认费用，生成她的样子' : '生成她的样子');
    goBtn.type = 'button';
    goBtn.disabled = !cap.supported || createState.generating;
    if (!cap.supported) goBtn.setAttribute('aria-describedby', 'create-fee-note');
    goBtn.addEventListener('click', async () => {
      if (!createState.desc.trim()) { say('先描述一下她是什么样的人', 'error'); desc.focus(); return; }
      if (!createState.feeArmed) {
        createState.feeArmed = true;
        renderCreate();
        say('费用在上面，确认后再点一次就生成', 'busy');
        return;
      }
      await generateCandidates();
    });
    const uploadBtn = el('button', 'avatar-picker__alt-row m-press-soft');
    uploadBtn.append(el('span', 'avatar-picker__alt-label', '从相册选一张'),
      el('span', 'avatar-picker__alt-chev', '›'));
    uploadBtn.type = 'button';
    const uploadInput = el('input');
    uploadInput.type = 'file'; uploadInput.accept = 'image/*'; uploadInput.hidden = true;
    uploadInput.setAttribute('aria-label', '从相册选一张当新好友的样子');
    uploadBtn.addEventListener('click', () => {
      if (!createState.desc.trim()) { say('先描述一下她，再选图', 'error'); desc.focus(); return; }
      uploadInput.click();
    });
    uploadInput.addEventListener('change', async () => {
      const file = uploadInput.files?.[0];
      uploadInput.value = '';
      if (!file) return;
      try {
        const src = await deps.fileToSquare(file);
        createState.candidates = [src];
        createState.selected = 0;
        createState.step = 2;
        renderCreate();
      } catch (e) { say(e?.message || '图片没处理成，换一张试试', 'error'); }
    });
    const importBtn = el('button', 'avatar-picker__alt-row m-press-soft');
    importBtn.append(el('span', 'avatar-picker__alt-label', '导入聊天记录生成她'),
      el('span', 'avatar-picker__alt-chev', '›'));
    importBtn.type = 'button';
    importBtn.addEventListener('click', () => openImport());
    const altGroup = el('div', 'avatar-picker__alt-group');
    altGroup.append(uploadBtn, importBtn);
    const actions = el('div', 'avatar-picker__create-actions');
    actions.append(fee, goBtn, uploadInput);
    createView.append(altGroup, actions); // 主钮吸底，出路是分组行不纵排三钮
  }
  async function generateCandidates() {
    createState.generating = true;
    createState.step = 2;
    createState.candidates = [];
    renderCreate();
    say('正在生成她的样子…', 'busy');
    try {
      const prompt = applyImagePreset(
        `${createState.desc.trim()}，成年女性，正面看镜头，半身像，干净背景，柔和光线，精致写真质感`);
      const result = await deps.generate({
        cfg: imageGenCfg(), prompt, referenceImages: [], count: 4,
      });
      const images = Array.isArray(result) ? result
        : Array.isArray(result?.images) ? result.images : [];
      const srcs = [];
      for (const img of images) {
        const raw = typeof img === 'string' ? img : img?.dataUrl || img?.src || img?.url || '';
        if (raw) srcs.push(await compressGenerated(raw));
      }
      if (!srcs.length) throw new Error('供应商没返回图片，她还没来成');
      createState.candidates = srcs;
      createState.selected = 0;
      say(`生成了 ${srcs.length} 张，选一张最像她的`, 'ok');
    } catch (e) {
      say(e?.message || '生成失败，可改描述或从相册选一张', 'error');
      createState.step = 1;
      createState.feeArmed = false;
    } finally {
      createState.generating = false;
      if (!destroyed) renderCreate();
    }
  }
  function renderCreatePick() {
    createView.append(stepsHead(2, '选一张最像她的'));
    const grid = el('div', 'avatar-picker__grid avatar-picker__pick-grid');
    if (createState.generating || !createState.candidates.length) {
      for (let i = 0; i < 4; i++) {
        const cell = el('div', 'avatar-picker__pick-skeleton');
        cell.append(el('span', '', i === 3 ? '生成中…' : ''));
        grid.append(cell);
      }
    } else {
      createState.candidates.forEach((src, i) => {
        const b = el('button', 'avatar-picker__tile avatar-picker__pick-tile m-press-soft');
        b.type = 'button';
        b.dataset.on = String(i === createState.selected);
        b.setAttribute('aria-label', `第 ${i + 1} 张${i === createState.selected ? '，已选' : ''}`);
        const img = el('img', 'avatar-picker__tile-img');
        img.src = src; img.alt = '';
        const check = el('span', 'avatar-picker__tile-mark');
        check.append(iconEl('check'));
        b.append(img, check);
        b.addEventListener('click', () => {
          createState.selected = i;
          renderCreate();
        });
        grid.append(b);
      });
    }
    createView.append(grid);
    const row = el('div', 'avatar-picker__pick-actions');
    const again = el('button', 'avatar-picker__pick-link m-press-soft', '换一批');
    again.type = 'button';
    again.disabled = createState.generating || !capability().supported;
    again.addEventListener('click', () => { void generateCandidates(); });
    const edit = el('button', 'avatar-picker__pick-link m-press-soft', '改描述');
    edit.type = 'button';
    edit.addEventListener('click', () => {
      createState.step = 1; createState.feeArmed = false; renderCreate();
    });
    const use = el('button', 'avatar-picker__pick-link avatar-picker__pick-link--main m-press',
      '就用这张');
    use.type = 'button';
    use.disabled = createState.generating || !createState.candidates.length;
    use.addEventListener('click', () => commitNewFriend());
    row.append(again, edit, use);
    createView.append(row,
      el('p', 'avatar-picker__hint', '同一张脸、不同姿态；不像就换，绝不将就。'));
  }
  function commitNewFriend() {
    const image = createState.candidates[createState.selected];
    if (!image) { say('先选一张她的样子', 'error'); return; }
    try {
      const draft = customPersonaStore.createDraft({
        concept: createState.desc.trim(),
        name: createState.name.trim(),
        appearance: createState.desc.trim(),
        personality: [...createState.chips].join('、'),
        voice_style: createState.voiceStyle,
      }, { creatorId: 'line-d-create' });
      customPersonaStore.updateDraft(draft.id, { status: 'preview_ready', image });
      const token = customPersonaStore.issueCommitToken(draft.id);
      const persona = customPersonaStore.commitDraft(draft.id, token);
      const at = Date.now();
      friendPrefs.markAdded(persona.id, at);
      const greeting = greetingForCustom(persona);
      const priv = props.llm?.privateMode === true;
      let greeted = false;
      if (!priv) {
        const r = appendProactiveMessage(localStorage, persona.id, {
          id: `friend-added-${persona.id}`, text: greeting, at,
          footnote: '她刚来到你身边', kind: 'friend-added',
        }, { allowPersist: true });
        greeted = r.added === true;
        if (greeted) {
          try { (props.proactive || createProactive()).noteUnread(persona.id); }
          catch { /* 未读账写不上不拦加好友 */ }
        }
      }
      createState.persona = persona;
      createState.greeting = greeting;
      createState.step = 3;
      renderCreate();
      renderWall();
      say(priv
        ? `${persona.name}已加入好友；私密模式开着，第一条招呼没落进聊天记录`
        : `${persona.name}已加入好友，她的第一条招呼在消息列表顶部等你`, 'ok');
      try {
        const ev = new Event('sa:friend-added');
        ev.detail = { personaId: persona.id, name: persona.name, greeting, at, greeted };
        (globalThis.window || globalThis).dispatchEvent?.(ev);
      } catch { /* 事件通路不可用不拦完成态 */ }
      if (typeof props.onFriendAdded === 'function') {
        props.onFriendAdded({ personaId: persona.id, name: persona.name, greeting, at });
      }
    } catch (e) {
      say(e?.message || '她没加入成，再试一次', 'error');
    }
  }
  function renderCreateDone() {
    const persona = createState.persona;
    createView.append(stepsHead(3, '她来了'));
    if (!persona) {
      createView.append(el('p', 'avatar-picker__hint', '还没选好她的样子，回上一步选一张图。'));
      return;
    }
    const hero = el('section', 'avatar-picker__done-hero');
    const img = el('img', 'avatar-picker__done-img');
    img.src = persona.image; img.alt = '';
    const ok = el('span', 'avatar-picker__done-check');
    ok.append(iconEl('check'));
    hero.append(img, ok);
    createView.append(hero);
    const nameRow = el('div', 'avatar-picker__done-name-row');
    nameRow.append(el('h2', 'avatar-picker__profile-name', persona.name),
      el('small', 'avatar-picker__friend-flag', '新好友'));
    createView.append(nameRow,
      el('p', 'avatar-picker__hint',
        `${persona.concept}。她的样子记住了，以后都是这张脸。`));
    createView.append(el('p', 'avatar-picker__done-bubble',
      `“${createState.greeting}”`));
    const row = el('div', 'avatar-picker__done-actions');
    const later = el('button', 'avatar-picker__photo-btn m-press-soft', '先逛逛');
    later.type = 'button';
    later.addEventListener('click', () => { showView('wall'); renderWall(); });
    const chat = el('button', 'avatar-picker__gen-btn m-press', '去和她聊天');
    chat.type = 'button';
    chat.addEventListener('click', () => openChatWith(persona.id));
    row.append(later, chat);
    createView.append(row);
  }

  // ---------- 导入记录生成人设 ----------
  const importState = { stats: null, draft: null, fileName: '' };
  function openImport() {
    renderImport();
    showView('import');
  }
  function renderImport() {
    importView.replaceChildren();
    importView.append(el('p', 'avatar-picker__hint',
      '把微信/QQ 导出的聊天记录文件选进来，她的说话风格会在本机提炼成新好友人设。记录不出手机，解析完原文即弃。'));
    const fileInput2 = el('input');
    fileInput2.type = 'file';
    fileInput2.accept = '.txt,.html,.htm,text/plain,text/html';
    fileInput2.hidden = true;
    fileInput2.setAttribute('aria-label', '选择聊天记录文件');
    const pickFile = () => fileInput2.click();
    importView.append(
      actionRow('chat', '微信聊天记录', '先在微信里导出为文件，再选进来', pickFile),
      actionRow('chat', 'QQ 聊天记录', '先在 QQ 里导出 txt/html，再选进来', pickFile),
      actionRow('image', '从文件导入',
        importState.fileName ? `已选 · ${importState.fileName}` : 'txt / html',
        pickFile),
      fileInput2,
    );
    fileInput2.addEventListener('change', async () => {
      const file = fileInput2.files?.[0];
      fileInput2.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        const stats = parseChatRecord(text);
        const draft = personaDraftFromRecord(stats);
        if (!draft.ok) { say(draft.error, 'error'); return; }
        importState.stats = stats;
        importState.draft = draft;
        importState.fileName = file.name;
        say(`读完了：${draft.summary}，人设草稿在下面，可改`, 'ok');
        renderImport();
      } catch (e) {
        say(e?.message || '这份记录没读成，换导出的 txt/html 再试', 'error');
      }
    });
    if (importState.draft) {
      const box = el('section', 'avatar-picker__import-draft');
      box.append(el('h3', 'avatar-picker__create-label', '她提炼出的人设 · 待确认'));
      const draftText = el('textarea', 'avatar-picker__create-desc');
      draftText.rows = 3; draftText.maxLength = 200;
      draftText.setAttribute('aria-label', '提炼出的人设草稿');
      draftText.value = importState.draft.concept;
      box.append(el('p', 'avatar-picker__hint', importState.draft.summary),
        draftText,
        el('p', 'avatar-picker__hint', '本地解析 · 记录不出手机 · 可逐条删改'));
      const row = el('div', 'avatar-picker__done-actions');
      const redo = el('button', 'avatar-picker__photo-btn m-press-soft', '不对，重来');
      redo.type = 'button';
      redo.addEventListener('click', () => {
        importState.stats = null; importState.draft = null; importState.fileName = '';
        renderImport();
      });
      const go = el('button', 'avatar-picker__gen-btn m-press', '就像她，生成形象');
      go.type = 'button';
      go.addEventListener('click', () => {
        openCreate({
          desc: draftText.value.trim() || importState.draft.concept,
          name: importState.draft.name || '',
        });
      });
      row.append(redo, go);
      box.append(row);
      importView.append(box);
    }
    importView.append(
      actionRow('shield', '隐私说明', '只在本机解析，不上传、不落盘原文', () => {
        say('记录只在这台手机内存里解析，关掉这页就没了；人设草稿你确认后才保存', 'ok');
      }),
      actionRow('trash', '删除导入记录',
        importState.draft ? '清掉已解析的草稿' : '解析后自动删原文', () => {
          importState.stats = null; importState.draft = null; importState.fileName = '';
          say('导入记录已清掉', 'ok');
          renderImport();
        }),
    );
  }

  // ---------- 绘制（订阅单源，输入框内容不被重建冲掉） ----------
  function paint() {
    if (destroyed) return;
    const state = store.getState();
    if (mode === 'assistant') {
      const a = store.currentAssistant();
      previewName.textContent = a.name;
      previewTag.textContent = a.photoGenerated ? 'AI 生成 · 照片生成她的形象'
        : a.kind === 'generated' ? 'AI 生成' : a.tag || '';
      renderWall();
      companionHandle?.refresh();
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
          b.setAttribute('aria-label', on ? '正在用的生成图' : '启用这张生成图');
          const img = el('img', 'avatar-picker__tile-img');
          img.src = g.src; img.alt = ''; img.loading = 'lazy';
          const check = el('span', 'avatar-picker__tile-mark');
          check.append(iconEl('check'));
          b.append(img, check, el('span', 'avatar-picker__tile-name',
            on ? '使用中' : g.origin === 'photo' ? 'AI 生成 · 点选启用' : '点选启用'));
          b.addEventListener('click', () => {
            try { store.selectGenerated(g.id); say('已启用这张生成图', 'ok'); }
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
      if (currentView === 'profile' && profileFriendId
        && document.activeElement?.dataset?.personaEdit !== '1') {
        renderProfile(profileFriendId, { keepScroll: true });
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
    openAdd() { if (mode === 'assistant') { showView('add'); renderAdd(); } },
    update(next = {}) {
      if (destroyed) return;
      if (next.theme) theme = next.theme === 'nova' ? 'nova' : 'xiaotao';
      if (next.llm) props.llm = next.llm;
      if (next.proactive) props.proactive = next.proactive;
      paint();
      if (mode === 'assistant' && next.openProfileId
        && next.openProfileId !== profileFriendId) {
        openProfile(next.openProfileId);
      }
    },
    destroy() {
      destroyed = true;
      unsubscribe();
      closeCall();
      stageHandle?.destroy?.();
      root.replaceChildren();
      root.classList.remove('avatar-picker');
    },
  };
}
