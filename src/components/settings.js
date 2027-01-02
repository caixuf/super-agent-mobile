// C11 「我的」低密度首屏（头像昵称/亲密度/形象·朋友圈·记忆·设置）
// + 设置二级页（菜单→详情页：主题/模型 API/连接/私密/权限/心情/
// 图标/提示词/本地数据），技术内容不摊首屏（只装配：
// 供应商区 settings-provider.js、配置卡状态机 settings-config.js、
// 备份区 settings-backup.js）。契约 docs/frontend-components-contract.md §3 C11。
// 安全硬线：已存 key/token 永不回填 DOM（留空+「已保存，留空不改」
// 占位，不展示尾号），保存时才从 store 读原值透传；只进请求头，
// 不进 URL/状态文案/日志，错误只报状态码分类不回显响应体；眼睛只看
// 刚输入值，10 秒/失焦/切后台/保存/测试/销毁立即掩码。
// props: { theme, onThemeChange(key) 必填（主题单写权归宿主，缺失禁用
//   明说）, onGoto(route), onConfigChange(info), onGoodnight?(),
//   counts?, storage?, assetsBase?, llm?, sync?, fetchImpl?, testTimeoutMs? }
//   counts/storage 来自 C02 store 真数据，缺失不编数字；llm/sync/fetchImpl
//   可注入（验收 harness），缺省走后端模块与全局 fetch。
// 隐私：私密模式经 llm.setPrivateMode 落盘（llm_cfg.privateMode 单一
// 真相源）并 onPrivateModeChange 通知壳层；清痕接 M8 clearTraces
// （session/all 二次确认，verified 才报清净）；无本地端点时私密拒绝
// 发送聊天，不走远程。返回 { update(nextProps), destroy() }。

import { llm as defaultLlm } from '../llm.js';
// R6/R8 真拆分：供应商区 / 配置卡状态机 / 备份区独立模块，本文件只装配。
import { mountProviderSection } from './settings-provider.js';
import { createConfigState } from './settings-config.js';
import { mountBackupSection } from './settings-backup.js';
import { mountPluginPackSection } from './settings-plugin-pack.js';
import { mountLocalLlmSection } from './settings-local-llm.js';
import { mountUpdateSection } from './settings-update.js';
import { clearTraces as defaultClearTraces } from '../modules/security.js';
import { sync as defaultSync } from '../api.js';
// 共享层收敛（R2 M4）：图标/el/field/fmtBytes 走 C14，卡内确认走 C12。
import { el, iconEl, fmtBytes, mountField } from './primitives.js';
import { resolveOutboundFetch } from '../modules/native-http.js';
import { providerById, providerTileText } from '../modules/providers.js';
import { mountInlineConfirm } from './states.js';
import { avatarStore } from '../modules/avatar.js';
import { emotion } from '../modules/emotion.js';
import { ASSISTANT_PRESETS } from '../modules/avatar.js';
import { customPersonaStore } from '../modules/custom-persona.js';
import { createMoments } from '../modules/moments.js';
import { mountCompanionSettings } from './companion-settings.js';
import { readWebToolsConfig, writeWebToolsConfig } from '../modules/web-tools.js';
import { readTtsMode, createGreeting } from '../modules/greeting.js';
import { createProactive } from '../modules/proactive.js';
import { APP_ICONS, currentAppIcon, savedAppIcon, setAppIcon } from '../modules/app-icon.js';
import {
  HARD_LINES, defaultSystemPrompt,
  getSystemPromptOverride, setSystemPromptOverride, resetSystemPrompt,
  systemPromptOverrideStatus,
} from '../modules/system-prompt.js';

const THEMES = {
  xiaotao: { name: '浅色', label: '浅色', desc: '暖灰白 · 精致克制', sub: '只换外观',
    hero: 'xiaotao-hero-crop.jpg', thumb: 'xiaotao-card-crop.jpg' },
  nova: { name: '深色', label: '深色', desc: '墨底陶土玫 · 一点暖金', sub: '只换外观',
    hero: 'presets/lanjie-candidate-hero.jpg', thumb: 'presets/lanjie-candidate-avatar.jpg' },
};

let uidSeq = 0;

