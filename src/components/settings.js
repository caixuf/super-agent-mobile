// C11 设置 / 用自己的模型 API / 主机同步 / 主题选择（只装配：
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
import { mountLocalLlmSection } from './settings-local-llm.js';
import { clearTraces as defaultClearTraces } from '../modules/security.js';
import { sync as defaultSync } from '../api.js';
// 共享层收敛（R2 M4）：图标/el/field/fmtBytes 走 C14，卡内确认走 C12。
import { el, iconEl, fmtBytes, mountField } from './primitives.js';
import { resolveOutboundFetch } from '../modules/native-http.js';
import { mountInlineConfirm } from './states.js';
import { avatarStore } from '../modules/avatar.js';
import { emotion } from '../modules/emotion.js';
import { APP_ICONS, currentAppIcon, savedAppIcon, setAppIcon } from '../modules/app-icon.js';
import {
  HARD_LINES, defaultSystemPrompt, effectiveSystemPrompt,
  getSystemPromptOverride, setSystemPromptOverride, resetSystemPrompt,
} from '../modules/system-prompt.js';

const THEMES = {
  xiaotao: { name: '小桃', label: '小桃粉白', desc: '甜美柔和', sub: '你的甜美专属助理 ♡',
    hero: 'xiaotao-hero-crop.jpg', thumb: 'xiaotao-card-crop.jpg', cta: '和 小 桃 说 晚 安' },
  nova: { name: '澜姐', label: '澜姐御姐', desc: '酒红墨黑鎏金', sub: '你的御姐助理，交给我',
    hero: 'presets/lanjie-candidate-hero.jpg', thumb: 'presets/lanjie-candidate-avatar.jpg', cta: '和澜姐说晚安' },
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
  }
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

  // ---------- 主题选择 ----------
  const themeCard = makeCard({
    iconName: 'spark', title: '主题装扮',
    desc: '切换立即生效，记忆与配置不受影响。',
  });
  themeCard.badge.remove();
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
    const img = el('img', 'settings__theme-thumb');
    img.src = assetsBase + t.thumb;
    img.alt = '';
    img.width = 348; img.height = 468;
    img.loading = 'lazy';
    const tx = el('span', 'settings__theme-tx');
    tx.append(el('b', null, t.label), el('small', null, t.desc));
    const check = el('span', 'settings__theme-check');
    check.append(iconEl('check', { className: 'settings__icon' }));
    btn.append(img, tx, check);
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

  const cta = el('button', 'settings__cta');
  cta.type = 'button';
  cta.append(iconEl('moon', { className: 'settings__icon' }), el('span', 'settings__cta-tx'));
  cta.addEventListener('click', () => {
    if (typeof p.onGoodnight === 'function') p.onGoodnight();
    else if (typeof p.onGoto === 'function') p.onGoto('chat');
  }, { signal });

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
    cta.querySelector('.settings__cta-tx').textContent = t.cta;
    for (const [k, btn] of Object.entries(themeBtns)) {
      const on = k === theme;
      btn.setAttribute('aria-checked', String(on));
      btn.tabIndex = on ? 0 : -1;
      btn.dataset.on = String(on);
    }
    for (const btn of Object.values(themeBtns)) btn.disabled = !hasThemeCb;
    themeNow.textContent = hasThemeCb
      ? `当前：${t.label}`
      : `当前：${t.label}（主题切换需要宿主回调 onThemeChange，未接入时不可切换）`;
    if (fromUser) p.onThemeChange(theme);
  }

  // ---------- 模型 API 卡 ----------
  const llmCard = makeCard({
    iconName: 'key', title: '用自己的模型 API',
    desc: '填你自己的模型 API 就能真聊真记；记忆库本体不出手机，发给模型的只有当次对话与本地找到的相关记忆。',
  });
  const llmBase = makeField({
    id: `${uid}-llm-base`, label: 'API 地址', inputMode: 'url',
    placeholder: 'https://api.example.com/v1',
    hint: '选供应商会自动填好；自定义时填服务商给的地址。',
  });
  const llmModel = makeField({
    id: `${uid}-llm-model`, label: '模型名', placeholder: '选供应商填 key 后自动出列表',
    hint: '不用手填：填 key 后上面自动出现模型列表，点选即可；拉不到时也可在这里手填，要和服务商给的模型名一字不差。',
  });
  const llmKey = makeField({
    id: `${uid}-llm-key`, label: 'API Key（只存本机）', secret: true, secretLabel: 'API Key',
    placeholder: '粘贴你的 API Key',
    hint: '只存这台手机。粘上 key 后约 1 秒会自动向上面这家地址拉一次模型列表（只带 key，不带对话）；测试和聊天也只发给这个地址。',
  });
  const llmBtns = makeButtons({ saveLabel: '保存模型配置', testLabel: '测试连接', clearLabel: '清除' });
  // 供应商区在 settings-provider.js、配置卡状态机在 settings-config.js；
  // 本文件只装配。llmStateRef/privateMode 先声明供回调闭包引用。
  let llmStateRef = null;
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
  const providerSection = mountProviderSection({
    signal, later, setStatus, fmtCacheTime, fetchImpl, transport,
    fields: { base: llmBase, key: llmKey, model: llmModel },
    statusBox: llmCard.status,
    getStore: () => llmStateRef?.store || p.llm || defaultLlm,
    isPrivateMode: () => privateMode, isPrivateModeUnknown,
    onStateChange: () => llmStateRef?.refresh(),
  });
  llmCard.card.append(providerSection.presetRow, providerSection.presetHint,
    llmBase.wrap, llmKey.wrap, providerSection.modelPanel, llmModel.wrap,
    llmBtns.row, llmBtns.confirm, llmCard.status);

  // ---------- 主机卡: 呈现收敛(R1 P1 双入口) ----------
  // 连接/配对的唯一入口是连接中心; 这里只展示状态 + 跳转。旧同步地址表单
  // 折进「高级」保留能力(日程主机任务仍读这份配置), 不再与连接中心并列抢填。
  const syncCard = makeCard({
    iconName: 'sync', title: '连接主机（可选增强）',
    desc: '不连主机 App 也全功能独立运行。配对和连接统一在连接中心完成，这里只看状态，不用两边填。',
  });
  const syncBase = makeField({
    id: `${uid}-sync-base`, label: '主机地址', inputMode: 'url',
    placeholder: 'http://100.x.x.x:8765',
    hint: '家里主机的 Workbench 地址，局域网 / Tailscale 都行。',
  });
  const syncToken = makeField({
    id: `${uid}-sync-token`, label: '连接密码（主机给你的，只存本机，可选）', secret: true, secretLabel: '连接密码',
    placeholder: '留空则不带鉴权',
    hint: '主机开了鉴权才需要填；只存这台手机。',
  });
  const syncBtns = makeButtons({ saveLabel: '保存同步配置', testLabel: '测试连接', clearLabel: '清除' });
  const syncSummary = el('p', 'settings__hint settings__sync-summary',
    '还没连主机，App 独立运行不受影响。');
  const syncActions = el('div', 'settings__btn-row');
  const syncGotoBtn = el('button', 'settings__btn settings__btn--primary', '去连接中心配对');
  syncGotoBtn.type = 'button';
  syncGotoBtn.addEventListener('click', () => goto('connect'), { signal });
  const syncAdvancedBtn = el('button', 'settings__btn settings__btn--ghost', '高级：直接填同步地址');
  syncAdvancedBtn.type = 'button';
  syncAdvancedBtn.setAttribute('aria-expanded', 'false');
  const syncAdvanced = el('div', 'settings__sync-advanced');
  syncAdvanced.hidden = true;
  syncAdvanced.append(
    el('p', 'settings__hint', '这是给日程页主机任务用的旧同步地址；一般不用填，连接中心配对即可。两处填了以这里保存的为准看主机任务。'),
    syncBase.wrap, syncToken.wrap, syncBtns.row, syncBtns.confirm,
  );
  syncAdvancedBtn.addEventListener('click', () => {
    const open = syncAdvanced.hidden;
    syncAdvanced.hidden = !open;
    syncAdvancedBtn.setAttribute('aria-expanded', String(open));
    syncAdvancedBtn.textContent = open ? '收起高级同步设置' : '高级：直接填同步地址';
  }, { signal });
  syncActions.append(syncGotoBtn, syncAdvancedBtn);
  syncCard.card.append(syncSummary, syncActions, syncAdvanced, syncCard.status);

  // ---------- 数据与私密(路线图隐私原则) ----------
  const privacyCard = makeCard({
    iconName: 'shield', title: '数据与私密',
    desc: '什么发出去、什么只留本地，这里说清；开关即时生效。',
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
    '聊天时：当次对话 + 本地找到的相关记忆，地址就是上面你填的那个。');
  const flowLocal = flowRow('lock', '只留本地',
    '记忆库本体、附件、API Key / 连接密码，只存这台手机。');
  const flowHost = flowRow('home', '连主机时',
    '任务与同步数据只在你自己的设备之间流动。');
  const flowList = el('div', 'settings__flow');
  flowList.append(flowModel.row, flowLocal.row, flowHost.row);

  const privateRow = el('div', 'settings__switch-row');
  const privateTx = el('div', 'settings__switch-tx');
  privateTx.append(
    el('b', null, '私密模式'),
    el('small', null, '开启后暂停记忆写入与同步/派单；有本地模型端点就切本地，没有则拒绝发送聊天。'),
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
    el('small', null, '开着时，聊天里学到的事直接记住，不用逐条确认；和已记住的冲突时仍会让你裁决。关掉则每条都要你确认。'),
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

  const tracesBtns = makeButtons({ saveLabel: '清除对话痕迹', testLabel: 'x', clearLabel: 'x' });
  tracesBtns.testBtn.remove(); tracesBtns.clearBtn.remove(); tracesBtns.discardBtn.remove();
  tracesBtns.saveBtn.className = 'settings__btn settings__btn--ghost settings__btn--traces';
  tracesBtns.saveBtn.replaceChildren(iconEl('trash', { className: 'settings__icon' }), document.createTextNode('清除对话痕迹'));
  const tracesAllBtn = el('button', 'settings__btn settings__btn--danger-ghost settings__btn--traces');
  tracesAllBtn.type = 'button';
  tracesAllBtn.replaceChildren(iconEl('trash', { className: 'settings__icon' }), document.createTextNode('清除全部本机数据'));
  tracesBtns.row.append(tracesAllBtn);
  privacyCard.card.append(flowList, privateRow, autoMemRow, backupBox, tracesBtns.row, tracesBtns.confirm, privacyCard.status);

  const hasLocalEndpoint = () => !!(llmStoreRef.cfg && llmStoreRef.cfg.localBase);

  function renderPrivacy() {
    const autoMem = llmStoreRef.cfg?.memoryAutoRemember !== false;
    autoMemSwitch.setAttribute('aria-checked', String(autoMem));
    autoMemSwitch.dataset.on = String(autoMem);
    privateSwitch.setAttribute('aria-checked', String(privateMode));
    privateSwitch.dataset.on = String(privateMode);
    setBadge(privacyCard.badge, privateMode || isPrivateModeUnknown() ? 'warn' : 'muted',
      privateMode ? '私密模式开 · 本地'
        : isPrivateModeUnknown() ? '私密状态未确认 · 按私密开处理' : '私密模式关');
    pillPrivate.hidden = !privateMode;
    if (privateMode) setPill(pillPrivate, 'warn', '私密模式 · 本地');
    flowModel.whatEl.textContent = privateMode
      ? (hasLocalEndpoint()
        ? '私密模式开着：已切本地模型端点，不发远程 API。'
        : '私密模式开着：记忆写入与同步/派单已暂停；本地端点未设置，聊天将被拒绝发送（不走远程）。')
      : '聊天时：当次对话 + 本地找到的相关记忆，地址就是上面你填的那个。';
    flowHost.whatEl.textContent = syncStateRef?.configured
      ? '任务与同步数据只在你自己的设备之间流动。'
      : '还没连主机，这条不发生；连了也只在你自己的设备之间流动。';
  }
  let syncStateRef = null;
  // 私密状态卡单源（开关点击/外部 update 共用，不两处写文案漂移）。
  function showPrivateStatus() {
    setStatus(privacyCard.status, privateMode
      ? { kind: 'warn', title: '私密模式已开启',
          detail: hasLocalEndpoint()
            ? '记忆写入已暂停，模型已切本地端点；关掉即恢复。'
            : '记忆写入与同步/派单已暂停；本地模型端点未设置，聊天将被拒绝发送（不走远程）。' }
      : { kind: 'info', title: '私密模式已关闭', detail: '恢复正常聊天与记忆写入。' });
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
    if (typeof p.onConfigChange === 'function') p.onConfigChange();
  }, { signal });

  privateSwitch.addEventListener('click', async () => {
    const next = !privateMode;
    try {
      if (typeof llmStoreRef.setPrivateMode !== 'function') throw new Error('no-backend');
      await llmStoreRef.setPrivateMode(next);
    } catch {
      setStatus(privacyCard.status, {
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
    llmStateRef?.refresh(); // pill 同步「已配置 · 私密暂停远程」，不报未配置
    showPrivateStatus();
    if (typeof p.onPrivateModeChange === 'function') p.onPrivateModeChange(privateMode);
  }, { signal });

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
      renderStorageSub();
    } catch {
      setStatus(privacyCard.status, {
        kind: 'error', title: '没清掉',
        detail: '本机存储暂时不可用，稍后再试；数据还在。',
      });
    }
  }, { signal });

  // ---------- 菜单 ----------
  const menu = el('nav', 'settings__menu');
  menu.setAttribute('aria-label', '设置菜单');
  function menuRow(iconName, title) {
    const btn = el('button', 'settings__menu-row');
    btn.type = 'button';
    const chip = chipOf(iconName);
    const tx = el('span', 'settings__menu-tx');
    const sub = el('small');
    tx.append(el('b', null, title), sub);
    const chev = iconEl('chev', { className: 'settings__icon settings__chev' });
    btn.append(chip, tx, chev);
    return { btn, sub, chev };
  }
  const menuMem = menuRow('brain', '记忆管理');
  const menuTasks = menuRow('cal', '日程与需要你');
  const menuSecretary = menuRow('bell', '贴身秘书');
  const menuMoments = menuRow('image', '她的朋友圈');
  const menuConnect = menuRow('sync', '连接 super-agent 主机');
  const menuStorage = menuRow('storage', '本地数据');
  menuStorage.btn.setAttribute('aria-expanded', 'false');
  const storageDetail = el('div', 'settings__storage-detail');
  storageDetail.hidden = true;
  for (const [row, route] of [[menuMem, 'memory'], [menuTasks, 'tasks'],
    [menuSecretary, 'secretary'], [menuMoments, 'moments'], [menuConnect, 'connect']]) {
    row.btn.addEventListener('click', () => goto(route), { signal });
  }
  menuStorage.btn.addEventListener('click', () => {
    const open = storageDetail.hidden;
    storageDetail.hidden = !open;
    menuStorage.btn.setAttribute('aria-expanded', String(open));
    menuStorage.chev.dataset.open = String(open);
    if (open) renderStorage();
  }, { signal });
  menu.append(menuMem.btn, menuTasks.btn, menuSecretary.btn, menuMoments.btn, menuConnect.btn, menuStorage.btn, storageDetail);


  // ---------- 操控手机 L1+L2（无障碍代操作，安全闸见 phone-control.js） ----------
  const phoneCard = makeCard({
    iconName: 'shield', title: '操控手机',
    desc: '经你同意，她能替你点按、滑动、填表；全程可见、悬浮钮可急停，支付/密码/验证码页自动停手交还你。',
  });
  const phoneSteps = el('ol', 'settings__phone-steps');
  for (const step of [
    '点下面按钮去无障碍设置，找到「小桃操控」打开；',
    '若提示「受限设置」：先到 设置→应用→小桃→右上角三点→允许受限设置，验锁屏后再回来打开（ColorOS 在应用管理里）；',
    '回到聊天说「替我定个明早7点闹钟」或「替我打开设置看看」，她会先弹确认卡开会话（步数有上限、每步本地审计可查）；屏幕文字会发给你配置的模型 API 理解，支付/密码页她自动停手。',
  ]) phoneSteps.append(el('li', null, step));
  const phoneBtnRow = el('div', 'settings__btn-row');
  const phoneOpenBtn = el('button', 'settings__btn settings__btn--primary', '去开无障碍服务');
  phoneOpenBtn.type = 'button';
  const phoneAuditBtn = el('button', 'settings__btn settings__btn--ghost', '查看操控审计');
  phoneAuditBtn.type = 'button';
  phoneBtnRow.append(phoneOpenBtn, phoneAuditBtn);
  const phoneAuditBox = el('div', 'settings__status');
  phoneAuditBox.hidden = true;
  const refreshPhoneBadge = async () => {
    const native = globalThis.Capacitor?.Plugins?.PhoneControl;
    if (!native?.status) { setBadge(phoneCard.badge, 'warn', '非安卓端'); return; }
    try {
      const st = await native.status();
      setBadge(phoneCard.badge, st.accessibilityEnabled ? 'ok' : 'warn',
        st.accessibilityEnabled ? '已开启' : '未开启');
    } catch { setBadge(phoneCard.badge, 'warn', '状态未知'); }
  };
  void refreshPhoneBadge();
  phoneOpenBtn.addEventListener('click', async () => {
    const native = globalThis.Capacitor?.Plugins?.PhoneControl;
    if (!native?.openAccessibilitySettings) {
      setStatus(phoneCard.status, { kind: 'warn', title: '当前不是安卓端',
        detail: '操控手机只在安卓 App 里可用。' });
      return;
    }
    await native.openAccessibilitySettings();
  }, { signal });
  phoneAuditBtn.addEventListener('click', () => {
    const rows = globalThis.__xiaotaoPhoneControl?.audit?.() || [];
    phoneAuditBox.hidden = false;
    phoneAuditBox.dataset.kind = 'info';
    phoneAuditBox.replaceChildren(el('span', null, rows.length
      ? rows.slice(-10).map((r) => `${new Date(r.at).toLocaleTimeString()} ${r.action} ${r.basis || ''} → ${r.result}`).join('\n')
      : '还没有操控记录。'));
  }, { signal });
  phoneCard.card.append(phoneSteps, phoneBtnRow, phoneAuditBox, phoneCard.status);

  const foot = el('p', 'settings__foot', '天气 / 穿搭暂未接入真实数据源，所以这里不放假卡片。');

  // ---------- 「我的」压缩版（v1.1 去面板化） ----------
  // 首屏只留：用户头像昵称 / 助理形象入口 / 模型与连接状态一行 /
  // 设置入口；主题+模型+同步收「设置」折叠组，数据与私密（备份/
  // 清痕）+记忆管理/权限（秘书）/关于收「更多」折叠组。
  const profile = el('section', 'settings__profile');
  profile.setAttribute('aria-label', '我的资料');
  function profileRow(cls, ariaLabel, onClick) {
    const b = el('button', `settings__profile-row ${cls} m-press-soft`);
    b.type = 'button';
    b.setAttribute('aria-label', ariaLabel);
    const img = el('img', 'settings__profile-img');
    img.alt = '';
    const tx = el('span', 'settings__profile-tx');
    const name = el('b', 'settings__profile-name');
    const sub = el('small', 'settings__profile-sub');
    tx.append(name, sub);
    b.append(img, tx, iconEl('chev', { className: 'settings__icon settings__chev' }));
    b.addEventListener('click', onClick, { signal });
    return { btn: b, img, name, sub };
  }
  const userRow = profileRow('settings__profile-row--user', '我的头像与昵称', () => goto('user-avatar'));
  const asstRow = profileRow('settings__profile-row--asst', '助理形象', () => goto('avatar'));
  const statusRow = el('button', 'settings__status-line m-press-soft');
  statusRow.type = 'button';
  statusRow.setAttribute('aria-label', '模型与连接状态，点开设置');
  const statusTx = el('span', 'settings__status-line-tx');
  statusRow.append(iconEl('sparkles', { className: 'settings__icon' }), statusTx,
    iconEl('chev', { className: 'settings__icon settings__chev' }));
  profile.append(userRow.btn, asstRow.btn, statusRow);

  function foldGroup(label, sub, children) {
    const wrap = el('section', 'settings__fold');
    const toggle = el('button', 'settings__fold-toggle m-press-soft');
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', 'false');
    const tx = el('span', 'settings__profile-tx');
    tx.append(el('b', 'settings__profile-name', label),
      el('small', 'settings__profile-sub', sub));
    const chev = iconEl('chev', { className: 'settings__icon settings__chev' });
    toggle.append(tx, chev);
    const body = el('div', 'settings__fold-body');
    body.hidden = true;
    body.append(...children);
    const setOpen = (open) => {
      body.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      chev.dataset.open = String(open);
    };
    toggle.addEventListener('click', () => setOpen(body.hidden), { signal });
    wrap.append(toggle, body);
    return { wrap, setOpen, isOpen: () => !body.hidden };
  }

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
    b.append(img, el('b', '', icon.name), el('small', '', icon.sub));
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
  const promptHint = el('p', 'settings__hint',
    '这是发给模型的系统提示词全文，只写人设、记忆使用和工具规则。'
    + '改了按你的来并存手机本地；恢复默认回到出厂版（人设随当前形象）。'
    + '每轮召回的记忆片段另行附在提示词之后，不在这段文本里。');
  const hardLines = el('p', 'settings__hint settings__hard-lines',
    `硬线仅三条：${HARD_LINES.join('；')}。`);
  const promptInput = el('textarea', 'settings__prompt-input');
  promptInput.rows = 10;
  promptInput.setAttribute('aria-label', '系统提示词全文');
  const promptStatus = el('p', 'settings__hint');
  promptStatus.setAttribute('role', 'status');
  function paintPrompt() {
    const override = getSystemPromptOverride();
    promptInput.value = effectiveSystemPrompt(avatarStore.personaPrompt());
    promptStatus.textContent = override.trim()
      ? '当前是你的自定义版（人设不再随形象自动变，恢复默认可跟随）。'
      : '当前是出厂默认版（人设随当前形象与相处模式）。';
  }
  const promptSave = el('button', 'settings__prompt-btn m-press', '保存提示词');
  promptSave.type = 'button';
  promptSave.addEventListener('click', () => {
    try {
      const saved = setSystemPromptOverride(promptInput.value);
      paintPrompt();
      promptStatus.textContent = saved.trim()
        ? '已保存，之后聊天按你的提示词来。' : '已恢复默认提示词。';
    } catch (e) { promptStatus.textContent = e?.message || '没存上'; }
  }, { signal });
  const promptReset = el('button', 'settings__prompt-btn m-press-soft', '恢复默认');
  promptReset.type = 'button';
  promptReset.addEventListener('click', () => {
    resetSystemPrompt();
    promptInput.value = defaultSystemPrompt(avatarStore.personaPrompt());
    paintPrompt();
    promptStatus.textContent = '已恢复出厂默认提示词。';
  }, { signal });
  const promptBtnRow = el('div', 'settings__prompt-btns');
  promptBtnRow.append(promptSave, promptReset);
  paintPrompt();
  promptSection.append(promptHint, hardLines, promptInput, promptBtnRow, promptStatus);

  const settingsFold = foldGroup('设置', '主题 · 模型 API · 连接主机',
    [themeCard.card, llmCard.card, syncCard.card]);
  const moreFold = foldGroup('更多', '数据与私密 · 记忆管理 · 权限 · 关于',
    [privacyCard.card, menu, cta, foot]);
  const iconFold = foldGroup('App 图标', '小桃粉白 · 御姐金线 · 极简爱心 · 低调纯色',
    [iconSection]);
  const promptFold = foldGroup('系统提示词', '全文可见 · 可编辑 · 可重置',
    [promptSection]);

  // ---------- 她的心情（情绪引擎可查可重置，P0-①） ----------
  const emotionSection = el('section', 'settings__emotion-section');
  const emotionHint = el('p', 'settings__hint',
    '她有自己的心情：夸她会开心、吐槽她先共情、深夜催你睡。情绪只存手机本地，不连后端也生效；好感度会随时间慢慢淡，刷屏夸奖涨得越来越慢。');
  const emotionLine = el('p', 'settings__hint');
  emotionLine.setAttribute('role', 'status');
  emotionLine.dataset.emotionLine = '1';
  function paintEmotion() {
    try {
      const a = avatarStore.currentAssistant();
      const s = emotion.snapshot(a.presetId || 'xiaotao');
      const last = emotion.audit(a.presetId || 'xiaotao', 1)[0];
      const why = last ? ` · 最近一次${last.delta >= 0 ? '涨' : '跌'} ${Math.abs(last.delta)}（${{ praise: '夸她', casual: '闲聊', hostile: '语气冲', frustrated: '有点急', neutral: '陪她聊' }[last.reason] || last.reason}）` : '';
      emotionLine.textContent = `${a.name}现在心情：${s.moodLabel} · 好感度 ${s.affinity >= 0 ? '+' : ''}${s.affinity}（${s.tierName}）${why}`;
    } catch { emotionLine.textContent = '心情暂时读不到（本地存储不可用）'; }
  }
  const emotionReset = el('button', 'settings__prompt-btn m-press-soft', '重置当前形象的心情');
  emotionReset.type = 'button';
  emotionReset.addEventListener('click', () => {
    try {
      const a = avatarStore.currentAssistant();
      emotion.reset(a.presetId || 'xiaotao');
      paintEmotion();
      emotionLine.textContent += ' · 已重置回平静';
    } catch (e) { emotionLine.textContent = e?.message || '没重置成'; }
  }, { signal });
  paintEmotion();
  emotionSection.append(emotionHint, emotionLine, emotionReset);
  const emotionFold = foldGroup('她的心情', '情绪 · 好感度 · 可重置', [emotionSection]);
  // 本地模型（local-llm）：props 注入才挂（无桥时区内明说网页版不可用）
  const localLlmSection = p.localLlm
    ? mountLocalLlmSection({ localLlm: p.localLlm, confirmDlg: p.confirmDlg, toast: p.toast })
    : null;
  const localLlmFold = localLlmSection
    ? foldGroup('本地模型', '离线兜底 · 下载后断网也能聊', [localLlmSection.el])
    : null;
  statusRow.addEventListener('click', () => settingsFold.setOpen(true), { signal });

  function paintProfile() {
    const u = avatarStore.currentUser();
    const a = avatarStore.currentAssistant();
    if (userRow.img.getAttribute('src') !== u.src) userRow.img.src = u.src;
    userRow.name.textContent = u.name;
    userRow.sub.textContent = u.hasName ? '点按换头像 / 昵称' : '点按设置头像与昵称';
    if (asstRow.img.getAttribute('src') !== a.src) asstRow.img.src = a.src;
    asstRow.name.textContent = a.name;
    asstRow.sub.textContent = `${a.tag} · ${avatarStore.getIntimacy() === 'companion' ? '暧昧陪伴' : '普通助理'} · 点按换形象`;
    const llmTx = pillLlm.textContent.trim();
    const syncTx = pillSync.textContent.trim();
    statusTx.textContent = [llmTx, syncTx].filter(Boolean).join(' · ')
      || '模型与连接状态';
  }
  const unsubAvatar = avatarStore.subscribe(() => { paintProfile(); paintEmotion(); });

  root.append(profile, settingsFold.wrap, moreFold.wrap, iconFold.wrap, promptFold.wrap, hero);
  root.append(hero, themeCard.card, llmCard.card, syncCard.card, privacyCard.card, phoneCard.card, menu, cta, foot);
  root.append(profile, settingsFold.wrap, ...(localLlmFold ? [localLlmFold.wrap] : []), moreFold.wrap, iconFold.wrap, emotionFold.wrap, promptFold.wrap, hero);

  function goto(route) {
    if (typeof p.onGoto === 'function') p.onGoto(route);
    else location.hash = route;
  }

  let lastMenuSig = '';
  function renderMenu() {
    const sig = JSON.stringify([p.counts, p.storage, syncStateRef?.configured, storageTotal()]);
    if (sig === lastMenuSig) return; // 浅比较早退：计数/占用不变不重画菜单
    lastMenuSig = sig;
    const c = p.counts;
    if (c && Number.isFinite(c.memoryActive)) {
      menuMem.sub.textContent = `已记住 ${c.memoryActive} 条`
        + (c.memoryCandidate ? ` · 待确认 ${c.memoryCandidate} 条` : ' · 纠正 / 忘掉 / 溯源');
    } else menuMem.sub.textContent = '纠正 · 忘掉 · 溯源';
    if (c && Number.isFinite(c.tasksOpen)) {
      menuTasks.sub.textContent = c.needYou
        ? `需要你 ${c.needYou} 件 · 未完成待办 ${c.tasksOpen} 条`
        : `未完成待办 ${c.tasksOpen} 条`;
    } else menuTasks.sub.textContent = '本地待办';
    menuSecretary.sub.textContent = '提醒 · 快速捕获 · 需要你确认';
    menuMoments.sub.textContent = '她发的日常 · 点赞评论 · 只属于你们俩';
    menuConnect.sub.textContent = syncStateRef?.configured
      ? '连接主机的唯一入口 · 状态与派单'
      : '连接主机的唯一入口 · 家里部署 / 云服务器 / 只用 App';
    renderStorageSub();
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
  function renderStorageSub() {
    menuStorage.sub.textContent = `约 ${fmtBytes(storageTotal()) ?? '—'} · 记忆与对话都存在这台手机`;
  }
  function renderStorage() {
    const rows = storageParts().map(({ label, bytes }) => {
      const row = el('div', 'settings__storage-row');
      row.append(el('span', null, label), el('b', null, `约 ${fmtBytes(bytes) ?? '—'}`));
      return row;
    });
    const note = el('p', 'settings__hint', '按本机存储长度估算；模型与同步的 Key 也只在这里，不出手机。');
    storageDetail.replaceChildren(...rows, note);
    renderStorageSub();
  }

  const configDeps = {
    signal, later, testTimeoutMs, fetchImpl, transport, setStatus, setBadge, setPill,
    pillLlm, pillSync, syncSummary, providerSection,
    getProps: () => p, defaultLlm, defaultSync,
    isPrivateMode: () => privateMode, isPrivateModeUnknown,
    clearLater: (id) => { clearTimeout(id); timers.delete(id); },
    llmCard, syncCard, llmBtns, syncBtns,
    llmFields: { base: llmBase, model: llmModel, secret: llmKey },
    syncFields: { base: syncBase, secret: syncToken },
    onNotifyConfig: (kind, configured) => {
      if (typeof p.onConfigChange === 'function') {
        p.onConfigChange({ type: kind, configured });
      }
      renderStorageSub();
      if (typeof llmStoreRef.privateMode === 'boolean') privateMode = llmStoreRef.privateMode;
      renderPrivacy();
    },
  };
  const llmState = createConfigState('llm', configDeps);
  llmStateRef = llmState;
  try { providerSection.showCachedModels(); } catch { /* 私密态进屏不炸，关私密路径保持可达 */ }
  const syncState = createConfigState('sync', configDeps);
  syncStateRef = syncState;
  renderPrivacy();
  if (privateMode) {
    setStatus(privacyCard.status, {
      kind: 'warn', title: '私密模式开着',
      detail: hasLocalEndpoint()
        ? '记忆写入已暂停，模型走本地端点。'
        : '记忆写入已暂停；本地端点未设置，聊天将被拒绝发送（不走远程）。',
    });
  } else {
    setStatus(privacyCard.status, {
      kind: 'info', title: '正常模式',
      detail: '聊天会发给上面配置的模型 API；想完全本地就开私密模式。',
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { llmKey.remask(); syncToken.remask(); }
  }, { signal });

  applyTheme(theme, false);
  renderMenu();
  paintProfile();
  // 模型没配好/私密暂停时折叠组默认展开：modeBar 点进来直达
  // 处理处，不让用户再猜折叠组里藏着什么；配好后的常态首屏
  // 才是压缩版（资料行+状态一行+两个入口）。
  if (!llmState.configured || privateMode) settingsFold.setOpen(true);
  if (privateMode) moreFold.setOpen(true);

  return {
    update(nextProps) {
      const next = nextProps || {};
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
      }
      // 外部换了 store 且用户没在编辑时才回填（门面 adoptStore
      // 内含同引用/dirty 闸）, 不冲掉正在填的内容。
      llmState.adoptStore(next.llm);
      syncState.adoptStore(next.sync);
      renderMenu();
      paintProfile();
    },
    destroy() {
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