export function mountSettings(root, props) {
  const ac = new AbortController();
  const { signal } = ac;
  const timers = new Set();
  const later = (fn, ms) => {
    const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
    timers.add(id);
    return id;
  };

  let p = { ...(props || {}) };
  let theme = p.theme === 'nova' ? 'nova' : 'xiaotao';
  const assetsBase = typeof p.assetsBase === 'string' ? p.assetsBase : 'assets/';
  const testTimeoutMs = Number(p.testTimeoutMs) > 0 ? Number(p.testTimeoutMs) : 8000;
  // 默认出站走原生流式桥绕 CORS（测试连接/发现），注入优先不变。
  // 通道明说（R16 P3 五处一口径）：transport 随 deps 下传，
  // 测试连接结果/发现 meta 明说实际通道，回落 web-fetch 受
  // CORS 约束不静默（旧 defaultFetch 静默回落口径已收）。
  const outbound = typeof p.fetchImpl === 'function'
    ? { fetchImpl: p.fetchImpl, transport: 'injected' }
    : resolveOutboundFetch();
  const fetchImpl = outbound.fetchImpl;
  const transport = outbound.transport;
  const uid = `st${++uidSeq}`;

  root.classList.add('settings');
  root.replaceChildren();

  // ---------- hero ----------
  const hero = el('section', 'settings__hero');
  const heroImg = el('img', 'settings__hero-img');
  heroImg.alt = '';
  heroImg.width = 350; heroImg.height = 320;
  const heroText = el('div', 'settings__hero-text');
  const heroName = el('h2', 'settings__hero-name');
  const heroNameTx = el('span', null, '');
  heroName.append(heroNameTx); // 无真实含义的 PRO 装饰角标已删（R2 黑话清零）
  const heroSub = el('p', 'settings__hero-sub');
  const heroPills = el('div', 'settings__hero-pills');
  const pillLlm = el('span', 'settings__pill');
  const pillSync = el('span', 'settings__pill');
  const pillPrivate = el('span', 'settings__pill');
  pillPrivate.hidden = true;
  heroPills.append(pillLlm, pillSync, pillPrivate);
  heroText.append(heroName, heroSub, heroPills);
  hero.append(heroText, heroImg);
  // 「我的」压缩版（v1.1）：大 hero 面板退场，资料行+状态一行
  // 承接身份与状态；hero DOM 只留作 pill 状态载体（配置状态机
  // setPill 单源不变），视觉隐藏不占屏。
  hero.classList.add('settings__hero--compact');
  hero.setAttribute('aria-hidden', 'true');

  function setPill(pill, kind, text) {
    pill.dataset.kind = kind;
    pill.replaceChildren(el('i', 'settings__dot'), document.createTextNode(text));
  }

  // ---------- 通用卡片骨架 ----------
  const chipOf = (iconName, cls = 'settings__card-chip') => {
    const chip = el('span', cls);
    chip.append(iconEl(iconName, { className: 'settings__icon' }));
    return chip;
  };
  function makeCard({ iconName, title, desc }) {
    const card = el('section', 'settings__card');
    const head = el('div', 'settings__card-head');
    const chip = chipOf(iconName);
    const badge = el('span', 'settings__badge');
    badge.setAttribute('role', 'status');
    head.append(chip, el('h3', 'settings__card-title', title), badge);
    const descEl = el('p', 'settings__card-desc', desc);
    const status = el('div', 'settings__status');
    status.setAttribute('aria-live', 'polite');
    status.hidden = true;
    card.append(head, descEl);
    return { card, badge, status, descEl };
  }

  function setBadge(badge, kind, text) {
    badge.dataset.kind = kind;
    badge.replaceChildren(el('i', 'settings__dot'), document.createTextNode(text));
  }

  const STATUS_ICON = { ok: 'check', warn: 'alert', error: 'alert', info: 'info', busy: 'refresh' };
  function setStatus(box, { kind, title, detail, techDetail }) {
    box.hidden = false;
    box.dataset.kind = kind;
    const ic = iconEl(STATUS_ICON[kind] || 'info', { className: 'settings__icon settings__status-icon' });
    if (kind === 'busy') ic.classList.add('settings__spin');
    const tx = el('div', 'settings__status-tx');
    tx.append(el('b', null, title));
    if (detail) tx.append(el('span', null, detail));
    // 英文技术串/上游原文不上屏面（R4 体验 P1）：折叠进技术详情可查。
    if (techDetail) {
      const det = el('details', 'settings__status-detail');
      det.append(el('summary', 'settings__status-detail-summary', '技术详情'));
      det.append(el('span', 'settings__status-detail-body', String(techDetail)));
      tx.append(det);
    }
    box.replaceChildren(ic, tx);
    // 列表页点测一下/切换时反馈必须在列表页可见：详情状态镜像一份
    // 到列表页状态行，不许写进隐藏页静默（体验席阻塞）。
    if (llmCardRef && box === llmCardRef.status
      && inModelView
      && modelListStatusRef) {
      modelListStatusRef.hidden = false;
      modelListStatusRef.dataset.kind = kind;
      modelListStatusRef.replaceChildren(
        ...[...box.childNodes].map((n) => (typeof n.cloneNode === 'function'
          ? n.cloneNode(true)
          : document.createTextNode(n.textContent || ''))));
      // 成功/提示反馈自动收起（R2）：不常驻冒充刚发生的事；
      // 错误/警告留着等处理。
      if (modelListStatusTimer) clearTimeout(modelListStatusTimer);
      modelListStatusTimer = (kind === 'ok' || kind === 'info')
        ? later(() => { modelListStatusRef.hidden = true; }, 5000)
        : null;
    } else if (modelListStatusRef && box === modelListStatusRef) {
      if (modelListStatusTimer) clearTimeout(modelListStatusTimer);
      modelListStatusTimer = (kind === 'ok' || kind === 'info')
        ? later(() => { modelListStatusRef.hidden = true; }, 5000)
        : null;
    }
  }
  let modelListStatusRef = null;
  let modelListStatusTimer = null;
  let inModelView = false;
  // 缓存时间戳中文格式（R4 P2）：与全 App「12月21日」口径一致，
  // 不用美式 toLocaleString。跨年才带年份。
  function fmtCacheTime(ts) {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '时间未知';
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const year = d.getFullYear() !== new Date().getFullYear() ? `${d.getFullYear()}年` : '';
    return `${year}${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`;
  }

  // ---------- 表单字段：C14 mountField 单份（含 secret 眼睛/掩码/粘贴去空格） ----------
  const fieldHandles = [];
  function makeField({ id, label, hint, secret, placeholder, inputMode, secretLabel }) {
    const wrap = el('div', 'settings__field');
    const handle = mountField(wrap, {
      id, label, hint, secret, secretLabel, placeholder, inputMode,
    });
    fieldHandles.push(handle);
    return {
      wrap, input: handle.input, hintEl: handle.hintEl,
      setError: msg => handle.setError(msg),
      remask: () => handle.remask(),
      syncSecretBtns: () => handle.syncSecretBtns(),
    };
  }

  function makeButtons({ saveLabel, testLabel, clearLabel }) {
    const row = el('div', 'settings__btn-row');
    const saveBtn = el('button', 'settings__btn settings__btn--primary', saveLabel);
    saveBtn.type = 'button';
    const testBtn = el('button', 'settings__btn settings__btn--ghost');
    testBtn.type = 'button';
    testBtn.append(iconEl('refresh', { className: 'settings__icon' }), document.createTextNode(testLabel));
    const clearBtn = el('button', 'settings__btn settings__btn--danger-ghost', clearLabel);
    clearBtn.type = 'button';
    // 放弃未保存修改（R5 体验 P2）：坏改动切走再回来原样保留时，
    // 给一条恢复已保存配置的路；无改动时隐藏不占位。
    const discardBtn = el('button', 'settings__btn settings__btn--ghost', '放弃修改');
    discardBtn.type = 'button';
    discardBtn.hidden = true;
    row.append(saveBtn, testBtn, discardBtn, clearBtn);
    // 卡内确认条：C12 mountInlineConfirm 单份（原私造 confirm 结构已删）
    const confirm = el('div');
    const confirmHandle = mountInlineConfirm(confirm, {
      className: 'settings__confirm', okLabel: '确认清除', cancelLabel: '取消', danger: true,
    });
    return {
      row, saveBtn, testBtn, clearBtn, discardBtn, confirm,
      confirmTx: confirmHandle.tx,
      confirmYes: confirmHandle.okBtn,
      confirmNo: confirmHandle.cancelBtn,
    };
  }

  // ---------- 主题选择（设计稿 v2 屏6：列表行+桃粉对勾，无红框/图片卡） ----------
  const themeCard = makeCard({
    iconName: 'moon', title: '外观',
    desc: '换主题不换人，好友形象不受影响。切换立即生效。',
  });
  themeCard.badge.remove();
  themeCard.card.classList.add('settings__card--list');
  const themeGroup = el('div', 'settings__theme-pick');
  themeGroup.setAttribute('role', 'radiogroup');
  themeGroup.setAttribute('aria-label', '选择主题');
  const themeBtns = {};
  for (const key of Object.keys(THEMES)) {
    const t = THEMES[key];
    const btn = el('button', 'settings__theme-opt');
    btn.type = 'button';
    btn.setAttribute('role', 'radio');
    btn.dataset.themePick = key;
    const tx = el('span', 'settings__theme-tx');
    tx.append(el('b', null, THEMES[key].label),
      el('small', null, t.desc));
    const check = el('span', 'settings__theme-check');
    check.append(iconEl('check', { className: 'settings__icon' }));
    btn.append(tx, check);
    btn.addEventListener('click', () => applyTheme(key, true), { signal });
    themeBtns[key] = btn;
    themeGroup.append(btn);
  }
  themeGroup.addEventListener('keydown', (e) => {
    const keys = Object.keys(THEMES);
    const cur = keys.indexOf(theme);
    let next = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = keys[(cur + 1) % keys.length];
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = keys[(cur + keys.length - 1) % keys.length];
    else if (e.key === 'Home') next = keys[0];
    else if (e.key === 'End') next = keys[keys.length - 1];
    if (next) {
      e.preventDefault();
      applyTheme(next, true);
      themeBtns[next].focus();
    }
  }, { signal });
  const themeNow = el('p', 'settings__theme-now');
  themeNow.setAttribute('aria-live', 'polite');
  themeCard.card.append(themeGroup, themeNow);

  // 设计稿 v2：设置页底部「说晚安」入口删掉，晚安只归陪伴设置
  // 「节奏」分组普通列表行（companion-settings），与早安同级。

  function applyTheme(key, fromUser) {
    // onThemeChange 必填契约（R3 P2-1）：无回调时用户点主题不许只改本屏
    // UI 假装已切——保持当前主题、禁用主题钮并明说缺回调。
    const hasThemeCb = typeof p.onThemeChange === 'function';
    if (fromUser && !hasThemeCb) {
      for (const btn of Object.values(themeBtns)) btn.disabled = true;
      themeNow.textContent = `当前：${THEMES[theme].label}（主题切换需要宿主回调 onThemeChange，未接入时不可切换）`;
      console.error('[settings] onThemeChange 必填：无回调，主题未切换');
      return;
    }
    theme = key === 'nova' ? 'nova' : 'xiaotao';
    const t = THEMES[theme];
    // 主题单写权（R2 M7）：settings 只同步本屏 UI，用户切换经 onThemeChange
    // 回调装配层统一落 body[data-theme]+meta+持久化+store；update 路径同理
    // 不直写 DOM，避免 meta/storage 与 body 不一致的双头写。
    heroImg.src = assetsBase + t.hero;
    heroNameTx.textContent = t.name;
    heroSub.textContent = t.sub;
    for (const [k, btn] of Object.entries(themeBtns)) {
      const on = k === theme;
      btn.setAttribute('aria-checked', String(on));
      btn.tabIndex = on ? 0 : -1;
      btn.dataset.on = String(on);
    }
    for (const btn of Object.values(themeBtns)) btn.disabled = !hasThemeCb;
    // 对勾已标当前，不再复读「当前：浅色」；无回调才明说不可切。
    themeNow.hidden = hasThemeCb;
    themeNow.textContent = hasThemeCb ? ''
      : `当前：${t.label}（主题切换需要宿主回调 onThemeChange，未接入时不可切换）`;
    paintSettingsValues();
    if (fromUser) p.onThemeChange(theme);
  }

  // ---------- 模型 API：列表页（状态卡+分组行）/ 详情子页 ----------
  // 2027-01-02 重做（用户「模型界面好垃圾」）：旧版供应商胶囊墙+
  // 表单全摊一页。现列表页只看状态与选家，填 key/选模型/保存
  // 测试全进供应商详情子页（与波5子界面同导航：showView+backTo）。
  // llmCard 只作详情容器与 badge/status 载体（状态机口径不变）。
  const llmCard = makeCard({
    iconName: 'key', title: '用自己的模型 API',
    desc: '填你自己的模型 API 就能真聊真记；记忆库本体不出手机，发给模型的只有当次对话与本地找到的相关记忆。',
  });
  const llmBase = makeField({
    id: `${uid}-llm-base`, label: 'API 地址', inputMode: 'url',
    placeholder: 'https://api.example.com/v1',
    hint: '',
  });
  const llmModel = makeField({
    id: `${uid}-llm-model`, label: '模型名', placeholder: '填 key 后点选，或手填',
    hint: '',
  });
  const llmKey = makeField({
    id: `${uid}-llm-key`, label: 'API Key', secret: true, secretLabel: 'API Key',
    placeholder: '粘贴你的 API Key',
    hint: '',
  });
  const llmBtns = makeButtons({ saveLabel: '保存并测试', testLabel: '测试连接', clearLabel: '清除' });
  // 供应商区在 settings-provider.js、配置卡状态机在 settings-config.js；
  // 本文件只装配。llmStateRef/privateMode 先声明供回调闭包引用。
  let llmStateRef = null;
  let llmCardRef = null; // 列表页反馈镜像用（setStatus 定义在前）
  const llmStoreRef = p.llm || defaultLlm;
  let privateMode = typeof p.privateMode === 'boolean'
    ? p.privateMode
    : llmStoreRef.privateMode === true;
  // 私密 unknown 态（R10-3）：llm 配置损坏/未水合时 privateMode
  // bool 显示关，但闸必须 fail-closed——测试连接/发现同拦明说，
  // 与 llm/discover 口径一致。直看 llm 真相源：props.privateMode
  // 是宿主从 llm.privateMode 派生的 bool，unknown 时同样为 false，
  // 靠 props 永远看不见 unknown 态。
  const isPrivateModeUnknown = () => llmStoreRef.privateModeUnknown === true;
  const modelListStatus = el('div', 'settings__status settings__model-list-status');
  modelListStatus.setAttribute('aria-live', 'polite');
  modelListStatus.hidden = true;
  modelListStatusRef = modelListStatus;
  const providerSection = mountProviderSection({
    listStatusBox: modelListStatus,
    signal, later, setStatus, fmtCacheTime, fetchImpl, transport,
    fields: { base: llmBase, key: llmKey, model: llmModel },
    statusBox: llmCard.status,
    getStore: () => llmStateRef?.store || p.llm || defaultLlm,
    isPrivateMode: () => privateMode, isPrivateModeUnknown,
    onStateChange: () => llmStateRef?.refresh(),
    onProfileSwitched: () => {
      llmStateRef?.fillFromStore({ keepStatus: true });
      llmStateRef?.refresh();
    },
    onOpenProvider: (provider) => {
      const detail = views.get('model-detail');
      if (detail) {
        detail.title = provider.label;
        const titleEl = detail.wrap.querySelector('.settings__page-title');
        if (titleEl) titleEl.textContent = provider.label;
      }
      showView('model-detail', 'model');
    },
    // 进供应商详情先定表单基线（R2）：预填值不算用户改动，
    // 不误报「有未保存修改」；进当前家基线=已保存快照。
    onEnterProviderForm: (isCurrentSaved) => {
      llmStateRef?.setFormBaseline({ fromSnapshot: !!isCurrentSaved });
    },
    onProviderHeadChange: (provider) => {
      const detail = views.get('model-detail');
      if (detail && provider) {
        detail.title = provider.label;
        const titleEl = detail.wrap.querySelector('.settings__page-title');
        if (titleEl) titleEl.textContent = provider.label;
      }
    },
  });
  // 详情子页内容：供应商头（+状态徽章）→ 这家已保存 → 地址 →
  // Key → 模型列表 → 模型名 → 保存并测试/测试/清除 → 状态反馈。
  providerSection.detailHead.querySelector('.settings__provider-head-top').append(llmCard.badge);
  const llmBtnNote = el('p', 'settings__hint settings__btn-note',
    '「保存并测试」存下再测；「测试连接」只测不存。');
  llmCard.card.replaceChildren(providerSection.detailHead,
    providerSection.detailSaved,
    llmBase.wrap, llmKey.wrap,
    providerSection.modelPanel, llmModel.wrap,
    llmBtns.row, llmBtnNote, llmBtns.confirm, llmCard.status);
  llmCard.card.classList.add('settings__model-detail');
  llmCardRef = llmCard;

  // 列表页顶部状态卡：当前供应商+模型+连接状态一眼清，带测试钮。
  const modelStatusCard = el('section', 'settings__model-status');
  const modelStatusMain = el('button', 'settings__model-status-main m-press-soft');
  modelStatusMain.type = 'button';
  modelStatusMain.setAttribute('aria-label', '当前模型，点进供应商详情');
  const modelStatusTile = el('span', 'settings__provider-tile settings__provider-tile--big', '?');
  modelStatusTile.setAttribute('aria-hidden', 'true');
  const modelStatusTx = el('span', 'settings__model-status-tx');
  const modelStatusName = el('b', 'settings__model-status-name', '还没配置模型');
  const modelStatusModel = el('small', 'settings__model-status-model',
    '不填也能本地记，填好就能真聊');
  modelStatusTx.append(modelStatusName, modelStatusModel);
  const modelStatusPill = el('span', 'settings__badge');
  modelStatusPill.setAttribute('role', 'status');
  modelStatusMain.append(modelStatusTile, modelStatusTx, modelStatusPill,
    iconEl('chev', { className: 'settings__icon settings__chev' }));
  const modelStatusFoot = el('div', 'settings__model-status-foot');
  const modelStatusLine = el('span', 'settings__model-status-line');
  const modelTestBtn = el('button', 'settings__model-test-btn m-press-soft');
  modelTestBtn.type = 'button';
  modelTestBtn.append(iconEl('refresh', { className: 'settings__icon' }),
    document.createTextNode('测一下'));
  modelStatusFoot.append(modelStatusLine, modelTestBtn);
  modelStatusCard.append(modelStatusMain, modelStatusFoot);
  const openProviderRow = (providerId) => {
    const row = root.querySelector(`[data-provider-id="${providerId}"]`);
    if (row) row.click();
    else showView('model-detail', 'model');
  };
  modelStatusMain.addEventListener('click', () => {
    const cfg = llmStoreRef.cfg || {};
    openProviderRow(providerById(cfg.providerId || cfg.presetId)?.id || 'minimax-cn');
  }, { signal });
  modelTestBtn.addEventListener('click', () => {
    // 没配好/有未保存草稿：进详情处理，不在列表页测一份假的。
    if (!llmStateRef?.configured || llmStateRef?.dirty) {
      const cfg = llmStoreRef.cfg || {};
      openProviderRow(providerById(cfg.providerId || cfg.presetId)?.id || 'minimax-cn');
      return;
    }
    llmBtns.testBtn.click();
  }, { signal });
  function paintModelStatus() {
    const cfg = (llmStateRef?.store || llmStoreRef).cfg || {};
    const provider = providerById(cfg.providerId || cfg.presetId);
    const st = llmStateRef;
    modelStatusTile.textContent = provider ? providerTileText(provider) : '桃';
    modelStatusTile.classList.toggle('settings__provider-tile--duo',
      modelStatusTile.textContent.length > 1);
    modelStatusName.textContent = provider?.label
      || (cfg.base ? '自定义供应商' : '还没配置模型');
    modelStatusModel.textContent = cfg.model
      ? cfg.model
      : (cfg.base || cfg.key ? '还差一点，点进这家补齐'
        : '不填也能本地记，填好就能真聊');
    let kind = 'muted'; let pill = '未配置'; let line = '';
    if (st?.testing) { kind = 'busy'; pill = '测试中…'; line = '正在向这家发一个只读请求…'; }
    else if (st?.lastTest?.ok && !st.dirty) {
      kind = 'ok'; pill = '已连接'; line = `上次测试 ${st.lastTest.at} 通过，可以直接聊。`;
    } else if (st?.lastTest && !st.dirty) {
      kind = 'error'; pill = '连接异常';
      line = `上次测试没通（${st.lastTest.label}），点进这家看原因。`;
    } else if (st?.dirty) { kind = 'warn'; pill = '有未保存修改'; line = '详情页里有改动还没保存。'; }
    else if (st?.configured && privateMode) {
      kind = 'warn'; pill = '私密暂停'; line = '私密模式开着，远程模型暂停；配置没有丢。';
    } else if (st?.configured) {
      kind = 'info'; pill = '还没测试'; line = '点「测一下」确认真的能通。';
    } else if (cfg.base || cfg.key || cfg.model) {
      kind = 'warn'; pill = '配置不完整'; line = '';
    } else { pill = ''; line = ''; }
    // 空态只说一遍（R3）：名称已说还没配置，pill/脚行不再复读；
    // 「测一下」只在真能测时出现，未配置不给假按钮。
    modelStatusPill.hidden = !pill;
    if (pill) setBadge(modelStatusPill, kind, pill);
    modelStatusLine.textContent = line;
    const canTest = !!st?.testing || (!!st?.configured && !st?.dirty);
    modelTestBtn.hidden = !canTest;
    modelTestBtn.disabled = !!st?.testing;
    modelStatusFoot.hidden = !line && !canTest;
    modelTestBtn.lastChild.textContent = st?.testing ? '测试中…' : '测一下';
  }

  // ---------- 主机卡: 呈现收敛(R1 P1 双入口) ----------
  // 连接/配对的唯一入口是连接中心; 这里只展示状态 + 跳转。旧同步地址表单
  // 折进「高级」保留能力(日程主机任务仍读这份配置), 不再与连接中心并列抢填。
  const syncCard = makeCard({
    iconName: 'sync', title: '连接主机（可选增强）',
    desc: '连上家里电脑，她能借主机干活；不连不影响日常用。',
  });
  const syncBase = makeField({
    id: `${uid}-sync-base`, label: '主机地址', inputMode: 'url',
    placeholder: 'http://100.x.x.x:8765',
    hint: '局域网 / Tailscale 都行。',
  });
  const syncToken = makeField({
    id: `${uid}-sync-token`, label: '连接密码（主机给你的，只存本机，可选）', secret: true, secretLabel: '连接密码',
    placeholder: '留空则不带鉴权',
    hint: '主机开了鉴权才需要填；只存这台手机。',
  });
  const syncBtns = makeButtons({ saveLabel: '保存同步配置', testLabel: '测试连接', clearLabel: '清除' });
  const syncSummary = el('p', 'settings__hint settings__sync-summary',
    '还没连主机。');
  const syncActions = el('div', 'settings__btn-row');
  const syncGotoBtn = el('button', 'settings__btn settings__btn--primary', '去连接中心配对');
  syncGotoBtn.type = 'button';
  syncGotoBtn.addEventListener('click', () => goto('connect'), { signal });
  // 高级钮给按钮面+展开箭头（R4 UI）：白卡上白钮等于没面，
  // 可点性不靠猜；箭头随展开旋转。
  const syncAdvancedBtn = el('button',
    'settings__btn settings__btn--ghost settings__sync-advanced-btn');
  syncAdvancedBtn.type = 'button';
  syncAdvancedBtn.setAttribute('aria-expanded', 'false');
  const syncAdvancedTx = el('span', null, '高级：直接填同步地址');
  syncAdvancedBtn.append(syncAdvancedTx,
    iconEl('chev', { className: 'settings__icon settings__sync-advanced-chev' }));
  const syncAdvanced = el('div', 'settings__sync-advanced');
  syncAdvanced.hidden = true;
  syncAdvanced.append(
    el('p', 'settings__hint', '给日程页主机任务用的，一般不用填。'),
    syncBase.wrap, syncToken.wrap, syncBtns.row, syncBtns.confirm,
  );
  syncAdvancedBtn.addEventListener('click', () => {
    const open = syncAdvanced.hidden;
    syncAdvanced.hidden = !open;
    syncAdvancedBtn.setAttribute('aria-expanded', String(open));
    syncAdvancedTx.textContent = open ? '收起高级同步设置' : '高级：直接填同步地址';
  }, { signal });
  syncActions.append(syncGotoBtn, syncAdvancedBtn);
  syncCard.card.classList.add('settings__card--list');
  syncSummary.classList.add('settings__status-card');
  syncCard.badge.remove(); // 状态只在摘要行说一遍
  // 下半屏补真内容（R5 UI）：连上后能干什么，与连接中心同口径
  const syncPerks = el('div', 'settings__host-perks');
  for (const [label, value] of [
    ['重活派给主机', '多子代理并行 · 长任务'],
    ['记忆同步', '加密同步到主机'],
    ['主机不在时', '独立助理照常'],
  ]) {
    const r = el('div', 'settings__host-perk');
    r.append(el('span', null, label), el('span', null, value));
    syncPerks.append(r);
  }
  syncCard.card.append(syncSummary, syncActions, syncPerks,
    syncAdvanced, syncCard.status);

  // ---------- 数据与私密(路线图隐私原则) ----------
  const privacyCard = makeCard({
    iconName: 'shield', title: '数据与私密',
    desc: '开关即时生效。',
  });
  function flowRow(iconName, where, what) {
    const row = el('div', 'settings__flow-row');
    const chip = chipOf(iconName, 'settings__flow-chip');
    const tx = el('div', 'settings__flow-tx');
    const whatEl = el('span', null, what);
    tx.append(el('b', null, where), whatEl);
    row.append(chip, tx);
    return { row, whatEl };
  }
  const flowModel = flowRow('send', '发给模型 API',
    '当次对话 + 相关记忆，发给你填的那个地址。');
  const flowLocal = flowRow('lock', '只留本地',
    '记忆库、附件、key，只存这台手机。');
  const flowHost = flowRow('home', '连主机时',
    '只在你自己的设备之间流动。');
  const flowList = el('div', 'settings__flow');
  flowList.append(flowModel.row, flowLocal.row, flowHost.row);

  const privateRow = el('div', 'settings__switch-row');
  const privateTx = el('div', 'settings__switch-tx');
  privateTx.append(
    el('b', null, '私密模式'),
    el('small', null, '开后暂停记忆写入，聊天不走远程。'),
  );
  const privateSwitch = el('button', 'settings__switch');
  privateSwitch.type = 'button';
  privateSwitch.setAttribute('role', 'switch');
  privateSwitch.setAttribute('aria-label', '私密模式');
  privateSwitch.append(el('i', 'settings__switch-knob'));
  privateRow.append(privateTx, privateSwitch);

  const autoMemRow = el('div', 'settings__switch-row');
  const autoMemTx = el('div', 'settings__switch-tx');
  autoMemTx.append(
    el('b', null, '自动记住'),
    el('small', null, '学到的事直接记住，不用逐条确认。'),
  );
  const autoMemSwitch = el('button', 'settings__switch');
  autoMemSwitch.type = 'button';
  autoMemSwitch.setAttribute('role', 'switch');
  autoMemSwitch.setAttribute('aria-label', '自动记住');
  autoMemSwitch.append(el('i', 'settings__switch-knob'));
  autoMemRow.append(autoMemTx, autoMemSwitch);

  const backupSection = mountBackupSection({
    signal, later, uid, setStatus, fmtCacheTime,
    getProps: () => p,
    onImported: () => renderStorageSub(),
  });
  const backupBox = backupSection.box;
  const pluginPackSection = mountPluginPackSection({
    signal, setStatus,
    getProps: () => p,
    onChanged: () => { renderStorageSub(); },
  });
  const pluginPackBox = pluginPackSection.box;

  const tracesBtns = makeButtons({ saveLabel: '清除对话痕迹', testLabel: 'x', clearLabel: 'x' });
  tracesBtns.testBtn.remove(); tracesBtns.clearBtn.remove(); tracesBtns.discardBtn.remove();
  tracesBtns.saveBtn.className = 'settings__btn settings__btn--ghost settings__btn--traces';
  tracesBtns.saveBtn.replaceChildren(iconEl('trash', { className: 'settings__icon' }), document.createTextNode('清除对话痕迹'));
  const tracesAllBtn = el('button', 'settings__btn settings__btn--danger-ghost settings__btn--traces');
  tracesAllBtn.type = 'button';
  tracesAllBtn.replaceChildren(iconEl('trash', { className: 'settings__icon' }), document.createTextNode('清除全部本机数据'));
  tracesBtns.row.append(tracesAllBtn);
  // 设计稿 v2 屏11：私密 / 备份 / 贴贴包分组，不再一锅烩；
  // 清除痕迹收底部红色行（确认仍走卡内确认条）。
  privacyCard.card.classList.add('settings__card--list');
  const groupTitle = (text) => el('h3', 'settings__group-title settings__group-title--in', text);
  tracesBtns.row.classList.add('settings__danger-rows');
  // 私密警告独立盒（R5 体验）：不与清痕/自动记住共用反馈盒，
  // 次要成功反馈顶不掉「聊天发不出去」这个最重要状态。
  const privacyWarnBox = el('div', 'settings__status settings__private-warn');
  privacyWarnBox.setAttribute('aria-live', 'polite');
  privacyWarnBox.hidden = true;
  privacyCard.card.append(
    groupTitle('私密'), flowList, privateRow, autoMemRow,
    groupTitle('备份'), backupBox,
    groupTitle('贴贴包'), pluginPackBox,
    tracesBtns.row, tracesBtns.confirm, privacyWarnBox, privacyCard.status);

  const hasLocalEndpoint = () => !!(llmStoreRef.cfg && llmStoreRef.cfg.localBase);

  function renderPrivacy() {
    const autoMem = llmStoreRef.cfg?.memoryAutoRemember !== false;
    autoMemSwitch.setAttribute('aria-checked', String(autoMem));
    autoMemSwitch.dataset.on = String(autoMem);
    privateSwitch.setAttribute('aria-checked', String(privateMode));
    privateSwitch.dataset.on = String(privateMode);
    setBadge(privacyCard.badge, privateMode || isPrivateModeUnknown() ? 'warn' : 'muted',
      privateMode ? '私密开着'
        : isPrivateModeUnknown() ? '状态未确认 · 按私密开处理' : '私密关着');
    pillPrivate.hidden = !privateMode;
    if (privateMode) setPill(pillPrivate, 'warn', '私密模式 · 本地');
    flowModel.whatEl.textContent = privateMode
      ? (hasLocalEndpoint()
        ? '私密开着：聊天只走手机上的本地模型。'
        : '私密开着：聊天不会发给外面的服务。')
      : '当次对话 + 相关记忆，发给你填的那个地址。';
    flowHost.whatEl.textContent = syncStateRef?.configured
      ? '只在你自己的设备之间流动。'
      : '还没连主机，这条不发生。';
  }
  let syncStateRef = null;
  // 连接主机右值三态（R6 体验）：已连接只认真探活（connectState
  // connected，与抽屉同口径），配过没连上老实报已配置未连接，
  // 不把「已配置」借「已连接」的名。账号页与设置菜单共用一份。
  const hostStateText = () => {
    if (p.connectState === 'connected') return '已连接';
    const configured = !!syncStateRef?.configured
      || ['connecting', 'offline', 'auth-failed'].includes(p.connectState);
    return configured ? '已配置未连接' : '未配置';
  };
  // 私密反馈单源（R4 双席）：人话一遍、成功自动收、警告按当前
  // 状态派生——跨页关掉/设好本地模型后旧盒子不许还挂着说假话。
  const privateBoxTimers = new WeakMap();
  const PRIVATE_WARN = {
    kind: 'warn', title: '没设本地模型，聊天现在发不出去',
    detail: '去「本地模型」设好就能聊，不会偷走远程。',
  };
  function armPrivateBoxAutoHide(box, kind) {
    const old = privateBoxTimers.get(box);
    if (old) { clearTimeout(old); privateBoxTimers.delete(box); }
    // 成功/提示反馈 4.5 秒自动收，不常驻；警告与失败留着等处理，
    // 状态一变由 syncPrivateBox 立即更新/收起。收起后按真状态
    // 对账：仍成立的警告回来，不被一条瞬时反馈冲没。
    if (kind === 'ok' || kind === 'info') {
      privateBoxTimers.set(box, later(() => {
        box.hidden = true;
        syncPrivateBox(box);
      }, 4500));
    }
  }
  function showPrivateStatus(box = privacyCard.status) {
    // 警告归独立盒（syncPrivateBoxes 派生），反馈盒只报刚拨的
    // 结果并自动收，不再与警告抢同一个盒子。
    const st = privateMode
      ? { kind: 'info', title: '私密模式已开启',
          detail: hasLocalEndpoint()
            ? '聊天只走本地模型，她先不记新事；关掉就恢复。'
            : '她先不记新事；关掉就恢复。' }
      : { kind: 'info', title: '私密模式已关闭',
          detail: '恢复正常聊天，她也会继续记新事。' };
    setStatus(box, st);
    armPrivateBoxAutoHide(box, st.kind);
  }
  // 警告盒按当前真状态派生：成立就挂、不成立就收，
  // 与任何反馈互不干扰（R5 体验）。
  function syncPrivateWarnBox(box) {
    if (!box) return;
    if (privateMode && !hasLocalEndpoint()) {
      if (box.hidden || box.dataset.kind !== 'warn') setStatus(box, PRIVATE_WARN);
    } else {
      box.hidden = true;
    }
  }
  // 进页对账反馈盒：过期错误清掉；刚拨完的反馈不被对账冲掉。
  function syncPrivateBox(box, { fromEnter = false } = {}) {
    if (!box) return;
    if (fromEnter && box.dataset.kind === 'error') box.hidden = true;
    if (box.dataset.kind === 'warn') box.hidden = true; // 警告已独立成盒
  }
  function syncPrivateBoxes(opts) {
    syncPrivateWarnBox(privacyWarnBox);
    syncPrivateWarnBox(accountWarnStatus);
    syncPrivateBox(privacyCard.status, opts);
    syncPrivateBox(accountPrivateStatus, opts);
  }

  autoMemSwitch.addEventListener('click', async () => {
    const next = !(llmStoreRef.cfg?.memoryAutoRemember !== false);
    try {
      if (typeof llmStoreRef.setMemoryAutoRemember !== 'function') throw new Error('no-backend');
      await llmStoreRef.setMemoryAutoRemember(next);
    } catch {
      setStatus(privacyCard.status, {
        kind: 'error', title: '自动记住没切成',
        detail: '本机存储暂时不可用，状态保持不变，稍后再试。',
      });
      return;
    }
    if (next) { try { p.memory?.promoteAutoCandidates?.(); } catch { /* 转正失败不阻断开关 */ } }
    renderPrivacy();
    setStatus(privacyCard.status, next
      ? { kind: 'info', title: '自动记住已开启', detail: '聊天里学到的事直接记住；冲突的仍会让你裁决。' }
      : { kind: 'info', title: '自动记住已关闭', detail: '新学到的事会先待确认，你确认后才生效。' });
    armPrivateBoxAutoHide(privacyCard.status, 'info');
    if (typeof p.onConfigChange === 'function') p.onConfigChange();
  }, { signal });

  // 私密切换单源：数据与私密页开关与账号页真开关共用（R2 顺手，
  // 账号页不再是跳走的目录行）。
  // 反馈写拨开关的那一页（R3 体验阻塞 1）：账号页拨就在账号页
  // 说后果/失败，不写进隐藏的数据与私密页。
  async function togglePrivateMode(from = 'privacy') {
    const box = from === 'account' && accountPrivateStatus
      ? accountPrivateStatus : privacyCard.status;
    const next = !privateMode;
    try {
      if (typeof llmStoreRef.setPrivateMode !== 'function') throw new Error('no-backend');
      await llmStoreRef.setPrivateMode(next);
    } catch {
      setStatus(box, {
        kind: 'error', title: '私密模式没切成',
        detail: '本机存储暂时不可用，状态保持不变，稍后再试。',
      });
      return;
    }
    privateMode = next;
    if (privateMode) {
      llmKey.remask(); syncToken.remask(); providerSection.cancelDiscovery();
      llmStateRef?.abortInflight(); syncStateRef?.abortInflight();
    }
    renderPrivacy();
    paintProfile(); // 首屏异常细提示随私密开关即时收放
    llmStateRef?.refresh(); // pill 同步「已配置 · 私密暂停远程」，不报未配置
    showPrivateStatus(box);
    syncPrivateBoxes(); // 另一页的盒子同账，不留过期警告
    if (from === 'account') paintAccount();
    if (typeof p.onPrivateModeChange === 'function') p.onPrivateModeChange(privateMode);
  }
  privateSwitch.addEventListener('click', () => { void togglePrivateMode(); },
    { signal });

  let tracesScope = 'session';
  tracesBtns.saveBtn.addEventListener('click', () => {
    tracesScope = 'session';
    tracesBtns.confirmTx.textContent = '清除这台手机上的对话记录；记忆库不动，要删记忆去「记忆管理」。';
    tracesBtns.confirm.hidden = false;
    tracesBtns.confirmNo.focus();
  }, { signal });
  tracesAllBtn.addEventListener('click', () => {
    tracesScope = 'all';
    tracesBtns.confirmTx.textContent = '清除全部本机数据：记忆库、秘书数据、附件、API Key / 连接密码、连接配置全部删除且不可恢复。确定吗？';
    tracesBtns.confirm.hidden = false;
    tracesBtns.confirmNo.focus();
  }, { signal });
  tracesBtns.confirmNo.addEventListener('click', () => {
    tracesBtns.confirm.hidden = true;
    tracesBtns.saveBtn.focus();
  }, { signal });
  tracesBtns.confirmYes.addEventListener('click', async () => {
    tracesBtns.confirm.hidden = true;
    const scope = tracesScope;
    try {
      const clearFn = typeof p.onClearTraces === 'function' ? p.onClearTraces : defaultClearTraces;
      const r = await clearFn(scope === 'all' ? { scope: 'all', confirm: true } : { scope: 'session' });
      llmKey.remask(); syncToken.remask();
      if (r && r.verified === true) {
        setStatus(privacyCard.status, { kind: 'ok', title: '痕迹已清',
          detail: scope === 'all'
            ? `全部本机数据已清除并回读验证（清掉 ${r.cleared?.length ?? 0} 项）。`
            : `本机对话痕迹已清除并回读验证（清掉 ${r.cleared?.length ?? 0} 项），记忆库未动。` });
      } else if (r && Array.isArray(r.failed)) {
        // 账实不符不假报清净：明列没清掉的项
        setStatus(privacyCard.status, { kind: 'error', title: '没完全清掉',
          detail: `以下没清掉：${r.failed.map((f) => f.key).join('、') || '未知项'}。其余已清，稍后重试或重启 App 再清。` });
      } else if (scope !== 'all' && r && Number.isFinite(r.removed)) {
        // removed 只是对话条数（session 口径）；scope=all 绝不以此报 ok（P0-1）
        setStatus(privacyCard.status, { kind: 'ok', title: '痕迹已清',
          detail: `已清除 ${r.removed} 条对话记录，记忆库未动。` });
      } else if (scope === 'all' && r && Number.isFinite(r.removed)) {
        setStatus(privacyCard.status, { kind: 'error', title: '没完全清掉',
          detail: '清痕只返回了对话条数、没有全清验证报告，全部本机数据未证实清除；请重试或重启 App 再清。' });
      } else {
        setStatus(privacyCard.status, { kind: 'error', title: '清痕结果未证实',
          detail: '清痕没有返回验证报告，不敢说已清净；请重试。' });
      }
      armPrivateBoxAutoHide(privacyCard.status,
        privacyCard.status.dataset.kind);
      renderStorageSub();
    } catch {
      setStatus(privacyCard.status, {
        kind: 'error', title: '没清掉',
        detail: '本机存储暂时不可用，稍后再试；数据还在。',
      });
    }
  }, { signal });

  // 本地数据详情（设置 → 本地数据二级页内容；旧「更多」菜单已退场，
  // 入口收敛为首屏四入口 + 设置菜单，见下方 meView/settingsView）。
  const storageDetail = el('div', 'settings__storage-detail');
  let storageSubEl = null; // 设置菜单「本地数据」行副文案（真占用数字）

  // ---------- 操控手机 L1+L2（无障碍代操作，安全闸见 phone-control.js） ----------
  const phoneCard = makeCard({
    iconName: 'shield', title: '操控手机',
    desc: '经你同意，她能替你点按、填表；随时可急停。',
  });
  const phoneSteps = el('ol', 'settings__phone-steps');
  phoneSteps.append(el('li', null, '点下面按钮去无障碍设置，找到「小桃操控」打开；'));
  const restricted = el('details', 'settings__phone-fold');
  restricted.append(el('summary', null, '提示「受限设置」怎么办'),
    el('p', null, '设置→应用→小桃→右上角三点→允许受限设置，验锁屏后再回来打开。'));
  phoneSteps.append(el('li', null, '回聊天说要她办的事，她先弹确认卡再动手；支付/密码页自动停手。'));
  const phoneBtnRow = el('div', 'settings__btn-row');
  const phoneOpenBtn = el('button', 'settings__btn settings__btn--primary', '去开无障碍服务');
  phoneOpenBtn.type = 'button';
  const phoneAuditBtn = el('button', 'settings__btn settings__btn--ghost', '查看操控审计');
  phoneAuditBtn.type = 'button';
  // 急停解除入口（2026-12-24 误触卡死复盘）：熔断时才露，点了只清
  // 熔断，下一次操控仍弹会话确认，不绕同意。
  const phoneResumeBtn = el('button', 'settings__btn settings__btn--primary', '解除急停，恢复操控');
  phoneResumeBtn.type = 'button';
  phoneResumeBtn.hidden = true;
  phoneBtnRow.append(phoneOpenBtn, phoneAuditBtn, phoneResumeBtn);
  const refreshPhoneFused = () => {
    const fusedNow = globalThis.__xiaotaoPhoneControl?.fused === true;
    phoneResumeBtn.hidden = !fusedNow;
    if (fusedNow) {
      setBadge(phoneCard.badge, 'warn', '已急停');
      setStatus(phoneCard.status, { kind: 'warn', title: '操控已急停暂停',
        detail: '误触急停的话点「解除急停，恢复操控」，或回聊天说「继续帮我看」，她会弹恢复确认卡。' });
    }
    return fusedNow;
  };
  const phoneAuditBox = el('div', 'settings__status');
  phoneAuditBox.hidden = true;
  const refreshPhoneBadge = async () => {
    if (signal.aborted) return;
    if (refreshPhoneFused()) return; // 已急停优先展示解除入口，2s 轮询同步
    const native = globalThis.Capacitor?.Plugins?.PhoneControl;
    if (!native?.status) { setBadge(phoneCard.badge, 'warn', '未开启'); return; }
    try {
      const st = await native.status();
      // 已开启但服务实例还没连上（进程被杀/OEM 延迟绑定）：明说已开启，
      // 不许再叫用户去开一遍（真机 bug：开了仍显示要开）。
      const pending = st.accessibilityEnabled && st.accessibilityConnected === false;
      setBadge(phoneCard.badge,
        st.accessibilityEnabled && !pending ? 'ok' : 'warn',
        pending ? '已开启·待连接' : st.accessibilityEnabled ? '已开启' : '未开启');
      phoneOpenBtn.textContent = st.accessibilityEnabled ? '去无障碍设置' : '去开无障碍服务';
    } catch { setBadge(phoneCard.badge, 'warn', '状态未知'); }
  };
  void refreshPhoneBadge();
  // 去系统设置开完回来 WebView 不重建：回前台/重新聚焦必须重查，
  // 否则徽章永远停在离开前的「未开启」（真机 bug 主因）。
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void refreshPhoneBadge();
  }, { signal });
  window.addEventListener('focus', () => { void refreshPhoneBadge(); }, { signal });
  window.addEventListener('pageshow', () => { void refreshPhoneBadge(); }, { signal });
  // v1.4.0 模拟器实测：页面停留时系统层开好无障碍（adb/分屏/
  // 回前台事件没触发），徽章一直停在「未开启」要退出重进。
  // 前台每 2s 轻量对账一次原生状态，页面销毁随 signal 停。
  const phonePoll = setInterval(() => {
    if (!document.hidden) void refreshPhoneBadge();
  }, 2000);
  signal.addEventListener('abort', () => clearInterval(phonePoll), { once: true });
  phoneOpenBtn.addEventListener('click', async () => {
    const native = globalThis.Capacitor?.Plugins?.PhoneControl;
    if (!native?.openAccessibilitySettings) {
      setStatus(phoneCard.status, { kind: 'warn', title: '当前不是安卓端',
        detail: '操控手机只在安卓 App 里可用。' });
      return;
    }
    await native.openAccessibilitySettings();
  }, { signal });
  phoneResumeBtn.addEventListener('click', () => {
    globalThis.__xiaotaoPhoneControl?.resume?.('设置页按钮');
    phoneResumeBtn.hidden = true;
    setStatus(phoneCard.status, { kind: 'ok', title: '急停已解除',
      detail: '回聊天说要她办的事，她会弹会话确认卡，同意后接着操控。' });
    void refreshPhoneBadge();
  }, { signal });
  phoneAuditBtn.addEventListener('click', () => {
    const rows = globalThis.__xiaotaoPhoneControl?.audit?.() || [];
    phoneAuditBox.hidden = false;
    phoneAuditBox.dataset.kind = 'info';
    phoneAuditBox.replaceChildren(el('span', null, rows.length
      ? rows.slice(-10).map((r) => `${new Date(r.at).toLocaleTimeString()} ${r.action} ${r.basis || ''} → ${r.result}`).join('\n')
      : '还没有操控记录。'));
  }, { signal });
  phoneCard.card.classList.add('settings__card--list');
  phoneCard.card.append(phoneSteps, restricted, phoneBtnRow, phoneAuditBox, phoneCard.status);


  // ---------- 「我的」低密度首屏 + 二级页（2026-12-22 重做） ----------
  // 用户反馈「这个我的界面也太长了」：根因是三行 root.append 互相
  // 搬节点（append 移动而非复制），折叠组被掏空、五张技术卡全摊
  // 首屏、资料行沉底，整页 4513px≈5.8 屏。重做口径（apple_design
  // 渐进披露 + frontend_design 去面板化低密度）：
  // 首屏只留头像昵称 / 亲密度 / 核心入口（形象·朋友圈·记忆·设置）；
  // 技术状态/供应商/连接/权限/主动惦记开关全收二级页（设置菜单 →
  // 详情页，每页只装一件事），正常态首屏零技术提醒；只有模型未配/
  // 私密暂停这类异常才在首屏留一条人话细提示直达处理页。
  const views = new Map(); // name -> { wrap, backTo, title }
  let currentView = 'me';
  // 设置菜单右值刷新（波5三轮）：setRows 建好后赋值，进设置页现读
  // 真状态（模型/主题/声音/连接/私密…），不挂静态假值。
  let paintSettingsValues = () => {};
  let paintAccount = () => {};
  let accountPrivateStatus = null; // 账号页私密反馈盒（装配在后）
  let accountWarnStatus = null; // 账号页私密警告独立盒（装配在后）
  let paintNotify = () => {};
  let companionMountRef = null; // 陪伴页装配在后，进页刷新经此引用
  const armedDisarmers = []; // 两段确认武装态：离页即解除（R2 顺手）
  const scrollByView = new Map(); // 每页离开时的滚动位置（R3：返回恢复）
  function showView(name, backTo, { viaBack = false } = {}) {
    const target = views.get(name);
    if (!target) return;
    // 返回落点不污染（R2 体验阻塞 A）：入口显式传 backTo 才覆盖；
    // 没传就重置回该页默认落点，绝不继承上一次的来路（账号→私密
    // 后菜单进数据页，返回曾落回账号）。返回导航本身（viaBack）
    // 不重置目标页的来路，链条原样保留。
    for (const disarm of armedDisarmers) disarm();
    scrollByView.set(currentView, root.scrollTop || 0);
    if (backTo) target.backTo = backTo;
    else if (!viaBack) target.backTo = target.defaultBackTo || 'settings';
    for (const [key, v] of views) v.wrap.hidden = key !== name;
    currentView = name;
    inModelView = name === 'model';
    if (name === 'settings') paintSettingsValues();
    if (name === 'account') paintAccount({ fromEnter: true });
    if (name === 'privacy') syncPrivateBoxes({ fromEnter: true });
    if (name === 'notify') paintNotify();
    // 通知/陪伴同一批开关同一真源（R2 体验阻塞 B）：进陪伴页
    // 现读重画，不吃通知页改完之前的旧样子（反向 paintNotify 同理）。
    if (name === 'companion') companionMountRef?.refresh();
    if (name === 'model') { paintModelStatus(); providerSection.refreshProfiles(); }
    // 进操控手机页现查无障碍状态，不吃挂载时的旧徽章。
    if (name === 'phone') void refreshPhoneBadge();
    root.dataset.meView = name;
    // 进新页回顶，返回恢复离开时的位置（微信肌肉记忆，R3 体验 3）
    root.scrollTop = viaBack ? (scrollByView.get(name) || 0) : 0;
    // 壳顶栏单层：子页标题/返回走 sa:subview（微信式）
    try { document.dispatchEvent(new CustomEvent('sa:subview',
      { detail: { title: name === 'me' ? null : (target.title || '') } })); } catch { /* 壳未挂 */ }
    const back = target.wrap.querySelector('.settings__page-back');
    if (back) {
      const backTitle = views.get(target.backTo)?.title || '我的';
      back.setAttribute('aria-label', `返回${backTitle}`);
    }
  }
  document.addEventListener('sa:subview-back', () => {
    if (currentView === 'me') return;
    const v = views.get(currentView);
    if (v) showView(v.backTo || 'me', null, { viaBack: true });
  }, { signal });
  // 壳 modeBar 深链：横幅点按直达模型/私密子页，不落「我」根页
  // 再找入口。设置屏懒装配时事件可能先到，壳另留一次性 pending，
  // 本组件装配后（views 齐备时）消费，见下方 root.append 后。
  const openMeView = (view) => {
    if (globalThis.__saPendingMeView?.view === view) {
      delete globalThis.__saPendingMeView;
    }
    if (typeof view === 'string' && views.has(view) && view !== 'me') {
      showView(view, 'me');
    }
  };
  globalThis.__saOpenMeView = openMeView;
  function pageHead(title, backTo, viewName) {
    const head = el('div', 'settings__page-head');
    // 子页自带返回钮兜底（真机反馈壳顶栏返回不可见）
    const back = el('button', 'settings__page-back m-press-soft');
    back.type = 'button';
    back.append(iconEl('arrow-left', { className: 'settings__icon' }),
      el('span', null, '返回'));
    // 返回目标动态读 views 表：异常提示直达详情页时回首屏，
    // 从设置菜单进则回设置（showView(name, backTo) 写入）。
    back.addEventListener('click',
      () => showView(views.get(viewName)?.backTo || backTo, null, { viaBack: true }),
      { signal });
    head.append(back, el('h2', 'settings__page-title', title));
    return head;
  }
  // 二级详情页：返回头 + 单一内容（去面板化靠 CSS .settings__page-body）
  function subPage(name, title, children, defaultBackTo = 'settings') {
    const wrap = el('section', 'settings__view settings__subpage');
    wrap.setAttribute('aria-label', title);
    wrap.hidden = true;
    const body = el('div', 'settings__page-body');
    body.append(...children);
    wrap.append(pageHead(title, defaultBackTo, name), body);
    views.set(name, { wrap, backTo: defaultBackTo, defaultBackTo, title });
    return wrap;
  }
  // 入口行（首屏核心入口 / 设置菜单共用一份）：图标+标题+副文案+chev，
  // 无卡面无边框，靠留白与发丝线组织（去面板化）。
  function entryRow(iconName, title, onClick, ariaLabel, { icon = true } = {}) {
    const btn = el('button', 'settings__entry-row m-press-soft');
    btn.type = 'button';
    if (ariaLabel) btn.setAttribute('aria-label', ariaLabel);
    const tx = el('span', 'settings__profile-tx');
    const sub = el('small', 'settings__profile-sub');
    sub.hidden = true; // 单行化：副标题不上表面
    tx.append(el('b', 'settings__entry-title', title), sub);
    if (icon) btn.append(chipOf(iconName, 'settings__entry-chip'));
    // 微信式右值（波5三轮）：当前状态灰字贴 chevron 左，无真值不占位
    const value = el('span', 'settings__entry-value');
    value.hidden = true;
    btn.append(tx, value, iconEl('chev', { className: 'settings__icon settings__chev' }));
    btn.addEventListener('click', onClick, { signal });
    return { btn, sub, value };
  }

  // 右值信息行（设计稿 v2：名称左、灰值右，无 chevron 不装可点）
  const infoRow = (label) => {
    const row = el('div', 'settings__info-row');
    const val = el('span', 'settings__entry-value');
    row.append(el('span', 'settings__info-label', label), val);
    return { row, val };
  };

  // ---- 首屏 ----
  const meView = el('section', 'settings__view settings__me');
  meView.setAttribute('aria-label', '我的');
  views.set('me', { wrap: meView, backTo: 'me', defaultBackTo: 'me', title: '我的' });

  const profile = el('section', 'settings__profile');
  profile.setAttribute('aria-label', '我的资料');
  const userRowBtn = el('button', 'settings__profile-row settings__profile-row--user m-press-soft');
  userRowBtn.type = 'button';
  userRowBtn.setAttribute('aria-label', '我的头像与昵称');
  const userImg = el('img', 'settings__profile-img');
  userImg.alt = '';
  const userTx = el('span', 'settings__profile-tx');
  const userName = el('b', 'settings__profile-name settings__profile-name--big');
  const userSub = el('small', 'settings__profile-sub');
  userTx.append(userName, userSub);
  userRowBtn.append(userImg, userTx,
    iconEl('chev', { className: 'settings__icon settings__chev' }));
  userRowBtn.addEventListener('click', () => goto('user-avatar'), { signal });
  profile.append(userRowBtn);

  // 亲密度：助理头像+名字一行，亲密度等级/分数+进度条；点按进
  // 「她的心情」二级页（情绪/好感度/重置），首屏不堆开关。
  const intimacyBtn = el('button', 'settings__intimacy m-press-soft');
  intimacyBtn.type = 'button';
  intimacyBtn.setAttribute('aria-label', '她的心情与亲密度');
  const asstImg = el('img', 'settings__intimacy-img');
  asstImg.alt = '';
  const intimacyTx = el('span', 'settings__profile-tx');
  const asstName = el('b', 'settings__entry-title');
  const asstSub = el('small', 'settings__profile-sub');
  intimacyTx.append(asstName, asstSub);
  const intimacyScore = el('span', 'settings__intimacy-score');
  intimacyScore.append(iconEl('heart', { className: 'settings__icon settings__intimacy-heart' }),
    el('span', 'settings__intimacy-score-tx'));
  const intimacyBar = el('span', 'settings__intimacy-bar');
  const intimacyFill = el('span', 'settings__intimacy-fill');
  intimacyBar.append(intimacyFill);
  intimacyBtn.append(asstImg, intimacyTx, intimacyScore, intimacyBar);
  intimacyBtn.addEventListener('click', () => showView('emotion', 'me'), { signal });

  const entries = el('nav', 'settings__entries');
  entries.setAttribute('aria-label', '核心入口');
  // 微信「我」入口：服务/朋友圈/收藏/贴身秘书 ‖ 设置（真入口映射）
  const entryService = entryRow('wallet', '服务', () => showView('host', 'me'));
  const entryMoments = entryRow('image', '朋友圈', () => goto('moments'));
  const entryMemory = entryRow('star', '收藏', () => goto('memory'));
  const entrySecretary = entryRow('bell', '贴身秘书', () => goto('secretary'));
  const entrySettings = entryRow('gear', '设置', () => showView('settings', 'me'));
  const entryDrawer = entryRow('sliders', '状态与快捷提问', () => {
    try { document.dispatchEvent(new CustomEvent('sa:open-drawer')); } catch { /* 壳未挂 */ }
  });
  const group = (rows, label) => {
    const nav = el('nav', 'settings__entries');
    nav.setAttribute('aria-label', label);
    for (const r of rows) nav.append(r.btn);
    return nav;
  };
  // 异常提示只留壳 modeBar 一处，首屏不重复横幅/黄卡
  meView.append(profile,
    group([entryService], '服务'),
    group([entryMoments, entryMemory, entrySecretary], '日常'),
    group([entryDrawer, entrySettings], '设置'));

  // ---- 设置二级页：菜单列表，每项再进详情页 ----
  const settingsView = el('section', 'settings__view settings__settings-page');
  settingsView.setAttribute('aria-label', '设置');
  settingsView.hidden = true;
  settingsView.append(pageHead('设置', 'me', 'settings'));
  views.set('settings', { wrap: settingsView, backTo: 'me', defaultBackTo: 'me', title: '设置' });
  const settingsMenu = el('nav', 'settings__entries');
  settingsMenu.setAttribute('aria-label', '设置菜单');
  // 设计稿 v2 屏1：左浅灰图标牌+名称，右值+›；分组灰标题。
  const setRow = (iconName, title, onClick) => entryRow(iconName, title, onClick);
  const setRows = {
    account: setRow('user', '账号与安全', () => showView('account', 'settings')),
    notify: setRow('bell', '新消息通知', () => showView('notify', 'settings')),
    companion: setRow('heart', '陪伴设置', () => showView('companion', 'settings')),
    voice: setRow('mic', '声音', () => showView('voice', 'settings')),
    theme: setRow('moon', '外观', () => showView('theme', 'settings')),
    appIcon: setRow('image', 'App 图标', () => showView('app-icon', 'settings')),
    model: setRow('key', '模型 API', () => showView('model', 'settings')),
    localLlm: setRow('arrow-down', '本地模型', () => { localLlmSection.refresh(); showView('local-llm', 'settings'); }),
    host: setRow('monitor', '连接主机', () => showView('host', 'settings')),
    web: setRow('compass', '联网搜索', () => showView('web', 'settings')),
    phone: setRow('smartphone', '操控手机', () => showView('phone', 'settings')),
    privacy: setRow('lock', '数据与私密', () => showView('privacy', 'settings')),
    storage: setRow('database', '本地数据', () => { renderStorage(); showView('storage', 'settings'); }),
    prompt: setRow('pencil', '系统提示词', () => showView('prompt', 'settings')),
    emotion: setRow('smile', '她的心情', () => showView('emotion', 'settings')),
    about: setRow('info', '关于小桃', () => { updateSection.refresh(); showView('update', 'settings'); }),
  };
  storageSubEl = setRows.storage.sub;
  // 右值真状态：只报读得到的，读不到留空不编（设计稿示例值不照抄）。
  paintSettingsValues = () => {
    const setVal = (key, text) => {
      const v = setRows[key]?.value;
      if (!v) return;
      v.textContent = text || '';
      v.hidden = !text;
    };
    let tts = 'unknown';
    try { tts = readTtsMode(localStorage); } catch { /* 存储不可读按未确认 */ }
    setVal('voice', tts === 'auto' ? '朗读开' : tts === 'manual' ? '朗读关' : '未确认');
    // 外观右值报浅色/深色，不报深色开关的开/关（R2 UI 新造名实不符）
    setVal('theme', theme === 'nova' ? '深色' : '浅色');
    try {
      const greet = createGreeting();
      const care = createProactive();
      const paused = greet.ledger(
        avatarStore.currentAssistant().presetId).pausedToday
        || care.ledger().pausedToday;
      const anyMaster = greet.settings().enabled || care.settings().enabled;
      setVal('companion', paused && anyMaster ? '今天已暂停'
        : anyMaster ? '正常陪伴' : '主动关着');
    } catch { setVal('companion', ''); }
    const cfg = llmStoreRef.cfg || {};
    setVal('model', cfg.model || (llmStateRef?.configured ? '已配置' : '未配置'));
    setVal('host', hostStateText());
    try { const w = readWebToolsConfig(); setVal('web', !w.enabled ? '关' : w.tavilyKey ? '开·Tavily' : w.braveKey ? '开·Brave' : w.bochaKey ? '开·Bocha' : w.exaKey ? '开·Exa' : '开·Exa免配置'); } catch { setVal('web', ''); }
    setVal('privacy', privateMode ? '私密开着' : isPrivateModeUnknown() ? '未确认' : '私密关着');
    setVal('localLlm', cfg.localBase ? '已设置' : '未下载');
    setVal('phone', phoneCard.badge.textContent || '');
    setVal('appIcon', APP_ICONS.find((i) => i.id === savedAppIcon())?.name || '');
    try {
      setVal('prompt', getSystemPromptOverride(undefined,
        avatarStore.currentAssistant().presetId).trim() ? '自定义' : '默认');
    } catch { setVal('prompt', ''); }
    try {
      const a = avatarStore.currentAssistant();
      setVal('emotion', emotion.snapshot(a.presetId || 'xiaotao').moodLabel || '');
    } catch { setVal('emotion', ''); }
    try { setVal('storage', fmtStorage(storageTotal())); } catch { setVal('storage', ''); }
    // 主页右值与通知页同口径（R6 UI）：两闸分开报，不用一个
    // 「主动关」盖住问候还开着，点进去对不上账。
    try {
      const careOn = createProactive().settings().enabled;
      const greetOn = createGreeting().settings().enabled;
      setVal('notify', `惦记${careOn ? '开' : '关'} · 问候${greetOn ? '开' : '关'}`);
    } catch { setVal('notify', ''); }
    try { setVal('account', avatarStore.currentUser().name || ''); } catch { setVal('account', ''); }
    try { updateSection.version?.().then((v) => { if (v) setVal('about', `v${v}`); }).catch(() => {}); } catch { /* 更新区未装配 */ }
  };
  paintSettingsValues();
  const menuGroup = (rows, label) => {
    const wrap = el('div', 'settings__menu-group');
    const nav = el('nav', 'settings__entries');
    nav.setAttribute('aria-label', label);
    for (const r of rows) nav.append(r.btn);
    wrap.append(el('h3', 'settings__group-title', label), nav);
    return wrap;
  };
  settingsView.append(
    menuGroup([setRows.account, setRows.notify], '账号与通知'),
    menuGroup([setRows.companion, setRows.voice, setRows.emotion], '陪伴与声音'),
    menuGroup([setRows.theme, setRows.appIcon], '显示'),
    menuGroup([setRows.model, setRows.localLlm, setRows.web, setRows.host, setRows.phone], '模型与连接'),
    menuGroup([setRows.privacy, setRows.storage, setRows.prompt], '数据'),
    menuGroup([setRows.about], '关于'));

  // ---------- App 图标（v1.1 可换图标） ----------
  const iconSection = el('section', 'settings__icon-section');
  const iconHint = el('p', 'settings__hint',
    '桌面图标四款任选，点选即换。桌面刷新可能慢几秒，个别桌面会重启一下 App，数据都在。');
  const iconGrid = el('div', 'settings__icon-grid');
  iconGrid.setAttribute('role', 'radiogroup');
  iconGrid.setAttribute('aria-label', '选择桌面图标');
  const iconStatus = el('p', 'settings__hint');
  iconStatus.setAttribute('role', 'status');
  const iconBtns = new Map();
  function paintIcons(current) {
    for (const [id, b] of iconBtns) {
      const on = id === current;
      b.setAttribute('aria-checked', String(on));
      b.dataset.on = String(on);
    }
  }
  for (const icon of APP_ICONS) {
    const b = el('button', 'settings__icon-tile m-press-soft');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.dataset.appIcon = icon.id;
    const img = el('img', 'settings__icon-img');
    img.src = `${assetsBase}icons/${icon.id}.png`;
    img.alt = '';
    const tileCheck = el('span', 'settings__icon-ck');
    tileCheck.append(iconEl('check', { className: 'settings__icon' }));
    b.append(tileCheck, img, el('b', '', icon.name), el('small', '', icon.sub));
    b.addEventListener('click', async () => {
      try {
        await setAppIcon(icon.id);
        paintIcons(icon.id);
        iconStatus.textContent = `桌面图标已换成「${icon.name}」，回桌面看看（刷新慢几秒也正常）。`;
      } catch (e) {
        iconStatus.textContent = e?.message || '图标没换成，桌面没动';
      }
    }, { signal });
    iconBtns.set(icon.id, b);
    iconGrid.append(b);
  }
  paintIcons(savedAppIcon());
  currentAppIcon().then(paintIcons).catch(() => {});
  iconSection.append(iconHint, iconGrid, iconStatus);

  // ---------- 系统提示词（全文可见可编辑可重置） ----------
  const promptSection = el('section', 'settings__prompt-section');
  const promptHint = el('p', 'settings__hint', '改了只对当前好友生效，存在这台手机。');
  const hardLines = el('p', 'settings__hint settings__hard-lines',
    `硬线仅三条：${HARD_LINES.join('；')}。`);
  const promptInput = el('textarea', 'settings__prompt-input');
  promptInput.rows = 10;
  promptInput.setAttribute('aria-label', '系统提示词全文');
  const promptStatus = el('p', 'settings__hint');
  promptStatus.setAttribute('role', 'status');
  let paintPromptRows = () => {};
  function paintPrompt() {
    // bot 为中心：提示词覆盖按形象分账，这里编的是当前形象那份
    const botId = avatarStore.currentAssistant().presetId;
    const botName = avatarStore.currentAssistant().name;
    const override = getSystemPromptOverride(undefined, botId);
    // 编辑框显示存的原文（自定义版不带自动补的尾巴）；无覆盖
    // 显示默认全文，没改点保存按恢复默认处理，不冻结快照。
    promptInput.value = override.trim()
      ? override
      : defaultSystemPrompt(avatarStore.personaPrompt());
    const st = systemPromptOverrideStatus(undefined, botId);
    promptStatus.textContent = !st.hasOverride
      ? '当前是出厂默认版。'
      : `当前是${botName}的自定义版，只对她生效。`
        + (st.frozenDefaultLike ? '这份是旧版快照，建议恢复默认。' : '');
    paintPromptRows();
  }
  const promptSave = el('button', 'settings__prompt-btn settings__prompt-btn--primary m-press', '保存');
  promptSave.type = 'button';
  promptSave.addEventListener('click', () => {
    try {
      const saved = setSystemPromptOverride(promptInput.value, undefined,
        avatarStore.currentAssistant().presetId,
        defaultSystemPrompt(avatarStore.personaPrompt()));
      paintPrompt();
      promptStatus.textContent = saved.trim()
        ? '已保存，之后聊天按你的提示词来。' : '已恢复默认提示词。';
    } catch (e) { promptStatus.textContent = e?.message || '没存上'; }
  }, { signal });
  const promptReset = el('button', 'settings__danger-row m-press-soft', '恢复默认');
  promptReset.type = 'button';
  let promptResetArmed = false;
  armedDisarmers.push(() => {
    promptResetArmed = false;
    promptReset.textContent = '恢复默认';
  });
  promptReset.addEventListener('click', () => {
    // 不可逆：手写全文一击没了不行，先确认一次（体验席阻塞）。
    if (!promptResetArmed) {
      promptResetArmed = true;
      promptReset.textContent = '再点一次，确认恢复默认';
      promptStatus.textContent = '恢复后你写的自定义提示词会被删掉，不能撤销。';
      later(() => {
        promptResetArmed = false;
        promptReset.textContent = '恢复默认';
      }, 6000);
      return;
    }
    promptResetArmed = false;
    promptReset.textContent = '恢复默认';
    resetSystemPrompt(undefined, avatarStore.currentAssistant().presetId);
    promptInput.value = defaultSystemPrompt(avatarStore.personaPrompt());
    paintPrompt();
    promptStatus.textContent = '已恢复出厂默认提示词。';
  }, { signal });
  const promptNow = infoRow('当前');
  const promptWho = infoRow('适用好友');
  const promptGroup = el('div', 'settings__info-group');
  promptGroup.append(promptNow.row, promptWho.row);
  paintPromptRows = () => {
    const bot = avatarStore.currentAssistant();
    try {
      promptNow.val.textContent = getSystemPromptOverride(undefined, bot.presetId).trim()
        ? '自定义' : '默认';
    } catch { promptNow.val.textContent = ''; }
    promptWho.val.textContent = bot.name;
  };
  paintPrompt();
  paintPromptRows();
  promptSection.append(promptGroup, promptInput, promptSave, promptReset,
    promptStatus, promptHint, hardLines);

  // 详情页：一页一件事，技术内容全在这里，首屏不摊开。
  const themePage = subPage('theme', '外观', [themeCard.card]);
  const modelPage = subPage('model', '模型 API', [
    modelStatusCard, modelListStatus,
    providerSection.savedSection, providerSection.providerList,
  ]);
  const modelDetailPage = subPage('model-detail', '供应商', [llmCard.card], 'model');
  const hostPage = subPage('host', '连接主机', [syncCard.card]);
  const privacyPage = subPage('privacy', '数据与私密', [privacyCard.card]);
  const phonePage = subPage('phone', '操控手机', [phoneCard.card]);
  const iconPage = subPage('app-icon', 'App 图标', [iconSection]);
  const promptPage = subPage('prompt', '系统提示词', [promptSection]);
  storageDetail.hidden = false; // 本地数据详情页常显（旧菜单内折叠退场）
  const storagePage = subPage('storage', '本地数据', [storageDetail]);

  // ---------- 她的心情（设计稿 v2 屏13：去分数/进度条，只给感受） ----------
  const emotionSection = el('section', 'settings__emotion-section');
  const emotionProfile = el('div', 'settings__emotion-profile');
  const emotionImg = el('img', 'settings__emotion-img');
  emotionImg.alt = '';
  const emotionTx = el('span', 'settings__profile-tx');
  const emotionName = el('b', 'settings__entry-title');
  const emotionMood = el('small', 'settings__profile-sub');
  emotionTx.append(emotionName, emotionMood);
  emotionProfile.append(emotionImg, emotionTx);
  const emotionTier = infoRow('相处状态');
  const emotionLast = infoRow('最近互动');
  const emotionGroup = el('div', 'settings__info-group');
  emotionGroup.append(emotionTier.row, emotionLast.row);
  const emotionLine = el('p', 'settings__hint');
  emotionLine.setAttribute('role', 'status');
  emotionLine.dataset.emotionLine = '1';
  const relLabel = (at) => {
    const mins = Math.max(0, Math.round((Date.now() - at) / 60000));
    if (mins < 2) return '刚刚';
    if (mins < 60) return `${mins} 分钟前`;
    if (mins < 1440) return `${Math.round(mins / 60)} 小时前`;
    return `${Math.round(mins / 1440)} 天前`;
  };
  function paintEmotion() {
    try {
      const a = avatarStore.currentAssistant();
      const s = emotion.snapshot(a.presetId || 'xiaotao');
      const last = emotion.audit(a.presetId || 'xiaotao', 1)[0];
      if (emotionImg.getAttribute('src') !== a.src) emotionImg.src = a.src;
      emotionName.textContent = a.name;
      emotionMood.textContent = s.moodLabel;
      emotionTier.val.textContent = s.tierName || '';
      emotionLast.val.textContent = last?.at ? relLabel(last.at) : '还没聊过';
      if (!emotionLine.dataset.touched) emotionLine.textContent = '';
    } catch {
      emotionMood.textContent = '心情暂时读不到';
      emotionLine.textContent = '心情暂时读不到（本地存储不可用）';
    }
  }
  const emotionReset = el('button', 'settings__danger-row m-press-soft', '重置相处状态');
  emotionReset.type = 'button';
  let emotionResetArmed = false;
  armedDisarmers.push(() => {
    emotionResetArmed = false;
    emotionReset.textContent = '重置相处状态';
  });
  emotionReset.addEventListener('click', () => {
    // 不可逆：长期相处状态一击清零不行，先确认一次。
    if (!emotionResetArmed) {
      emotionResetArmed = true;
      emotionReset.textContent = '再点一次，确认重置';
      emotionLine.dataset.touched = '1';
      emotionLine.textContent = '重置后她的心情和相处状态回到初识，不能撤销。';
      later(() => {
        emotionResetArmed = false;
        emotionReset.textContent = '重置相处状态';
      }, 6000);
      return;
    }
    emotionResetArmed = false;
    emotionReset.textContent = '重置相处状态';
    try {
      const a = avatarStore.currentAssistant();
      emotion.reset(a.presetId || 'xiaotao');
      paintEmotion();
      emotionLine.dataset.touched = '1';
      emotionLine.textContent = '已重置回平静。';
    } catch (e) { emotionLine.textContent = e?.message || '没重置成'; }
  }, { signal });
  paintEmotion();
  emotionSection.append(emotionProfile, emotionGroup, emotionReset, emotionLine);
  const emotionPage = subPage('emotion', '她的心情', [emotionSection]);
  // 本地模型（local-llm）：二级页下载入口（旧折叠组设计已退场，
  // 与集成线 subPage 架构对齐）；无原生桥时区内明说网页版不可用
  // 并列双档目录，不放假下载钮。平时大模型优先，本地只离线兜底。
  const localLlmSection = mountLocalLlmSection({
    localLlm: p.localLlm || null, confirmDlg: p.confirmDlg, toast: p.toast,
  });
  const localLlmPage = subPage('local-llm', '本地模型', [localLlmSection.el]);
  // 版本与更新（app-update）：当前版本 + 查 GitHub Release 自升级。
  const updateSection = mountUpdateSection({ toast: p.toast });
  const updatePage = subPage('update', '版本与更新', [updateSection.el]);
  // 陪伴设置：主动开关共享一份（好友页同账）+ 皮肤解耦说明
  const companionStatus = el('p', 'settings__hint settings__companion-status');
  companionStatus.setAttribute('role', 'status');
  // 反馈条自动收起（R2）：成功/提示 4.5 秒后自己消失，不常驻
  // 顶着页面、也不冒充刚发生的事；错误留着等用户处理。
  const autoSay = (box) => {
    let timer = null;
    return (msg, kind) => {
      box.textContent = msg || '';
      if (timer) { clearTimeout(timer); timer = null; }
      if (msg && kind !== 'error') {
        timer = later(() => { box.textContent = ''; timer = null; }, 4500);
      }
    };
  };
  const companionMount = mountCompanionSettings({
    store: avatarStore, moments: p.moments || null,
    say: autoSay(companionStatus),
    onGoodnight: () => {
      if (typeof p.onGoodnight === 'function') p.onGoodnight();
      else if (typeof p.onGoto === 'function') p.onGoto('chat');
    },
  });
  // 反馈上移可见区（sticky 顶部），不埋四屏之下；主题只有一个
  // 入口（设置→外观），陪伴页不再埋第二入口。
  const companionPage = subPage('companion', '陪伴设置',
    [companionStatus, companionMount.el]);
  companionMountRef = companionMount;

  // ---------- 账号与安全 / 新消息通知（真子页，名实相符） ----------
  // 旧版两入口直跳头像页/秘书页，标签撒谎（双席阻塞）。现做独立
  // 子页：只列真实存在的东西，不编应用锁/密码；头像昵称、秘书
  // 作为子页内的真入口保留。
  const switchRowOf = (label, sub, get, set, { iconName = null } = {}) => {
    const row = el('div', 'settings__switch-row');
    const tx = el('div', 'settings__switch-tx');
    const subEl = sub ? el('small', null, sub) : null;
    tx.append(el('b', null, label));
    if (subEl) tx.append(subEl);
    const sw = el('button', 'settings__switch');
    sw.type = 'button';
    sw.setAttribute('role', 'switch');
    sw.setAttribute('aria-label', label);
    sw.append(el('i', 'settings__switch-knob'));
    const paint = () => {
      const on = !!get();
      sw.setAttribute('aria-checked', String(on));
      sw.dataset.on = String(on);
    };
    sw.addEventListener('click', async () => { await set(!get()); paint(); }, { signal });
    if (iconName) row.append(chipOf(iconName, 'settings__entry-chip'));
    row.append(tx, sw);
    paint();
    return { row, sw, paint, subEl };
  };
  const accountSection = el('section', 'settings__account-section');
  const accountProfileBtn = el('button', 'settings__entry-row m-press-soft');
  accountProfileBtn.type = 'button';
  accountProfileBtn.setAttribute('aria-label', '我的头像与昵称');
  const accountImg = el('img', 'settings__account-img');
  accountImg.alt = '';
  const accountTx = el('span', 'settings__profile-tx');
  const accountName = el('b', 'settings__entry-title');
  accountTx.append(accountName, el('small', 'settings__profile-sub', '头像与昵称'));
  accountProfileBtn.append(accountImg, accountTx,
    iconEl('chev', { className: 'settings__icon settings__chev' }));
  accountProfileBtn.addEventListener('click', () => goto('user-avatar'), { signal });
  const accountGroup = el('nav', 'settings__entries');
  accountGroup.append(accountProfileBtn);
  // 私密行放真开关（R2 体验顺手）：点预期是拨开关，不再跳一整页
  // 再找；与数据与私密页同一 togglePrivateMode 真源。
  const accountPrivateSwitch = switchRowOf('私密模式',
    '只用本地模型，不发远程 API',
    () => privateMode,
    async () => { await togglePrivateMode('account'); },
    { iconName: 'lock' });
  const accountKeyRow = entryRow('key', '模型 API Key', () => showView('model', 'account'));
  const accountSafeGroup = el('nav', 'settings__entries');
  accountSafeGroup.append(accountPrivateSwitch.row, accountKeyRow.btn);
  // 本页反馈盒：拨私密的成功后果/失败原因就写在这里（R3）
  accountPrivateStatus = el('div', 'settings__status settings__account-status');
  accountPrivateStatus.setAttribute('aria-live', 'polite');
  accountPrivateStatus.hidden = true;
  // 警告独立盒（R5 体验）：与反馈分开挂，互不顶掉
  accountWarnStatus = el('div',
    'settings__status settings__account-status settings__private-warn');
  accountWarnStatus.setAttribute('aria-live', 'polite');
  accountWarnStatus.hidden = true;
  // 下半屏补真内容（R3 UI）：数据去向两行直达，不做三行目录页
  const accountPrivacyRow = entryRow('shield', '数据与私密',
    () => showView('privacy', 'account'));
  const accountStorageRow = entryRow('database', '本地数据',
    () => { renderStorage(); showView('storage', 'account'); });
  const accountDataGroup = el('nav', 'settings__entries');
  accountDataGroup.append(accountPrivacyRow.btn, accountStorageRow.btn);
  const accountLocalRow = entryRow('arrow-down', '本地模型',
    () => { localLlmSection.refresh(); showView('local-llm', 'account'); });
  const accountHostRow = entryRow('monitor', '连接主机',
    () => showView('host', 'account'));
  const accountDeviceGroup = el('nav', 'settings__entries');
  accountDeviceGroup.append(accountLocalRow.btn, accountHostRow.btn);
  accountSection.append(
    el('h3', 'settings__group-title', '资料'), accountGroup,
    el('h3', 'settings__group-title', '安全'), accountSafeGroup,
    accountWarnStatus, accountPrivateStatus,
    el('h3', 'settings__group-title', '数据'), accountDataGroup,
    el('h3', 'settings__group-title', '这台手机'), accountDeviceGroup,
    // 脚注收一行（R5 UI）：换手机搬数据在备份区已说，不复读
    el('p', 'settings__hint', '小桃没有账号和密码，数据只存这台手机。'));
  paintAccount = ({ fromEnter = false } = {}) => {
    try {
      const u = avatarStore.currentUser();
      if (accountImg.getAttribute('src') !== u.src) accountImg.src = u.src;
      // 预设字母头像去红棕（R3 UI）：灰阶牌；用户真照片不滤
      accountImg.classList.toggle('settings__account-img--preset',
        u.kind !== 'custom' && u.kind !== 'generated');
      accountName.textContent = u.name;
    } catch { accountName.textContent = '我'; }
    accountPrivateSwitch.paint();
    // 后果只说一遍（R4 UI）：拨之前副标题预告；开着没设本地
    // 模型时由警告盒说，副标题不再复读。
    if (accountPrivateSwitch.subEl) {
      accountPrivateSwitch.subEl.textContent = privateMode
        ? (hasLocalEndpoint()
          ? '走本地模型，不发远程 API'
          : '只用本地模型，不发远程 API')
        : (hasLocalEndpoint()
          ? '只用本地模型，不发远程 API'
          : '开后只用本地模型，没设会停聊');
    }
    syncPrivateWarnBox(accountWarnStatus);
    syncPrivateBox(accountPrivateStatus, { fromEnter });
    const cfg = llmStoreRef.cfg || {};
    accountKeyRow.value.textContent = cfg.key ? '已保存'
      : cfg.localBase ? '本地模型' : '未配置';
    accountKeyRow.value.hidden = false;
    // 数据行不再复读私密状态（开关+警告盒已说，R4 UI 三重复）
    accountPrivacyRow.value.textContent = '';
    accountPrivacyRow.value.hidden = true;
    try {
      accountStorageRow.value.textContent = fmtStorage(storageTotal());
      accountStorageRow.value.hidden = false;
    } catch { accountStorageRow.value.hidden = true; }
    accountLocalRow.value.textContent = cfg.localBase ? '已设置' : '未设置';
    accountLocalRow.value.hidden = false;
    accountHostRow.value.textContent = hostStateText();
    accountHostRow.value.hidden = false;
  };
  const accountPage = subPage('account', '账号与安全', [accountSection]);

  // 新消息通知页纯指路（R4 双席）：总闸「让她主动惦记我」只在
  // 陪伴页一处，这里只报系统通知权限真状态 + 只读状态行直达
  // 陪伴页对应分组，不再同名开关双入口、也不再半空页。
  const notifyCare = createProactive();
  const notifyStatus = el('p', 'settings__hint settings__companion-status');
  notifyStatus.setAttribute('role', 'status');
  const notifySay = autoSay(notifyStatus);
  const gotoCompanionGroup = (anchor) => {
    showView('companion', 'notify');
    later(() => companionMount.scrollToGroup?.(anchor), 30);
  };
  const notifyPermRow = entryRow('bell', '系统通知权限', async () => {
    const native = globalThis.Capacitor?.Plugins?.Secretary;
    if (!native?.openAppSettings) {
      notifySay('在 App 里才能开系统通知，装上后回来这里看', 'error');
      return;
    }
    try {
      await native.openAppSettings();
      notifySay('已打开系统设置，回来这里会自动刷新', 'ok');
    } catch {
      // 跳不过去如实报（R5 体验），不报假「已打开」
      notifySay('没打开系统设置，手动去：设置 → 应用 → 小桃 → 通知', 'error');
    }
  });
  const notifyPermHint = el('p', 'settings__hint',
    '没允许时，她在 App 外叫不到你。点上面一行去系统设置打开。');
  notifyPermHint.hidden = true;
  const notifyPermGroup = el('nav', 'settings__entries');
  notifyPermGroup.append(notifyPermRow.btn);
  const notifyCareRow = entryRow('heart', '让她主动惦记我',
    () => gotoCompanionGroup('proactive'));
  const notifyGreetingRow = entryRow('smile', '进 App 主动问候',
    () => gotoCompanionGroup('greeting'));
  const notifySecretaryRow = entryRow('calendar', '贴身秘书',
    () => goto('secretary'));
  notifySecretaryRow.value.textContent = '提醒和日程';
  notifySecretaryRow.value.hidden = false;
  const notifyCareGroup = el('nav', 'settings__entries');
  notifyCareGroup.append(notifyCareRow.btn, notifyGreetingRow.btn,
    notifySecretaryRow.btn);
  // 三行只报主动惦记（care）一套的节奏（R6 体验）：行面+组题
  // 双标作用域，不冒充全 App 规矩（问候上限/静默是另一套账）。
  // 深夜静默带图标牌（R5 UI）：标题左缘与上方图标行同一竖线
  const notifyQuiet = infoRow('惦记深夜静默');
  notifyQuiet.row.insertBefore(chipOf('clock', 'settings__entry-chip'), notifyQuiet.row.firstChild);
  const notifyCap = infoRow('惦记每天最多');
  notifyCap.row.insertBefore(chipOf('bell-off', 'settings__entry-chip'), notifyCap.row.firstChild);
  const notifyGap = infoRow('惦记两次间隔至少');
  notifyGap.row.insertBefore(chipOf('refresh', 'settings__entry-chip'), notifyGap.row.firstChild);
  const notifyQuietGroup = el('div', 'settings__info-group');
  notifyQuietGroup.append(notifyQuiet.row, notifyCap.row, notifyGap.row);
  const notifySection = el('section', 'settings__notify-section');
  notifySection.append(notifyStatus,
    el('h3', 'settings__group-title', '系统通知'), notifyPermGroup,
    notifyPermHint,
    el('h3', 'settings__group-title', '她主动找你'), notifyCareGroup,
    el('h3', 'settings__group-title', '主动惦记的节奏'), notifyQuietGroup,
    // 脚注收一行（R5 UI）
    el('p', 'settings__hint', '细项在陪伴设置里调，提醒在贴身秘书里管。'));
  paintNotify = () => {
    // 只读状态行现读真值，点按去陪伴页拨开关（总闸只留一处）
    const careOn = notifyCare.settings().enabled;
    notifyCareRow.value.textContent = careOn ? '开' : '关';
    notifyCareRow.value.hidden = false;
    let greetOn = false;
    try {
      greetOn = createGreeting().settings().enabled;
    } catch { /* 读不到按关报，不编 */ }
    notifyGreetingRow.value.textContent = greetOn ? '开' : '关';
    notifyGreetingRow.value.hidden = false;
    // 静默时段/上限/间隔现读真值（R5 体验顺手），不写死
    try {
      const cs = notifyCare.settings();
      const hh = (h) => `${String(h).padStart(2, '0')}:00`;
      notifyQuiet.val.textContent = `${hh(cs.quietStart)}–${hh(cs.quietEnd)}`;
      notifyCap.val.textContent = `${cs.dailyCap} 条`;
      const gapH = cs.minGapMs / 3600000;
      notifyGap.val.textContent = gapH >= 1
        ? `${Number.isInteger(gapH) ? gapH : gapH.toFixed(1)} 小时`
        : `${Math.round(cs.minGapMs / 60000)} 分钟`;
    } catch { /* 读不到留空，不编 */ }
    // 系统通知权限真状态：原生桥 permissionStatus 现查；
    // 无桥（网页版）明说不可用，不假报已允许。
    const native = globalThis.Capacitor?.Plugins?.Secretary;
    if (!native?.permissionStatus) {
      notifyPermRow.value.textContent = '装 App 后可看';
      notifyPermRow.value.hidden = false;
      notifyPermHint.hidden = true;
      return;
    }
    notifyPermRow.value.textContent = '读取中…';
    notifyPermRow.value.hidden = false;
    native.permissionStatus().then((st) => {
      const granted = st?.notifications === 'granted';
      notifyPermRow.value.textContent = granted ? '已允许' : '未允许';
      notifyPermHint.hidden = granted;
    }).catch(() => {
      notifyPermRow.value.textContent = '状态未知';
      notifyPermHint.hidden = true;
    });
  };
  paintNotify();
  const notifyPage = subPage('notify', '新消息通知', [notifySection]);
  // 去系统设置开完回来自动刷新（R5 体验）：承诺了就接上，
  // 不让用户退出重进才看到新状态。
  const refreshNotifyOnResume = () => {
    if (!document.hidden && currentView === 'notify') paintNotify();
  };
  document.addEventListener('visibilitychange', refreshNotifyOnResume, { signal });
  window.addEventListener('focus', refreshNotifyOnResume, { signal });
  window.addEventListener('pageshow', refreshNotifyOnResume, { signal });

  // 声音页：自动朗读真开关 + 真试听
  const voiceStatus = el('p', 'settings__hint');
  voiceStatus.setAttribute('role', 'status');
  const voiceAutoRow = el('button', 'avatar-picker__care-row m-press-soft');
  voiceAutoRow.type = 'button';
  voiceAutoRow.setAttribute('role', 'switch');
  voiceAutoRow.setAttribute('aria-label', '自动朗读她的回复');
  const voiceAutoTx = el('span', 'avatar-picker__care-text');
  voiceAutoTx.append(el('b', '', '自动朗读她的回复'),
    el('small', '', '她回消息就念给你听；关掉后点朗读才念'));
  voiceAutoRow.append(voiceAutoTx, el('span', 'avatar-picker__care-switch'));
  const paintVoice = () => voiceAutoRow.setAttribute(
    'aria-checked', String(readTtsMode() === 'auto'));
  voiceAutoRow.addEventListener('click', () => {
    const next = readTtsMode() === 'auto' ? 'manual' : 'auto';
    try {
      localStorage.setItem('sa_voice_tts_mode_v1', next);
      voiceStatus.textContent = next === 'auto' ? '自动朗读开' : '自动朗读关，点朗读才念';
    } catch { voiceStatus.textContent = '本地存储写不上，朗读设置没存成'; }
    paintVoice();
  }, { signal });
  const voiceTry = el('button', 'settings__cta m-press', '试听她的声音');
  voiceTry.type = 'button';
  voiceTry.addEventListener('click', async () => {
    const speak = globalThis.__saVoice?.speak;
    if (typeof speak !== 'function') {
      voiceStatus.textContent = '这个安装包还没有语音引擎，试听不了';
      return;
    }
    try { await speak('是我。以后就用这个声音，陪你说话。'); voiceStatus.textContent = '念完了'; }
    catch (e) { voiceStatus.textContent = e?.message || '没念出来'; }
  }, { signal });
  paintVoice();
  // 设计稿 v2 屏5：开关行 + 音色分组右值行 + 黑底试听。
  const voiceGroup = el('div', 'settings__info-group');
  const voiceNow = infoRow('当前音色'); voiceNow.val.textContent = 'MiniMax 云端';
  const voiceOffline = infoRow('断网时'); voiceOffline.val.textContent = '本地兜底';
  voiceGroup.append(voiceNow.row, voiceOffline.row);
  const voicePage = subPage('voice', '声音', [
    voiceAutoRow,
    el('h3', 'settings__group-title settings__group-title--in', '音色'),
    voiceGroup, voiceTry, voiceStatus,
    el('p', 'settings__hint', '每位好友的音色在她的资料页单独设置。'),
  ]);

  // ---------- 联网搜索（web_search/fetch_page 内置工具） ----------
  const webSection = el('section', 'settings__web-section');
  const webSwitch = switchRowOf('联网搜索', '查实时信息、读网页链接；私密模式开着时自动停',
    () => readWebToolsConfig().enabled,
    async (on) => { writeWebToolsConfig({ enabled: on }); paintSettingsValues(); paintWeb(); },
    { iconName: 'compass' });
  const webHint = el('p', 'settings__hint',
    '默认免配置走 Exa 搜索（限流时自动回落必应）。填 Tavily / Brave / Bocha（博查，中文源）/ Exa 的 key 更稳，按对方额度走。key 只存在这台手机。');
  const webSourceRow = infoRow('当前来源');
  const paintWeb = () => {
    const w = readWebToolsConfig();
    webSourceRow.val.textContent = !w.enabled ? '已关'
      : w.tavilyKey ? 'Tavily' : w.braveKey ? 'Brave' : w.bochaKey ? 'Bocha'
        : w.exaKey ? 'Exa（key）' : 'Exa（免配置，限流回落必应）';
    tavilyField.input.placeholder = w.tavilyKey ? '已保存，留空不改' : '粘贴 key（可选）';
    braveField.input.placeholder = w.braveKey ? '已保存，留空不改' : '粘贴 key（可选）';
    bochaField.input.placeholder = w.bochaKey ? '已保存，留空不改' : '粘贴 key（可选）';
    exaField.input.placeholder = w.exaKey ? '已保存，留空不改' : '粘贴 key（可选，提额）';
    webClear.hidden = !(w.tavilyKey || w.braveKey || w.bochaKey || w.exaKey);
    paintMcpList();
    webSection.classList.toggle('settings__web-section--off', !w.enabled);
  };
  const tavilyField = makeField({
    id: `${uid}-web-tavily`, label: 'Tavily Key（可选）', secret: true,
    secretLabel: 'Tavily Key', placeholder: '已保存，留空不改',
  });
  const braveField = makeField({
    id: `${uid}-web-brave`, label: 'Brave Key（可选）', secret: true,
    secretLabel: 'Brave Key', placeholder: '已保存，留空不改',
  });
  const bochaField = makeField({
    id: `${uid}-web-bocha`, label: 'Bocha 博查 Key（可选）', secret: true,
    secretLabel: 'Bocha Key', placeholder: '已保存，留空不改',
  });
  const exaField = makeField({
    id: `${uid}-web-exa`, label: 'Exa Key（可选）', secret: true,
    secretLabel: 'Exa Key', placeholder: '已保存，留空不改',
  });
  const webStatus = el('p', 'settings__hint');
  webStatus.setAttribute('role', 'status');
  const webSave = el('button', 'settings__cta m-press', '保存');
  webSave.type = 'button';
  webSave.addEventListener('click', () => {
    const patch = {};
    if (tavilyField.input.value.trim()) patch.tavilyKey = tavilyField.input.value.trim();
    if (braveField.input.value.trim()) patch.braveKey = braveField.input.value.trim();
    if (bochaField.input.value.trim()) patch.bochaKey = bochaField.input.value.trim();
    if (exaField.input.value.trim()) patch.exaKey = exaField.input.value.trim();
    writeWebToolsConfig(patch);
    tavilyField.input.value = ''; braveField.input.value = '';
    bochaField.input.value = ''; exaField.input.value = '';
    tavilyField.remask(); braveField.remask(); bochaField.remask(); exaField.remask();
    paintSettingsValues(); paintWeb();
    webStatus.textContent = Object.keys(patch).length
      ? '已保存，点「测一下」验 key 通不通。'
      : (readWebToolsConfig().tavilyKey || readWebToolsConfig().braveKey
        || readWebToolsConfig().bochaKey || readWebToolsConfig().exaKey)
        ? '没填新 key，原来的保留不变。' : '还没填 key，现在走免配置 Exa。';
  }, { signal });
  const webClear = el('button', 'settings__danger-row m-press-soft', '清除增强源 Key');
  webClear.type = 'button';
  let webClearArmed = false;
  armedDisarmers.push(() => { webClearArmed = false; webClear.textContent = '清除增强源 Key'; });
  webClear.addEventListener('click', () => {
    if (!webClearArmed) {
      webClearArmed = true;
      webClear.textContent = '再点一次，确认清除';
      webStatus.textContent = '清除后回到免配置 Exa，key 删了找不回。';
      return;
    }
    webClearArmed = false;
    webClear.textContent = '清除增强源 Key';
    writeWebToolsConfig({ tavilyKey: '', braveKey: '', bochaKey: '', exaKey: '' });
    paintSettingsValues(); paintWeb();
    webStatus.textContent = '已清除，回到免配置 Exa 搜索。';
  }, { signal });
  const webTest = el('button', 'settings__btn settings__btn--ghost m-press', '测一下');
  webTest.type = 'button';
  webTest.addEventListener('click', async () => {
    webStatus.textContent = '正在测…';
    try {
      const { webSearch } = await import('../modules/web-tools.js');
      const r = await webSearch({ query: '上海天气', count: 1, cfg: readWebToolsConfig() });
      webStatus.textContent = `通了，${r.source} 返回 ${r.results.length} 条。`;
    } catch (e) { webStatus.textContent = e?.message || '没测通'; }
  }, { signal });
  // 通用 MCP：填任意 MCP server URL，测通后工具注册进聊天工具表。
  const mcpTitle = el('h3', 'settings__group-title settings__group-title--in', 'MCP 工具');
  const mcpHint = el('p', 'settings__hint',
    '填 MCP server 的 https 地址（如 Exa 的 https://mcp.exa.ai/mcp），测通后它的工具就能在聊天里用。私密模式开着时停用。');
  const mcpList = el('div', 'settings__info-group');
  const paintMcpList = () => {
    mcpList.replaceChildren();
    for (const sv of readWebToolsConfig().mcpServers) {
      const row = infoRow(sv.name);
      try { row.val.textContent = new URL(sv.url).host; } catch { row.val.textContent = ''; }
      const del = el('button', 'settings__btn settings__btn--ghost m-press', '移除');
      del.type = 'button';
      del.addEventListener('click', async () => {
        const w = readWebToolsConfig();
        writeWebToolsConfig({ mcpServers: w.mcpServers.filter((x) => x.id !== sv.id) });
        paintWeb();
        await globalThis.__xiaotaoRefreshMcp?.();
        webStatus.textContent = `已移除 MCP「${sv.name}」，它的工具下线了。`;
      }, { signal });
      row.row.append(del);
      mcpList.append(row.row);
    }
    mcpList.hidden = !readWebToolsConfig().mcpServers.length;
  };
  const mcpNameField = makeField({
    id: `${uid}-mcp-name`, label: 'MCP 名称', placeholder: '如 Exa 搜索',
  });
  const mcpUrlField = makeField({
    id: `${uid}-mcp-url`, label: 'MCP 地址（https）', placeholder: 'https://…/mcp',
  });
  const mcpKeyField = makeField({
    id: `${uid}-mcp-key`, label: 'MCP Key（可选）', secret: true,
    secretLabel: 'MCP Key', placeholder: '粘贴 key（可选）',
  });
  const mcpAdd = el('button', 'settings__btn settings__btn--ghost m-press', '测通并添加 MCP');
  mcpAdd.type = 'button';
  mcpAdd.addEventListener('click', async () => {
    const url = mcpUrlField.input.value.trim();
    const name = mcpNameField.input.value.trim() || 'MCP';
    if (!url) { webStatus.textContent = '先填 MCP 地址。'; return; }
    webStatus.textContent = '正在连 MCP 测工具…';
    try {
      const { discoverMcpTools } = await import('../modules/web-tools.js');
      const server = {
        id: `mcp-${Date.now().toString(36)}`, name, url,
        apiKey: mcpKeyField.input.value.trim(),
      };
      const tools = await discoverMcpTools(server, { cfg: readWebToolsConfig() });
      if (!tools.length) { webStatus.textContent = '连上了，但这个 MCP 没报工具，没添加。'; return; }
      const w = readWebToolsConfig();
      writeWebToolsConfig({ mcpServers: [...w.mcpServers, server] });
      mcpNameField.input.value = ''; mcpUrlField.input.value = ''; mcpKeyField.input.value = '';
      mcpKeyField.remask();
      paintWeb();
      await globalThis.__xiaotaoRefreshMcp?.();
      webStatus.textContent = `添加成功，「${name}」${tools.length} 个工具已进聊天工具表。`;
    } catch (e) { webStatus.textContent = `MCP 没测通：${e?.message || e}`; }
  }, { signal });
  const webSourceGroup = el('div', 'settings__info-group');
  webSourceGroup.append(webSourceRow.row);
  webSection.append(webSwitch.row, webSourceGroup, webHint,
    tavilyField.wrap, braveField.wrap, bochaField.wrap, exaField.wrap,
    webSave, webTest, webStatus, webClear,
    mcpTitle, mcpHint, mcpList, mcpNameField.wrap, mcpUrlField.wrap, mcpKeyField.wrap, mcpAdd);
  paintWeb();
  const webPage = subPage('web', '联网搜索', [webSection]);

  function paintProfile() {
    const u = avatarStore.currentUser();
    const a = avatarStore.currentAssistant();
    if (userImg.getAttribute('src') !== u.src) userImg.src = u.src;
    userName.textContent = u.name;
    userSub.textContent = '上海 · 安亭';
    if (asstImg.getAttribute('src') !== a.src) asstImg.src = a.src;
    asstName.textContent = a.name;
    const companion = avatarStore.getIntimacy() === 'companion';
    const v = a.intimacyView;
    asstSub.textContent = companion
      ? `暧昧陪伴${v?.title && v.title !== '你' ? ` · 她叫你「${v.title}」` : ''}`
      : `${a.tag} · 普通助理`;
    const scoreTx = intimacyScore.querySelector('.settings__intimacy-score-tx');
    if (v && Number.isFinite(v.score)) {
      scoreTx.textContent = `${companion ? '亲密度' : '好感度'} ${v.levelName} · ${v.score}`;
      intimacyFill.style.width = `${Math.round((v.progress || 0) * 100)}%`;
    } else {
      scoreTx.textContent = companion ? '亲密度 —' : '好感度 —';
      intimacyFill.style.width = '0%';
    }
    companionMount.refresh();
    // 模型/私密异常横幅只留壳 modeBar 常驻一处（去重）：本页不再
    // 叠第二条同文案提示；横幅点按经 __saOpenMeView 直达子页。
  }
  const unsubAvatar = avatarStore.subscribe(() => { paintProfile(); paintEmotion(); });

  // 单次装配（旧三行 append 互相搬节点是整页摊开的根因，勿回潮）：
  // 首屏 + 设置菜单 + 各详情页（hidden）+ hero pill 载体（视觉隐藏）。
  root.append(meView, settingsView, themePage, modelPage, modelDetailPage, localLlmPage, hostPage,
    privacyPage, phonePage, emotionPage, iconPage, promptPage, storagePage, updatePage, companionPage, voicePage, accountPage, notifyPage, webPage, hero);
  root.dataset.meView = 'me';

  function goto(route) {
    if (typeof p.onGoto === 'function') p.onGoto(route);
    else location.hash = route;
  }

  // 本地占用真数字: 只读各键长度估算(UTF-16 约 2 字节/字), 不读内容进文案。
  function storageParts() {
    if (p.storage && Array.isArray(p.storage.parts)) return p.storage.parts;
    const groups = [['记忆库', ['sa_mem_v1']], ['对话记录', ['sa_chat_v1']],
      ['本地待办', ['sa_tasks_v1']], ['配置与主题', ['sa_llm_v1', 'sa_sync_v1', 'sa_theme']]];
    try {
      return groups.map(([label, keys]) => ({
        label,
        bytes: keys.reduce((sum, k) => {
          const v = localStorage.getItem(k);
          return sum + (v ? (k.length + v.length) * 2 : 0);
        }, 0),
      }));
    } catch { return groups.map(([label]) => ({ label, bytes: 0 })); }
  }
  function storageTotal() {
    if (p.storage && Number.isFinite(p.storage.total)) return p.storage.total;
    return storageParts().reduce((s, x) => s + x.bytes, 0);
  }
  function fmtStorage(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '还没存什么';
    if (bytes < 1024) return '不到 1 KB';
    return `约 ${fmtBytes(bytes) ?? '—'}`;
  }
  function renderStorageSub() {
    if (storageSubEl) storageSubEl.textContent = `${fmtStorage(storageTotal())} · 都存在这台手机`;
  }
  function renderStorage() {
    // 设计稿 v2 屏16：顶部状态卡总占用 + 占用分组右值行
    const status = el('div', 'settings__status-card');
    status.append(el('b', null, fmtStorage(storageTotal())),
      el('small', null, '全部存在这台手机，不出手机'));
    const group = el('div', 'settings__info-group');
    for (const { label, bytes } of storageParts()) {
      const r = infoRow(label);
      r.val.textContent = fmtStorage(bytes);
      group.append(r.row);
    }
    const note = el('p', 'settings__hint',
      '只算聊天、记忆这些文字数据，不含下载的模型文件。想清理去「数据与私密」。');
    storageDetail.replaceChildren(status,
      el('h3', 'settings__group-title settings__group-title--in', '占用'), group, note);
    renderStorageSub();
  }

  const configDeps = {
    signal, later, testTimeoutMs, fetchImpl, transport, setStatus, setBadge, setPill,
    pillLlm, pillSync, syncSummary, providerSection,
    getProps: () => p, defaultLlm, defaultSync,
    isPrivateMode: () => privateMode, isPrivateModeUnknown,
    clearLater: (id) => { clearTimeout(id); timers.delete(id); },
    llmCard, syncCard, llmBtns, syncBtns,
    onRefresh: (kind) => { if (kind === 'llm') paintModelStatus(); },
    llmFields: { base: llmBase, model: llmModel, secret: llmKey },
    syncFields: { base: syncBase, secret: syncToken },
    onNotifyConfig: (kind, configured) => {
      if (typeof p.onConfigChange === 'function') {
        p.onConfigChange({ type: kind, configured });
      }
      renderStorageSub();
      if (kind === 'llm') providerSection.refreshProfiles();
      if (typeof llmStoreRef.privateMode === 'boolean') privateMode = llmStoreRef.privateMode;
      renderPrivacy();
      syncPrivateBoxes(); // 设好本地模型后警告盒即时收，不说假话
      paintProfile(); // 首屏异常细提示随配置状态即时收放
    },
  };
  const llmState = createConfigState('llm', configDeps);
  llmStateRef = llmState;
  paintModelStatus(); // 初始 refresh 时 llmStateRef 未赋值，补画一次真状态
  try { providerSection.showCachedModels(); } catch { /* 私密态进屏不炸，关私密路径保持可达 */ }
  providerSection.refreshProfiles();
  const syncState = createConfigState('sync', configDeps);
  syncStateRef = syncState;
  renderPrivacy();
  // 初始只挂仍成立的警告，不常驻「正常模式」占位（R4 反馈不常驻）
  syncPrivateBoxes();

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { llmKey.remask(); syncToken.remask(); }
  }, { signal });

  applyTheme(theme, false);
  renderStorageSub();
  paintProfile();
  // 进「我的」先落低密度首屏，不默认摊开技术卡（用户反馈太长）；
  // 例外：刚点壳 modeBar 横幅深链（pending 10 秒内）直达处理子页。
  showView('me');
  if (globalThis.__saPendingMeView) {
    const pending = globalThis.__saPendingMeView;
    delete globalThis.__saPendingMeView;
    if (Date.now() - (pending.at || 0) < 10000) openMeView(pending.view);
  }

  return {
    update(nextProps) {
      const next = nextProps || {};
      const hostChanged = 'connectState' in next
        && next.connectState !== p.connectState;
      p = { ...p, ...next };
      if (next.theme && next.theme !== theme) applyTheme(next.theme, false);
      if (typeof next.privateMode === 'boolean' && next.privateMode !== privateMode) {
        privateMode = next.privateMode;
        // 外部切私密与开关点击同处理（R7 P3）：取消在途发现（晚到
        // 结果不上屏）、掩码 secret、pill/状态卡同步，不留旧口径。
        if (privateMode) {
          llmKey.remask(); syncToken.remask();
          providerSection.cancelDiscovery();
          llmState.abortInflight(); syncState.abortInflight();
        }
        renderPrivacy();
        llmState.refresh();
        syncState.refresh();
        showPrivateStatus();
        syncPrivateBoxes();
      }
      // 外部换了 store 且用户没在编辑时才回填（门面 adoptStore
      // 内含同引用/dirty 闸）, 不冲掉正在填的内容。
      llmState.adoptStore(next.llm);
      syncState.adoptStore(next.sync);
      renderStorageSub();
      paintProfile();
      // 主机连上/掉线时右值即时跟上（R6 三态），不等人退出重进
      if (hostChanged) { paintSettingsValues(); paintAccount(); }
    },
    destroy() {
      if (globalThis.__saOpenMeView === openMeView) delete globalThis.__saOpenMeView;
      localLlmSection?.destroy();
      unsubAvatar();
      llmKey.remask();
      syncToken.remask();
      llmState.abortInflight();
      syncState.abortInflight();
      providerSection.cancelDiscovery();
      for (const id of timers) clearTimeout(id);
      timers.clear();
      for (const f of fieldHandles) f.destroy();
      ac.abort();
      root.replaceChildren();
      root.classList.remove('settings');
    },
  };
}
