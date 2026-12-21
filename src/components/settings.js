// C11 设置 / 用自己的模型 API / 主机同步 / 主题选择。
// 契约: docs/frontend-components-contract.md §3 C11、§2.3 组件形态、§4 后端接口面。
//
// 安全口径(本组件的硬线):
// - 已保存的 key/token 永不回填进 DOM: 输入框留空 + placeholder「已保存，留空不改」,
//   不用旧版 `••••` 前缀 hack, 也不展示尾号。保存时才从 store 读出原值透传。
// - key/token 只进 Authorization 请求头, 不进 URL、不进状态文案、不写日志
//   (本文件零 console 调用); 错误文案只报状态码与分类, 不回显响应体。
// - 显隐眼睛只作用于「刚输入还没保存」的值; 显示后 10 秒自动重新掩码,
//   失焦/切后台/保存/开始测试/销毁时立即掩码。
//
// props: { theme, onThemeChange(key) /* 必填：主题单写权归宿主，缺失时主题钮禁用明说，不静默不一致 */, onGoto(route), onConfigChange(info),
//          onGoodnight?(), counts?, storage?, assetsBase?,
//          llm?, sync?, fetchImpl?, testTimeoutMs? }
//   counts/storage 来自 C02 store 真数据; 缺失时菜单不编数字。
//   llm/sync/fetchImpl 可注入(验收 harness 用), 缺省走后端模块与全局 fetch。
// 隐私(路线图「隐私原则」): 数据流向明说; 私密模式经后端 llm.setPrivateMode
// 落盘（llm_cfg.privateMode 单一真相源，组件不直写存储键）并经
//   onPrivateModeChange 通知壳层(聊天页据此暂停记忆写入/不发模型 API);
//   清痕接 M8 clearTraces 真实现: 对话痕迹 scope=session, 「清除全部本机
//   数据」scope=all 二次确认; 报告 verified 才报清净, 失败明列不假报。
//   onClearTraces prop 可注入覆盖(验收 harness)。私密模式无本地端点时
//   聊天拒绝发送, 不走远程。
// 返回 { update(nextProps), destroy() }。

import { llm as defaultLlm, PROVIDERS } from '../llm.js';
// 线 L：注入的 fake store 无 discoverModels 时的纯发现兜底（真 store 走
// llm.discoverModels 同闸+缓存）；目录/发现逻辑单一真相源在 providers.js。
import { discoverModels as discoverModelsPure, providerById } from '../modules/providers.js';
import { clearTraces as defaultClearTraces } from '../modules/security.js';
import { sync as defaultSync } from '../api.js';
// 共享层收敛（R2 M4）：图标/el/field/fmtBytes 走 C14，卡内确认走 C12。
import { el, iconEl, fmtBytes, mountField } from './primitives.js';
import { mountInlineConfirm } from './states.js';

const THEMES = {
  xiaotao: {
    name: '小桃', label: '小桃粉白', desc: '甜美柔和',
    sub: '你的甜美专属助理 ♡', hero: 'xiaotao-hero-crop.jpg',
    thumb: 'xiaotao-card-crop.jpg', cta: '和 小 桃 说 晚 安',
  },
  nova: {
    name: 'Nova', label: '深空 Nova', desc: '星云靛蓝',
    sub: '你的星际智能助手', hero: 'nova-hero-crop.jpg',
    thumb: 'nova-hero-crop.jpg', cta: '和 Nova 说晚安',
  },
};

function hostOf(base) {
  try { return new URL(base).host; } catch { return ''; }
}

function isLocalHost(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1'
    || /^10\./.test(hostname) || /^192\.168\./.test(hostname)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(hostname) || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(hostname);
}

// 地址校验: 只收 http(s)、拒绝 URL 内嵌账号密码与查询串(key 绝不能藏在地址里)。
function validateBase(raw, label) {
  const value = String(raw || '').trim().replace(/\/+$/, '');
  if (!value) return { value, error: `${label}还没填` };
  let url;
  try { url = new URL(value); } catch {
    return { value, error: `${label}格式不对，要像 https://api.example.com/v1 这样带协议头` };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { value, error: `${label}只支持 http:// 或 https:// 开头` };
  }
  if (url.username || url.password) {
    return { value, error: `${label}里不要带账号密码，Key 填在下面的 Key 框里` };
  }
  if (url.search || url.hash) {
    return { value, error: `${label}不要带 ?参数 或 #片段，只填到路径为止` };
  }
  const warning = url.protocol === 'http:' && !isLocalHost(url.hostname)
    ? '这是公网 http 地址，Key 会明文传输，建议换 https'
    : '';
  return { value, url, warning };
}

function validateSecret(raw, { label, hasSaved, required }) {
  const value = String(raw || '').trim();
  if (!value) {
    if (hasSaved || !required) return { value, keepSaved: hasSaved };
    return { value, error: `${label}还没填` };
  }
  if (/\s/.test(value)) return { value, error: `${label}中间有空格，多半是粘贴时带进来的，删掉再试` };
  if (value.length < 8) return { value, error: `${label}太短了，不像完整的 Key，检查有没有粘全` };
  return { value };
}

// 连接测试错误分类: 每类都给「发生了什么 + 下一步怎么办」, 不回显响应体。
function classifyHttp(status, kind) {
  const secretName = kind === 'llm' ? 'API Key' : '连接密码';
  if (status === 401 || status === 403) {
    return { kind: 'auth', title: `${secretName} 被拒绝了（${status}）`,
      detail: kind === 'llm'
        ? '地址通了，但对方不认这个 Key：检查有没有粘全、是否已过期或被禁用。'
        : '主机通了，但连接密码不对：核对主机给你的连接密码，或确认主机是否允许无鉴权访问。' };
  }
  if (status === 404) {
    return { kind: 'notfound', title: '地址下没有这个接口（404）',
      detail: kind === 'llm'
        ? '多半是 API 地址少了 /v1 这类路径前缀，或填成了网页地址。'
        : '主机通了但没有任务接口：检查地址和端口是不是 Workbench 的。' };
  }
  if (status === 402) {
    return { kind: 'auth', title: '账户余额不足（402）',
      detail: '地址和 Key 都对，但账户没钱了：去服务商后台充值，或换一个预设模型。' };
  }
  if (status === 429) {
    return { kind: 'ratelimit', title: '被限流了（429）',
      detail: '对方暂时不让测：等一分钟再试，或检查账号额度。配置本身可能没问题。' };
  }
  if (status >= 500) {
    return { kind: 'server', title: `对方服务出错（${status}）`,
      detail: '这是服务端的问题，不是你的配置：稍后再测。' };
  }
  return { kind: 'http', title: `对方返回了 ${status}`,
    detail: '地址能通但请求被拒：核对地址路径与 Key 是否属于这个服务。' };
}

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
  const fetchImpl = typeof p.fetchImpl === 'function' ? p.fetchImpl : (...a) => fetch(...a);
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

  function setPill(pill, kind, text) {
    pill.dataset.kind = kind;
    pill.replaceChildren(el('i', 'settings__dot'), document.createTextNode(text));
  }

  // ---------- 通用卡片骨架 ----------
  function makeCard({ iconName, title, desc }) {
    const card = el('section', 'settings__card');
    const head = el('div', 'settings__card-head');
    const chip = el('span', 'settings__card-chip');
    chip.append(iconEl(iconName, { className: 'settings__icon' }));
    const titleEl = el('h3', 'settings__card-title', title);
    const badge = el('span', 'settings__badge');
    badge.setAttribute('role', 'status');
    head.append(chip, titleEl, badge);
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
  // 【抽取边界标记 R4】供应商区（presetRow→runDiscovery→key 防抖）
  // 状态机清单：pendingProtocol/pendingPresetId/discoverySeq/
  // discoveryTimer/llmStateRef + modelPanel DOM。后续拆独立模块时
  // 以此为界，入参 llmBase/llmKey/llmModel 字段句柄 + setStatus，
  // 出参 refresh 回调；本轮与供应商接线修复并行，不大拆冒险。
  // 线 L 供应商目录：选供应商+填 key，模型列表自动出现点选。
  // R4 P0 key 绑定：已保存的 key 只发已保存的地址——点供应商按钮
  // 换家时未填新 key 不自动发现、不复用旧 key；为上一家填的 key
  // 切家即作废。目录来源标注在 providers.js 注释（不倒给用户）。
  const presetRow = el('div', 'settings__preset-row');
  presetRow.setAttribute('role', 'group');
  presetRow.setAttribute('aria-label', '模型供应商');
  const presetBtns = {};
  let pendingProtocol = 'openai';
  let pendingPresetId = ''; // 语义=providerId（与 cfg.presetId 镜像兼容）
  let keyTypedForProvider = ''; // 当前 key 框内容是为哪家填的（切家作废）
  let discoveryAbort = null; // 在途发现可取消（切供应商/销毁）
  for (const provider of PROVIDERS) {
    const btn = el('button', 'settings__preset-btn');
    btn.type = 'button';
    btn.append(document.createTextNode(provider.label));
    if (!provider.verified && provider.source !== 'custom') {
      const badge = el('small', 'settings__preset-badge', '未实测');
      btn.append(badge);
    }
    btn.dataset.presetId = provider.id;
    btn.dataset.providerId = provider.id;
    btn.addEventListener('click', () => {
      const prevProviderId = providerById(pendingPresetId)?.id || pendingPresetId;
      // 切供应商：取消在途发现；为上一家填的 key 作废不带过去
      // （先填 key 再选供应商的顺序不作废，认作给这家填的）。
      cancelDiscovery();
      let keyCleared = false;
      if (llmKey.input.value.trim() && keyTypedForProvider
        && keyTypedForProvider !== provider.id) {
        llmKey.input.value = '';
        llmKey.remask();
        keyTypedForProvider = '';
        keyCleared = true;
      } else if (llmKey.input.value.trim() && !keyTypedForProvider) {
        keyTypedForProvider = provider.id;
      }
      pendingProtocol = provider.protocol;
      pendingPresetId = provider.id;
      let baseCleared = false;
      if (provider.base) llmBase.input.value = provider.base;
      else if (provider.source === 'custom') {
        // 切自定义不清地址会把上一家地址挂在自定义名下误存（R5 P2）：
        // 当前地址若是某家预设的继承值就清空明说；用户自己手填的
        // 独有地址保留，不误伤。
        const cur = llmBase.input.value.trim().replace(/\/+$/, '');
        const inherited = cur && PROVIDERS.some((q) => q.base
          && q.base.replace(/\/+$/, '') === cur);
        if (inherited) { llmBase.input.value = ''; baseCleared = true; }
      }
      // key 占位与绑定口径一致（R4 P 自查）：切到与已存 key 不同
      // origin 的供应商时，「已保存，留空不改」会误导以为旧 key
      // 能用——明说要填这家的；切回原地址恢复原占位。
      if (!llmKey.input.value.trim()) {
        const cfg = (llmStateRef?.store || p.llm || defaultLlm).cfg || {};
        const originOf = (u) => { try { return new URL(String(u || '')).origin; } catch { return ''; } };
        const withheld = !!cfg.key && !!llmBase.input.value.trim()
          && originOf(llmBase.input.value) !== originOf(cfg.base);
        llmKey.input.placeholder = withheld
          ? '填这家的 key（旧 key 不会带过来）'
          : cfg.key ? '已保存，留空不改' : '粘贴你的 API Key';
        if (llmKey.hintEl) {
          llmKey.hintEl.textContent = withheld
            ? '已保存的旧 key 只绑定原来的地址，不会发给这家；填这家的 key 才能保存，留空保存会被拒绝。'
            : cfg.key
              ? '已保存的不会回显；留空保存保持不变，填新值则替换。换供应商要填新家的 key，旧 key 不会带过去。'
              : '只存这台手机。粘上 key 后约 1 秒会自动向上面这家地址拉一次模型列表（只带 key，不带对话）。';
        }
      }
      llmBase.setError(''); llmModel.setError('');
      const switched = prevProviderId && prevProviderId !== provider.id;
      setStatus(llmCard.status, {
        kind: 'info', title: `已选供应商：${provider.label}`,
        detail: `${provider.note} ${baseCleared
          ? '上一家的地址已清空，填你自己的 API 地址；粘上 key 后模型列表会自动出现。'
          : keyCleared
            ? '刚才为上一家填的 key 已清空，不会发给这家；粘上这家的 key 后模型列表会自动出现。'
            : switched && !llmKey.input.value.trim()
              ? '已保存的旧 key 不会发给这家；粘上这家的 key 后模型列表会自动出现，点选再保存。'
              : '粘上 key 后模型列表会自动出现，点选再保存。'}`,
      });
      llmStateRef?.refresh();
      showCachedModels();
      // 只有本家 key（新填或同地址已存）才自动发现；换家未填不发
      if (currentKeyForDiscovery()) void runDiscovery(false);
      else llmKey.input.focus();
    }, { signal });
    presetBtns[provider.id] = btn;
    presetRow.append(btn);
  }
  const presetHint = el('p', 'settings__hint',
    '选供应商、粘 key，约 1 秒后自动向这家拉模型列表（只带 key，不带对话），已帮你选便宜的、可改选；列表拉不到时手填模型名也能保存。');
  // 上游模型列表面板：点选/刷新/缓存时间戳/过期明说
  const modelPanel = el('div', 'settings__model-panel');
  modelPanel.hidden = true;
  const modelPanelHead = el('div', 'settings__model-head');
  const modelPanelTitle = el('b', null, '模型列表');
  const modelRefreshBtn = el('button', 'settings__model-refresh', '刷新列表');
  modelRefreshBtn.type = 'button';
  modelPanelHead.append(modelPanelTitle, modelRefreshBtn);
  const modelListEl = el('div', 'settings__model-list');
  modelListEl.setAttribute('role', 'group');
  modelListEl.setAttribute('aria-label', '模型列表，点选一个');
  const modelMeta = el('p', 'settings__hint settings__model-meta');
  modelMeta.setAttribute('aria-live', 'polite');
  modelPanel.append(modelPanelHead, modelListEl, modelMeta);
  llmCard.card.append(presetRow, presetHint, llmBase.wrap, llmKey.wrap, modelPanel, llmModel.wrap, llmBtns.row, llmBtns.confirm, llmCard.status);
  let llmStateRef = null;
  let discoverySeq = 0;
  let discoveryTimer = null;

  function originOf(url) {
    try { return new URL(String(url || '').trim()).origin; } catch { return ''; }
  }
  // 取消在途发现（R5 S 接线）：本地代际+abort 与 llm 层
  // cancelDiscovery() 双取消——只 abort 本地 signal 时 llm 层在途
  // 请求仍可能落缓存，base/key 编辑后旧结果不许复活。防抖 timer
  // 不在此清：key 编辑后要重新排防抖，base 编辑后防抖照常触发、
  // 由 boundOrigin 闸明说拒绝（零出站），不静默吞掉。
  function cancelInflightDiscovery() {
    discoverySeq += 1;
    discoveryAbort?.abort();
    discoveryAbort = null;
    modelRefreshBtn.disabled = false;
    try {
      const store = llmStateRef?.store || p.llm || defaultLlm;
      store.cancelDiscovery?.();
    } catch { /* 取消失败不炸编辑 handler，代际丢弃仍兜底 */ }
  }
  function cancelDiscovery() {
    if (discoveryTimer) { clearTimeout(discoveryTimer); discoveryTimer = null; }
    cancelInflightDiscovery();
  }
  // key 绑定来源（R4 P0）：新填的 key 用新填的；已保存的 key 只在
  // 当前地址与已保存地址同 origin、且没切到另一家时才复用——点
  // 供应商按钮换家后这里返回空，绝不自动把旧 key 发给新家。
  function currentKeyForDiscovery() {
    const typed = llmKey.input.value.trim();
    if (typed) {
      return (!keyTypedForProvider || keyTypedForProvider === pendingPresetId
        || !pendingPresetId) ? typed : '';
    }
    const store = llmStateRef?.store || p.llm || defaultLlm;
    const cfg = store.cfg || {};
    if (!cfg.key) return '';
    const savedProviderId = providerById(cfg.providerId || cfg.presetId)?.id || '';
    if (pendingPresetId && savedProviderId && pendingPresetId !== savedProviderId) return '';
    const curOrigin = originOf(llmBase.input.value);
    return curOrigin && curOrigin === originOf(cfg.base) ? cfg.key : '';
  }
  const DEFAULT_REASON_TEXT = {
    current: '已保留你当前选的模型',
    cheap: '已帮你选便宜的，可改选',
    fallback: '已帮你选推荐的，可改选',
    first: '没有便宜档，已先选列表第一个，可改选',
  };
  function renderModelList(models, metaText) {
    modelPanel.hidden = false;
    modelListEl.replaceChildren(...models.map((name) => {
      const btn = el('button', 'settings__preset-btn settings__model-btn', name);
      btn.type = 'button';
      btn.dataset.model = name;
      const on = llmModel.input.value.trim() === name;
      btn.dataset.on = String(on);
      btn.setAttribute('aria-pressed', String(on));
      btn.addEventListener('click', () => {
        llmModel.input.value = name;
        llmModel.setError('');
        for (const b of modelListEl.children) {
          const sel = b.dataset.model === name;
          b.dataset.on = String(sel);
          b.setAttribute('aria-pressed', String(sel));
        }
        modelMeta.textContent = `已改选 ${name}（保存后生效）；点「刷新列表」可更新模型列表。`;
        setStatus(llmCard.status, {
          kind: 'info', title: `已选模型：${name}`,
          detail: '点「保存模型配置」生效；切换模型不丢 key，也不动已有对话。',
        });
        llmStateRef?.refresh();
      }, { signal });
      return btn;
    }));
    modelMeta.textContent = metaText || '';
  }
  function showCachedModels() {
    // 读缓存永不炸屏（R4 P1：私密无本地时旧 cachedModels 抛错，
    // 进设置页/点供应商直接断 handler、关私密的路被堵）。llm 层
    // 已改读不抛，这里再兜一层 fake store 抛错。
    try {
      const store = llmStateRef?.store || p.llm || defaultLlm;
      if (typeof store.cachedModels !== 'function') return;
      // 传 typed key 验指纹（R5 S 接线）：框里是新账号的 key 时，
      // 旧账号缓存列表不展示（llm 层指纹不一致返回 null），防点选
      // +保存配错账号；无 typed key 时 llm 层按已存 key 上下文验。
      const cached = store.cachedModels({
        providerId: pendingPresetId,
        base: llmBase.input.value.trim(),
        protocol: pendingProtocol,
        key: llmKey.input.value.trim() || undefined,
      });
      if (!cached?.models?.length) {
        // 无可展示缓存就收起旧面板：上一家/旧账号列表不许残留上屏
        // 被误点选（切供应商/换 key 后尤其）。
        modelPanel.hidden = true;
        modelListEl.replaceChildren();
        modelMeta.textContent = '';
        return;
      }
    const when = fmtCacheTime(cached.fetchedAt);
      renderModelList(cached.models, cached.stale
        ? `缓存列表（${when} 拉的，已过期）：点「刷新列表」更新，或直接点选。`
        : `缓存列表（${when} 拉的，24 小时内新鲜）：点选即可，点「刷新列表」强制更新。`);
    } catch { /* 缓存读不到就不展示，不炸屏、不编列表 */ }
  }
  // boundOrigin 仅防抖自动发现传（typed key 填写时的地址 origin，
  // R5 S 接线）：防抖窗口内改 base 到新 origin，llm/纯发现层零
  // 出站拒绝并明说。手动刷新/点供应商是当场意志，不传。
  async function runDiscovery(force, boundOrigin = '') {
    const base = llmBase.input.value.trim().replace(/\/+$/, '');
    const key = currentKeyForDiscovery();
    if (!base || !key) {
      // 手动刷新没 key/没地址明说，不做静默死按钮；自动触发不打扰
      if (force) {
        setStatus(llmCard.status, {
          kind: 'warn', title: '还拉不了模型列表',
          detail: !base
            ? '先选供应商或填 API 地址。'
            : '还没填这家的 key（已保存的旧 key 不会发给新地址）；粘上这家的 key 后列表会自动出现，也可以手填模型名保存。',
        });
      }
      return;
    }
    const seq = ++discoverySeq;
    discoveryAbort?.abort();
    discoveryAbort = new AbortController();
    const discSignal = discoveryAbort.signal;
    modelPanel.hidden = false;
    modelRefreshBtn.disabled = true;
    modelMeta.textContent = '正在拉模型列表…';
    const store = llmStateRef?.store || p.llm || defaultLlm;
    try {
      let result;
      if (typeof store.discoverModels === 'function') {
        result = await store.discoverModels({
          providerId: pendingPresetId, base, protocol: pendingProtocol, key,
          force, fetchImpl, signal: discSignal,
          boundOrigin: boundOrigin || undefined,
          currentModel: llmModel.input.value.trim(),
        });
      } else {
        // 注入 fake store 的兜底：纯发现（无缓存落盘），私密态明说拒绝
        if (store.privateMode) {
          throw Object.assign(new Error('私密模式开着：已拒绝向远程拉模型列表'),
            { kind: 'private', hint: '本地模型名可手动填。' });
        }
        const r = await discoverModelsPure({
          base, protocol: pendingProtocol, key, fetchImpl, signal: discSignal,
          boundOrigin: boundOrigin || undefined,
        });
        result = { models: r.models, fetchedAt: Date.now(), fromCache: false,
          stale: false, defaultModel: '', defaultReason: '' };
      }
      if (seq !== discoverySeq) return; // 已有更新的一次发现，旧结果不覆盖
      const current = llmModel.input.value.trim();
      if (result.defaultModel && (!current || !result.models.includes(current))) {
        llmModel.input.value = result.defaultModel;
        llmModel.setError('');
      }
      const when = fmtCacheTime(result.fetchedAt);
      const reason = DEFAULT_REASON_TEXT[result.defaultReason] || '';
      if (result.stale) {
        // 刷新失败说真因、不误标过期（R5 体验 P2）：llm 层 stale 结果
        // 自带 error{kind,message}，此前 UI 丢弃只报「刷新没成功」，
        // 且刚拉的列表也被标「已过期」。真因就近写进面板 meta，
        // 年龄按 fetchedAt 真算（24 小时内明说还没过期）。
        const cause = String(result.error?.message || '')
          .replace(/（[^）]*[A-Za-z]{3,}[^）]*）/g, '').replace(/\s+/g, ' ').trim()
          || '没拉到新列表（原因未知）';
        const fresh = Number.isFinite(result.fetchedAt)
          && Date.now() - result.fetchedAt < 24 * 3600 * 1000;
        const ageTx = fresh
          ? `先用 ${when} 的列表（还没过期，可以直接点选）`
          : `先用 ${when} 的旧列表（已过期）`;
        renderModelList(result.models,
          `刷新没成功：${cause}。${ageTx}；也可手填模型名。`);
        setStatus(llmCard.status, {
          kind: 'warn', title: '刷新没成功，列表还是旧的',
          detail: `${cause}。${ageTx}；当前选：${llmModel.input.value.trim() || '未选'}，也可手填模型名保存。`,
        });
      } else {
        renderModelList(result.models,
          `${result.fromCache ? '缓存列表' : '刚拉到的列表'}（${when}，共 ${result.models.length} 个）。${reason}。`);
        setStatus(llmCard.status, {
          kind: 'ok',
          title: `模型列表已出现 · 共 ${result.models.length} 个`,
          detail: `当前选：${llmModel.input.value.trim() || '未选'}。点选可换，点「保存模型配置」生效。`,
        });
      }
    } catch (e) {
      if (seq !== discoverySeq || e?.kind === 'aborted') return;
      // 真因就近面板（R5 体验 P2）：401/连不上原因直接写在模型列表
      // 面板里，不用下滑到表单底部状态卡才看得到（下方人话同源）。
      modelMeta.textContent = '列表没拉到：可以手填模型名保存，不影响使用。';
      const rawDetail = `${e?.message || e}${e?.hint ? ` ${e.hint}` : ''}`;
      // 剥掉括号里的英文原文（Failed to fetch / 上游 error 原文），
      // 屏面只留人话，原文收进技术详情折叠（R4 体验 P1）。
      const humanDetail = rawDetail
        .replace(/（[^）]*[A-Za-z]{3,}[^）]*）/g, '')
        .replace(/\s+/g, ' ').trim()
        || '连不上对方拉模型列表：可能是地址不对、服务没开，或被跨域拦截。';
      modelMeta.textContent = `列表没拉到：${humanDetail} 可以在下面手填模型名保存，不影响使用。`;
      setStatus(llmCard.status, {
        kind: 'error', title: '模型列表没拉到',
        detail: /手动填模型名|手填模型名/.test(humanDetail)
          ? humanDetail : `${humanDetail} 也可以在下面手动填模型名，不影响保存。`,
        techDetail: rawDetail !== humanDetail ? rawDetail : '',
      });
    } finally {
      if (seq === discoverySeq) modelRefreshBtn.disabled = false;
      llmStateRef?.refresh();
    }
  }
  modelRefreshBtn.addEventListener('click', () => { void runDiscovery(true); }, { signal });
  // base 编辑取消在途发现（R5 S 接线）：旧地址的在途请求真 abort、
  // 旧结果不落缓存不上屏。防抖 timer 不清——key 防抖待发时改址，
  // 触发时 boundOrigin 闸零出站明说，不静默。
  llmBase.input.addEventListener('input', () => {
    cancelInflightDiscovery();
  }, { signal });
  // 填 key 后自动发现（防抖 900ms，hint/presetHint 已明说会出站）：
  // 选了供应商才自动拉；记录这把 key 是为哪家填的，切家作废。
  // key 编辑先取消在途（旧 key 的请求作废），boundOrigin 捕获
  // 填写当刻的地址 origin，防抖触发时传 llm 层验绑定。
  llmKey.input.addEventListener('input', () => {
    cancelInflightDiscovery();
    if (pendingPresetId) keyTypedForProvider = pendingPresetId;
    const len = llmKey.input.value.trim().length;
    if (len >= 8 || len === 0) llmKey.setError('');
    if (!pendingPresetId) return;
    const boundOrigin = originOf(llmBase.input.value);
    if (discoveryTimer) clearTimeout(discoveryTimer);
    discoveryTimer = later(() => {
      discoveryTimer = null;
      const n = llmKey.input.value.trim().length;
      if (n >= 8) void runDiscovery(false, boundOrigin);
      else if (n > 0) {
        // 短 key 不静默（R5 体验 P2）：粘入不到 8 位不触发自动发现，
        // 当场明说原因，别让用户对着「约 1 秒自动拉列表」干等。
        llmKey.setError('这个 key 太短了（不到 8 位），多半没粘全；粘全后会自动拉模型列表。');
      }
    }, 900);
  }, { signal });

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
    const chip = el('span', 'settings__flow-chip');
    chip.append(iconEl(iconName, { className: 'settings__icon' }));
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

  // ---------- 记忆备份导出/导入（R5 收工关键路径） ----------
  // 引擎 memory.exportBackup/importBackup 已就绪；此处只做 UI 接线。
  // 换签名/卸载重装/换机前必须先导出：原生 Filesystem/Share 插件若
  // 在场走原生保存+分享，Web 形态走系统分享/下载，全部失败时备份
  // 文本常驻可复制——任何一路都不许假报「已导出」。
  const backupBox = el('div', 'settings__backup');
  const backupHead = el('div', 'settings__backup-head');
  backupHead.append(
    el('b', null, '记忆备份（导出 / 导入）'),
    el('small', null, '卸载重装或换手机前，先导出一份存好'),
  );
  const backupDesc = el('p', 'settings__hint',
    '备份只含记忆库（已记住、待确认、已忘掉记录），不含 API Key / 连接密码、聊天记录、秘书与日程数据。导入也不会改这些。');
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
  // 导出文本兜底区：生成后常驻显示，文件保存失败也能复制走。
  const exportOut = el('div', 'settings__backup-out');
  exportOut.hidden = true;
  const exportOutHint = el('p', 'settings__hint');
  const exportText = el('textarea', 'settings__backup-text');
  exportText.readOnly = true;
  exportText.rows = 4;
  exportText.setAttribute('aria-label', '备份文本（可全选复制）');
  const copyBackupBtn = el('button', 'settings__btn settings__btn--ghost', '复制备份文本');
  copyBackupBtn.type = 'button';
  exportOut.append(exportOutHint, exportText, copyBackupBtn);
  // 粘贴导入区：文件选择器不可用时的同等路径。
  const pasteBox = el('div', 'settings__backup-out');
  pasteBox.hidden = true;
  const pasteText = el('textarea', 'settings__backup-text');
  pasteText.rows = 4;
  pasteText.placeholder = '把备份文件里的全部文本粘贴到这里';
  pasteText.setAttribute('aria-label', '粘贴备份文本');
  const pasteParseBtn = el('button', 'settings__btn settings__btn--ghost', '解析并预览');
  pasteParseBtn.type = 'button';
  pasteBox.append(pasteText, pasteParseBtn);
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
  const backupStatus = el('div', 'settings__status');
  backupStatus.setAttribute('aria-live', 'polite');
  backupStatus.hidden = true;
  backupBox.append(backupHead, backupDesc, backupBtnRow, importFile,
    exportOut, pasteBox, previewBox, backupStatus);

  const backupEnv = () => p.backupEnv || {};
  async function backupMemory() {
    if (p.memory && typeof p.memory.exportBackup === 'function') return p.memory;
    const mod = await import('../memory.js');
    return mod.memory;
  }
  const SOURCE_LABEL = {
    manual: '手动记的', 'chat-rule': '聊天里记的', 'llm-extract': '模型整理记的',
    import: '导入的', sync: '同步的', dream: '整理生成的',
    'undo-restore': '撤销恢复的', test: '测试的',
  };
  // 备份文本解析预览（只读不导入）：结构/完整性与引擎 parseBackup
  // 同口径校验，坏文件在预览阶段就人话拒绝，不进确认区。
  async function parseBackupPreview(text) {
    let outer;
    try { outer = JSON.parse(text); } catch {
      return { error: '这不是合法的备份文本（解析不出内容），可能没复制全或选错了文件。' };
    }
    if (!outer || outer.kind !== 'sa-memory-backup' || outer.schema !== 2
      || typeof outer.payload !== 'string' || typeof outer.checksum !== 'string') {
      return { error: '这不是本 App 导出的记忆备份文件（格式对不上），请确认选的是导出时存的那个文件。' };
    }
    try {
      const { cyrb53 } = await import('../modules/storage.js');
      if (cyrb53(outer.payload) !== outer.checksum) {
        return { error: '备份文件完整性校验不过（已损坏或被改过），不能导入；请重新导出一份再试。' };
      }
    } catch { /* 校验函数加载失败时交引擎导入时校验，预览不明说已验 */ }
    let db;
    try { db = JSON.parse(outer.payload); } catch {
      return { error: '备份内容解析失败，文件可能损坏；请重新导出一份再试。' };
    }
    if (!db || !Array.isArray(db.items) || !Array.isArray(db.tombstones)) {
      return { error: '备份内容结构不对（缺记忆条目），不能导入。' };
    }
    const byStatus = {};
    const bySource = {};
    for (const item of db.items) {
      const st = item?.status === 'candidate' ? 'candidate' : 'active';
      byStatus[st] = (byStatus[st] || 0) + 1;
      const src = SOURCE_LABEL[item?.source] || '其它来源';
      bySource[src] = (bySource[src] || 0) + 1;
    }
    return {
      total: db.items.length,
      active: byStatus.active || 0,
      candidate: byStatus.candidate || 0,
      tombstones: db.tombstones.length,
      sources: Object.entries(bySource).sort((a, b) => b[1] - a[1]),
      exportedAt: Number.isFinite(outer.exported_at) ? outer.exported_at : null,
      deviceTail: typeof db.device_id === 'string' && db.device_id
        ? db.device_id.slice(-6) : '',
    };
  }
  function backupFilename(now = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    return `super-agent-memory-backup-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
      + `-${pad(now.getHours())}${pad(now.getMinutes())}.json`;
  }

  let exportBusy = false;
  exportBtn.addEventListener('click', async () => {
    if (exportBusy) return;
    exportBusy = true;
    exportBtn.disabled = true;
    try {
      const memory = await backupMemory();
      const text = memory.exportBackup();
      if (typeof text !== 'string' || !text) throw new Error('empty-backup');
      const preview = await parseBackupPreview(text);
      if (preview.error) throw new Error(preview.error);
      const filename = backupFilename(backupEnv().now ? new Date(backupEnv().now()) : new Date());
      // 文本兜底先亮出来：下面任何一路失败，用户都有完整备份可复制。
      exportText.value = text;
      exportOutHint.textContent = `备份文件 ${filename}，共 ${preview.total} 条记忆`
        + `（已记住 ${preview.active} · 待确认 ${preview.candidate} · 已忘掉记录 ${preview.tombstones}）。`
        + '下面是完整备份文本，文件没存好时可复制保存。';
      exportOut.hidden = false;
      const env = backupEnv();
      const cap = env.capacitor ?? globalThis.Capacitor;
      const fs = cap?.Plugins?.Filesystem;
      const share = cap?.Plugins?.Share;
      const nav = env.navigator ?? globalThis.navigator;
      let savedHow = '';
      let shareCancelled = false;
      if (fs && typeof fs.writeFile === 'function') {
        try {
          const written = await fs.writeFile({
            path: filename, data: text, directory: 'DOCUMENTS', encoding: 'utf8',
          });
          savedHow = 'native';
          if (share && typeof share.share === 'function' && written?.uri) {
            try {
              await share.share({ title: '记忆备份', url: written.uri });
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
            const written = await fs.writeFile({
              path: `memory-backup/${filename}`, data: text,
              directory: 'CACHE', encoding: 'utf8', recursive: true,
            });
            if (!written?.uri) throw new Error('no-uri');
            await share.share({ title: '记忆备份', url: written.uri });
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
      if (savedHow === 'native' || savedHow === 'native-share') {
        setStatus(backupStatus, {
          kind: 'ok', title: `备份已保存：${filename}`,
          detail: `共 ${preview.total} 条记忆，已存到手机文档目录${savedHow === 'native-share' ? '并打开了分享' : ''}。确认文件真的在，再卸载旧版或换机。`,
        });
      } else if (savedHow === 'share' || savedHow === 'native-cache-share') {
        setStatus(backupStatus, {
          kind: 'ok', title: '已打开系统分享',
          detail: `请把 ${filename} 存到文件/网盘/发给自己，确认存好再卸载旧版。`
            + (savedHow === 'native-cache-share'
              ? '备份文件暂存在 App 缓存里，卸载会一起清掉，必须先分享存到 App 外。'
              : '没存成的话下方文本可复制。'),
        });
      } else if (savedHow === 'download') {
        setStatus(backupStatus, {
          kind: 'warn', title: `已触发下载：${filename}`,
          detail: '请确认文件真的下载存好了再卸载旧版；如果 App 内没弹出保存，用下方「复制备份文本」把完整备份复制保存。',
        });
      } else if (shareCancelled) {
        setStatus(backupStatus, {
          kind: 'warn', title: '你取消了分享，备份还没导出',
          detail: '完整备份文本在下方，复制保存好再卸载旧版；也可以再点一次导出。',
        });
      } else {
        setStatus(backupStatus, {
          kind: 'warn', title: '文件没能自动保存，备份文本在下方',
          detail: '请点「复制备份文本」把完整备份粘贴保存到文件/备忘录，确认存好再卸载旧版。',
        });
      }
    } catch (e) {
      setStatus(backupStatus, {
        kind: 'error', title: '导出没成功',
        detail: '现有记忆没动。可以重启 App 再试；一直失败先别卸载旧版。',
        techDetail: e?.message && e.message !== 'empty-backup' ? String(e.message) : '',
      });
    } finally {
      exportBusy = false;
      exportBtn.disabled = false;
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
        kind: 'ok', title: '备份文本已复制',
        detail: '粘贴保存到文件或备忘录里，确认存好再卸载旧版。导入时选「粘贴文本导入」粘回来即可。',
      });
    } catch {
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
    const sourceTx = preview.sources.length
      ? preview.sources.map(([k, n]) => `${k} ${n} 条`).join('、') : '无条目';
    previewSummary.textContent = `这份备份共 ${preview.total} 条记忆`
      + `（已记住 ${preview.active} · 待确认 ${preview.candidate}），已忘掉记录 ${preview.tombstones} 条。`
      + `来源：${sourceTx}。`
      + (preview.exportedAt ? `导出于 ${fmtCacheTime(preview.exportedAt)}。` : '')
      + (preview.deviceTail ? `来源设备尾号 ${preview.deviceTail}。` : '');
    previewSemantics.textContent = (mode === 'merge'
      ? '合并导入：备份里的记忆并进现有记忆库，同条以较新的为准；你已经忘掉的不会被带回来，现有记忆不删。'
      : '替换导入：现有记忆库会被这份备份整库替换，备份里没有的现有记忆会被删掉且不可恢复。建议先导出一份当前备份再替换。')
      + '备份不含 API Key / 连接密码、聊天记录、秘书与日程数据，导入不会改这些。';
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
  async function stageImport(text, fromLabel) {
    const clean = String(text || '').trim();
    if (!clean) {
      setStatus(backupStatus, {
        kind: 'error', title: '没有可导入的内容',
        detail: `${fromLabel}是空的，没有导入，现有记忆没动。`,
      });
      return;
    }
    const preview = await parseBackupPreview(clean);
    if (preview.error) {
      pendingImport = null;
      renderImportPreview();
      setStatus(backupStatus, {
        kind: 'error', title: '这份备份导入不了',
        detail: `${preview.error}没有导入，现有记忆没动。`,
      });
      return;
    }
    pendingImport = { text: clean, preview, replaceArmed: false };
    modeRadios.merge.checked = true;
    modeRadios.replace.checked = false;
    renderImportPreview();
    setStatus(backupStatus, {
      kind: 'info', title: '备份已解析，先看预览再确认',
      detail: '确认条数和导入方式没问题，再点下方确认按钮；现在还没导入。',
    });
    importConfirmBtn.focus();
  }
  importBtn.addEventListener('click', () => { importFile.click(); }, { signal });
  importFile.addEventListener('change', async () => {
    const file = importFile.files?.[0];
    importFile.value = '';
    if (!file) return;
    try {
      if (file.size > 20 * 1024 * 1024) {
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
      await stageImport(text, '选的文件');
    } catch {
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
    const mode = modeRadios.replace.checked ? 'replace' : 'merge';
    if (mode === 'replace' && !pendingImport.replaceArmed) {
      pendingImport.replaceArmed = true;
      renderImportPreview();
      setStatus(backupStatus, {
        kind: 'warn', title: '替换会删掉现有记忆',
        detail: '备份里没有的现有记忆将被整库替换删掉且不可恢复。确定就再点一次确认按钮；不确定先取消，导出一份当前备份再来。',
      });
      return;
    }
    importBusy = true;
    importConfirmBtn.disabled = true;
    try {
      const memory = await backupMemory();
      const r = memory.importBackup(pendingImport.text, { mode });
      const added = r?.added ?? 0;
      const skipped = r?.skipped ?? 0;
      const tombstoned = r?.tombstoned ?? 0;
      const rejected = r?.rejected ?? 0;
      pendingImport = null;
      renderImportPreview();
      pasteText.value = '';
      setStatus(backupStatus, {
        kind: 'ok',
        title: mode === 'merge' ? '合并导入完成' : '替换导入完成',
        detail: mode === 'merge'
          ? `新增/更新 ${added} 条，跳过 ${skipped} 条（重复、已被忘掉或无效），已忘掉记录 ${tombstoned} 条生效，拒绝 ${rejected} 条异常条目。去记忆页能看到导入的记忆。`
          : `记忆库已替换为备份内容：共 ${added} 条，已忘掉记录 ${tombstoned} 条，跳过 ${skipped} 条无效，拒绝 ${rejected} 条异常条目。原有记忆已被替换。`,
      });
      if (typeof p.onBackupImported === 'function') p.onBackupImported();
      renderStorageSub();
    } catch (e) {
      const msg = String(e?.message || e || '');
      const detail = /checksum|完整性/.test(msg)
        ? '备份文件完整性校验不过（已损坏或被改过），没有导入，现有记忆没动。请重新导出一份再试。'
        : /JSON|格式|结构|kind|schema|payload/.test(msg)
          ? '这不是本 App 导出的记忆备份文件，没有导入，现有记忆没动。'
          : '导入没完成，请重试；不确定现有记忆状态时，先导出一份当前备份再试。';
      setStatus(backupStatus, {
        kind: 'error', title: '导入没成功', detail,
        techDetail: msg && !detail.includes(msg) ? msg : '',
      });
    } finally {
      importBusy = false;
      importConfirmBtn.disabled = false;
    }
  }, { signal });

  const tracesBtns = makeButtons({ saveLabel: '清除对话痕迹', testLabel: 'x', clearLabel: 'x' });
  tracesBtns.testBtn.remove();
  tracesBtns.clearBtn.remove();
  tracesBtns.discardBtn.remove();
  tracesBtns.saveBtn.className = 'settings__btn settings__btn--ghost settings__btn--traces';
  tracesBtns.saveBtn.replaceChildren(iconEl('trash', { className: 'settings__icon' }), document.createTextNode('清除对话痕迹'));
  const tracesAllBtn = el('button', 'settings__btn settings__btn--danger-ghost settings__btn--traces');
  tracesAllBtn.type = 'button';
  tracesAllBtn.replaceChildren(iconEl('trash', { className: 'settings__icon' }), document.createTextNode('清除全部本机数据'));
  tracesBtns.row.append(tracesAllBtn);
  privacyCard.card.append(flowList, privateRow, backupBox, tracesBtns.row, tracesBtns.confirm, privacyCard.status);

  const llmStoreRef = p.llm || defaultLlm;
  let privateMode = typeof p.privateMode === 'boolean'
    ? p.privateMode
    : llmStoreRef.privateMode === true;
  const hasLocalEndpoint = () => !!(llmStoreRef.cfg && llmStoreRef.cfg.localBase);

  function renderPrivacy() {
    privateSwitch.setAttribute('aria-checked', String(privateMode));
    privateSwitch.dataset.on = String(privateMode);
    setBadge(privacyCard.badge, privateMode ? 'warn' : 'muted',
      privateMode ? '私密模式开 · 本地' : '私密模式关');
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
    if (privateMode) { llmKey.remask(); syncToken.remask(); cancelDiscovery(); }
    renderPrivacy();
    llmStateRef?.refresh(); // pill 同步「已配置 · 私密暂停远程」，不报未配置
    setStatus(privacyCard.status, privateMode
      ? { kind: 'warn', title: '私密模式已开启',
          detail: hasLocalEndpoint()
            ? '记忆写入已暂停，模型已切本地端点；关掉即恢复。'
            : '记忆写入与同步/派单已暂停；本地模型端点未设置，聊天将被拒绝发送（不走远程）。' }
      : { kind: 'info', title: '私密模式已关闭',
          detail: '恢复正常聊天与记忆写入。' });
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
    const chip = el('span', 'settings__card-chip');
    chip.append(iconEl(iconName, { className: 'settings__icon' }));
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
  const menuConnect = menuRow('sync', '连接 super-agent 主机');
  const menuStorage = menuRow('storage', '本地数据');
  menuStorage.btn.setAttribute('aria-expanded', 'false');
  const storageDetail = el('div', 'settings__storage-detail');
  storageDetail.hidden = true;
  menuMem.btn.addEventListener('click', () => goto('memory'), { signal });
  menuTasks.btn.addEventListener('click', () => goto('tasks'), { signal });
  menuSecretary.btn.addEventListener('click', () => goto('secretary'), { signal });
  menuConnect.btn.addEventListener('click', () => goto('connect'), { signal });
  menuStorage.btn.addEventListener('click', () => {
    const open = storageDetail.hidden;
    storageDetail.hidden = !open;
    menuStorage.btn.setAttribute('aria-expanded', String(open));
    menuStorage.chev.dataset.open = String(open);
    if (open) renderStorage();
  }, { signal });
  menu.append(menuMem.btn, menuTasks.btn, menuSecretary.btn, menuConnect.btn, menuStorage.btn, storageDetail);

  const foot = el('p', 'settings__foot', '天气 / 穿搭暂未接入真实数据源，所以这里不放假卡片。');
  root.append(hero, themeCard.card, llmCard.card, syncCard.card, privacyCard.card, menu, cta, foot);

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
    menuConnect.sub.textContent = syncStateRef?.configured
      ? '连接主机的唯一入口 · 状态与派单'
      : '连接主机的唯一入口 · 家里部署 / 云服务器 / 只用 App';
    renderStorageSub();
  }

  // 本地占用真数字: 只读各键长度估算(UTF-16 约 2 字节/字), 不读内容进文案。
  function storageParts() {
    if (p.storage && Array.isArray(p.storage.parts)) return p.storage.parts;
    const groups = [
      ['记忆库', ['sa_mem_v1']],
      ['对话记录', ['sa_chat_v1']],
      ['本地待办', ['sa_tasks_v1']],
      ['配置与主题', ['sa_llm_v1', 'sa_sync_v1', 'sa_theme']],
    ];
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

  // ---------- 配置卡状态机(llm / sync 共用) ----------
  // badge 优先级: 测试中 > 有未保存修改 > 上次测试结果 > 已配置未测试 > 未配置。
  function makeConfigState(kind) {
    const isLlm = kind === 'llm';
    const ui = isLlm ? llmCard : syncCard;
    const btns = isLlm ? llmBtns : syncBtns;
    const fields = isLlm
      ? { base: llmBase, model: llmModel, secret: llmKey }
      : { base: syncBase, secret: syncToken };
    const state = {
      kind, isLlm, ui, btns, fields,
      store: (isLlm ? p.llm : p.sync) || (isLlm ? defaultLlm : defaultSync),
      snapshot: { base: '', model: '', hasSecret: false, protocol: 'openai', presetId: '' },
      testing: false, lastTest: null, inflight: null,
      get configured() {
        return isLlm
          ? !!(this.snapshot.base && this.snapshot.model && this.snapshot.hasSecret)
          : !!this.snapshot.base;
      },
      get dirty() {
        if (fields.base.input.value.trim().replace(/\/+$/, '') !== this.snapshot.base) return true;
        if (isLlm && fields.model.input.value.trim() !== this.snapshot.model) return true;
        if (isLlm && pendingProtocol !== this.snapshot.protocol) return true;
        return fields.secret.input.value.trim().length > 0;
      },
    };

    function refresh() {
      const { badge } = ui;
      if (state.testing) setBadge(badge, 'busy', '测试中…');
      else if (state.dirty && state.lastTest?.ok) setBadge(badge, 'warn', '连接通了 · 未保存');
      else if (state.dirty) setBadge(badge, 'warn', '有未保存修改');
      else if (state.lastTest?.ok) setBadge(badge, 'ok', `已连接 · ${state.lastTest.at}`);
      else if (state.lastTest) setBadge(badge, 'error', `连接失败 · ${state.lastTest.label}`);
      else if (state.configured) setBadge(badge, 'info', '已配置 · 未测试');
      else if (state.snapshot.base || state.snapshot.hasSecret) setBadge(badge, 'warn', '配置不完整');
      else setBadge(badge, 'muted', isLlm ? '未配置' : '未配置 · 独立运行');

      btns.saveBtn.disabled = state.testing || (!state.dirty && state.configured);
      btns.saveBtn.textContent = !state.dirty && state.configured
        ? '已保存'
        : (isLlm ? '保存模型配置' : '保存同步配置');
      btns.testBtn.disabled = state.testing;
      btns.testBtn.lastChild.textContent = state.testing ? '测试中…' : '测试连接';
      btns.clearBtn.hidden = !(state.snapshot.base || state.snapshot.hasSecret);
      btns.clearBtn.disabled = state.testing;
      btns.discardBtn.hidden = !state.dirty || state.testing;

      if (isLlm) {
        for (const provider of PROVIDERS) {
          const canonical = providerById(pendingPresetId)?.id || pendingPresetId;
          const on = canonical === provider.id
            || (!pendingPresetId && provider.base
              && fields.base.input.value.trim().replace(/\/+$/, '') === provider.base
              && pendingProtocol === provider.protocol);
          presetBtns[provider.id].dataset.on = String(!!on);
          presetBtns[provider.id].setAttribute('aria-pressed', String(!!on));
        }
        if (state.testing) setPill(pillLlm, 'busy', '模型测试中…');
        else if (state.lastTest?.ok && !state.dirty) setPill(pillLlm, 'ok', `模型已连接 · ${state.snapshot.model}`);
        else if (state.lastTest && !state.dirty) setPill(pillLlm, 'error', '模型连接失败');
        else if (state.configured) setPill(pillLlm, 'info', privateMode
          ? `模型已配置 · 私密模式暂停远程（${state.snapshot.model}）`
          : `模型已配置 · ${state.snapshot.model}`);
        else setPill(pillLlm, 'muted', '模型未配置');
      } else {
        if (state.testing) setPill(pillSync, 'busy', '同步测试中…');
        else if (state.lastTest?.ok && !state.dirty) setPill(pillSync, 'ok', '主机已连接');
        else if (state.lastTest && !state.dirty) setPill(pillSync, 'error', '主机连接失败');
        else if (state.configured) setPill(pillSync, 'info', '主机已配置 · 未测试');
        else setPill(pillSync, 'muted', '独立运行 · 未连主机');
        syncSummary.textContent = state.configured
          ? `已配置主机 ${hostOf(state.snapshot.base) || ''}，状态看右上角；改连接去连接中心。`
          : '还没连主机，App 独立运行不受影响。想连就去连接中心配对。';
      }
    }
    state.refresh = refresh;

    function fillFromStore({ keepStatus = false } = {}) {
      const cfg = state.store.cfg || {};
      state.snapshot = {
        base: String(cfg.base || '').replace(/\/+$/, ''),
        model: String(cfg.model || ''),
        hasSecret: !!(isLlm ? cfg.key : cfg.token),
        protocol: cfg.protocol === 'anthropic' ? 'anthropic' : 'openai',
        presetId: String(cfg.providerId || cfg.presetId || ''),
      };
      if (isLlm) {
        pendingProtocol = state.snapshot.protocol;
        pendingPresetId = state.snapshot.presetId;
        keyTypedForProvider = '';
      }
      fields.base.input.value = state.snapshot.base;
      if (isLlm) fields.model.input.value = state.snapshot.model;
      fields.secret.input.value = '';
      fields.secret.remask();
      fields.secret.syncSecretBtns();
      fields.secret.input.placeholder = state.snapshot.hasSecret
        ? '已保存，留空不改'
        : (isLlm ? '粘贴你的 API Key' : '留空则不带鉴权');
      fields.secret.hintEl.textContent = state.snapshot.hasSecret
        ? '已保存的不会回显；留空保存保持不变，填新值则替换。换供应商要填新家的 key，旧 key 不会带过去。'
        : (isLlm
          ? '只存这台手机。粘上 key 后约 1 秒会自动向上面这家地址拉一次模型列表（只带 key，不带对话）。'
          : '主机开了鉴权才需要填；只存这台手机。');
      for (const f of Object.values(fields)) f.setError('');
      btns.confirm.hidden = true;
      if (!keepStatus) {
        state.lastTest = null;
        if (state.configured) {
          setStatus(ui.status, {
            kind: 'info',
            title: isLlm ? `已配置：${state.snapshot.model} @ ${hostOf(state.snapshot.base)}`
              : `已配置主机：${hostOf(state.snapshot.base)}`,
            detail: isLlm && privateMode
              ? '模型已配置 · 私密模式暂停远程与记忆写入；关掉私密模式（下方数据与私密）后恢复，配置没有丢。'
              : '还没测过连接，点「测试连接」确认真的能通。',
          });
        } else if (state.snapshot.base || state.snapshot.hasSecret) {
          const missing = [];
          if (!state.snapshot.base) missing.push(isLlm ? 'API 地址' : '主机地址');
          if (isLlm && !state.snapshot.model) missing.push('模型名');
          if (isLlm && !state.snapshot.hasSecret) missing.push('API Key');
          setStatus(ui.status, {
            kind: 'warn', title: `配置不完整：还差 ${missing.join('、')}`,
            detail: isLlm ? '补齐保存后就能真聊；现在本地记/查记忆不受影响。' : '补齐主机地址后保存即可。',
          });
        } else {
          setStatus(ui.status, {
            kind: 'info',
            title: isLlm ? '还没配置模型' : '还没连主机',
            detail: isLlm
              ? '填好就能真聊真记；不填也能本地记/查记忆。'
              : 'App 独立运行不受影响，连主机只是增强。',
          });
        }
      }
      refresh();
    }
    state.fillFromStore = fillFromStore;

    // 校验当前表单; 返回 null 表示已把错误画到字段上并聚焦首个问题。
    function validate() {
      const errors = [];
      const base = validateBase(fields.base.input.value, isLlm ? 'API 地址' : '主机地址');
      fields.base.setError(base.error || '');
      if (base.error) errors.push(fields.base);
      let model = '';
      if (isLlm) {
        model = fields.model.input.value.trim();
        const modelErr = !model ? '模型名还没填'
          : /\s/.test(model) ? '模型名里有空格，检查是不是粘贴带进来的'
          : model.length > 128 ? '模型名太长了，不像模型名' : '';
        fields.model.setError(modelErr);
        if (modelErr) errors.push(fields.model);
      }
      const secret = validateSecret(fields.secret.input.value, {
        label: isLlm ? 'API Key' : '连接密码',
        hasSaved: state.snapshot.hasSecret,
        required: isLlm,
      });
      // key 绑定来源（R4 P0）：地址 origin 已换、key 框留空时，
      // 已保存的旧 key 不许透传给新地址（保存重新绑定/测试出站
      // 同病），必须填这家的 key。
      if (isLlm && !secret.error && !secret.value && state.snapshot.hasSecret
        && state.snapshot.base && base.value
        && originOf(base.value) !== originOf(state.snapshot.base)) {
        secret.error = '换了供应商/地址，要填这家的 key（已保存的旧 key 不会带过去）';
      }
      fields.secret.setError(secret.error || '');
      if (secret.error) errors.push(fields.secret);
      if (errors.length) {
        setStatus(ui.status, {
          kind: 'error', title: `还有 ${errors.length} 处要改`,
          detail: '改好标红的地方再继续，刚才填的不会丢。',
        });
        errors[0].input.focus();
        refresh();
        return null;
      }
      // 透传已保存 secret 的唯一时机: 组装保存/测试参数, 不渲染不记录。
      const savedSecret = isLlm ? state.store.cfg?.key : state.store.cfg?.token;
      return {
        base: base.value, model, warning: base.warning || '',
        secret: secret.value || savedSecret || '',
        secretTyped: !!secret.value,
        protocol: isLlm ? pendingProtocol : 'openai',
        presetId: isLlm ? pendingPresetId : '',
        providerId: isLlm ? pendingPresetId : '',
      };
    }

    function notifyConfig() {
      if (typeof p.onConfigChange === 'function') {
        p.onConfigChange({ type: kind, configured: state.configured });
      }
      renderStorageSub();
      if (typeof llmStoreRef.privateMode === 'boolean') privateMode = llmStoreRef.privateMode;
      renderPrivacy();
    }

    btns.saveBtn.addEventListener('click', () => {
      const v = validate();
      if (!v) return;
      fields.secret.remask();
      const prev = state.store.cfg || {};
      if (isLlm) {
        state.store.save({
          ...prev, base: v.base, key: v.secret, model: v.model,
          protocol: v.protocol, presetId: v.presetId, providerId: v.providerId,
        });
      }
      else state.store.save({ ...prev, base: v.base, token: v.secret });
      const testedOk = state.lastTest?.ok;
      fillFromStore({ keepStatus: true });
      if (testedOk) state.lastTest = { ...state.lastTest };
      setStatus(ui.status, {
        kind: v.warning ? 'warn' : 'ok',
        title: isLlm ? `已保存：${v.model} @ ${hostOf(v.base)}` : `已保存主机：${hostOf(v.base)}`,
        detail: [v.warning, testedOk ? '刚才测试已通过，可以直接用了。' : '点「测试连接」确认真的能通。']
          .filter(Boolean).join(' '),
      });
      refresh();
      notifyConfig();
    }, { signal });

    btns.discardBtn.addEventListener('click', () => {
      // 放弃坏改动恢复已保存（R5 P2）：在途发现一并取消，字段/key 框
      // 回填已保存快照；已保存配置本身不动，明说恢复的是哪份。
      if (isLlm) cancelDiscovery();
      fillFromStore({ keepStatus: true });
      state.lastTest = null;
      setStatus(ui.status, {
        kind: 'info', title: '已放弃未保存的修改',
        detail: state.configured
          ? (isLlm
            ? `已恢复已保存的配置：${state.snapshot.model} @ ${hostOf(state.snapshot.base)}。`
            : `已恢复已保存的主机地址：${hostOf(state.snapshot.base)}。`)
          : '已恢复到未配置状态，刚才填的已清空。',
      });
      if (isLlm) showCachedModels();
      refresh();
    }, { signal });

    btns.clearBtn.addEventListener('click', () => {
      btns.confirmTx.textContent = isLlm
        ? '清除模型配置后将回到未配置状态，本地记忆不受影响。'
        : '清除同步配置后 App 回到独立运行，本地数据不受影响。';
      btns.confirm.hidden = false;
      btns.confirmNo.focus();
    }, { signal });
    btns.confirmNo.addEventListener('click', () => {
      btns.confirm.hidden = true;
      btns.clearBtn.focus();
    }, { signal });
    btns.confirmYes.addEventListener('click', () => {
      state.store.clear();
      fillFromStore({ keepStatus: true });
      state.lastTest = null;
      setStatus(ui.status, {
        kind: 'info',
        title: isLlm ? '模型配置已清除' : '同步配置已清除',
        detail: isLlm ? '本地记忆都还在，重新填好就能继续真聊。' : 'App 独立运行不受影响。',
      });
      refresh();
      notifyConfig();
    }, { signal });

    btns.testBtn.addEventListener('click', async () => {
      const v = validate();
      if (!v) return;
      fields.secret.remask();
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        state.lastTest = { ok: false, label: '离线' };
        setStatus(ui.status, {
          kind: 'error', title: '现在离线，没法测试',
          detail: '联网后再测；本地记忆记/查不受影响。',
        });
        refresh();
        return;
      }
      const wasDirty = state.dirty;
      state.testing = true;
      refresh();
      setStatus(ui.status, {
        kind: 'busy', title: '正在测试连接…',
        detail: `向 ${hostOf(v.base)} 发一个只读请求，最多等 ${Math.round(testTimeoutMs / 1000)} 秒。`
          + (isLlm ? 'Key 只放在请求头里，不进地址。' : ''),
      });
      const ctrl = new AbortController();
      state.inflight = ctrl;
      const timeoutId = later(() => ctrl.abort(new Error('timeout')), testTimeoutMs);
      const started = performance.now();
      const finish = (result) => {
        state.testing = false;
        state.inflight = null;
        state.lastTest = result.ok
          ? { ok: true, at: new Date().toTimeString().slice(0, 5) }
          : { ok: false, label: result.label || '失败' };
        setStatus(ui.status, {
          kind: result.statusKind,
          title: result.title,
          detail: [result.detail, wasDirty && result.ok ? '测的是当前填写，记得点保存。' : '']
            .filter(Boolean).join(' '),
        });
        refresh();
      };
      try {
        // Anthropic 协议（MiniMax/DeepSeek 预设）没有 OpenAI 的 /models 口径，
        // 用一条 max_tokens=1 的最小消息真测；OpenAI 兼容走只读 /models。
        const anthropic = isLlm && v.protocol === 'anthropic';
        const url = v.base + (anthropic ? '/v1/messages' : isLlm ? '/models' : '/api/tasks');
        const headers = { Accept: 'application/json' };
        if (anthropic) {
          headers['Content-Type'] = 'application/json';
          headers['anthropic-version'] = '2023-06-01';
          if (v.secret) headers['x-api-key'] = v.secret;
        } else if (v.secret) headers.Authorization = `Bearer ${v.secret}`;
        const res = await fetchImpl(url, {
          method: anthropic ? 'POST' : 'GET', headers, signal: ctrl.signal,
          ...(anthropic ? {
            body: JSON.stringify({
              model: v.model, max_tokens: 1,
              messages: [{ role: 'user', content: 'ping' }],
            }),
          } : {}),
          redirect: 'error',
          cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
        });
        const ms = Math.max(1, Math.round(performance.now() - started));
        if (!res.ok) {
          const c = classifyHttp(res.status, kind);
          finish({ ok: false, statusKind: 'error', label: String(res.status), ...c });
          return;
        }
        let data = null;
        try { data = await res.json(); } catch { /* 下面按协议错误分类 */ }
        if (anthropic) {
          if (data?.type === 'message' || Array.isArray(data?.content)) {
            finish({ ok: true, statusKind: 'ok',
              title: `连接成功 · ${v.model} 可用`,
              detail: `耗时 ${ms} ms · 最小消息真测通过，保存后就能聊。` });
          } else {
            finish({ ok: false, statusKind: 'error', label: '协议不对',
              title: '通了，但返回的不是消息格式',
              detail: '对方返回 200 却不是 Anthropic 消息格式：检查地址是不是预设给的那个。' });
          }
          return;
        }
        if (isLlm) {
          const list = Array.isArray(data?.data) ? data.data : null;
          if (!list) {
            finish({ ok: false, statusKind: 'error', label: '协议不对',
              title: '通了，但返回的不是模型列表',
              detail: '对方返回 200 却不是 OpenAI 兼容格式：检查地址是不是填成了网页或别的服务。' });
            return;
          }
          const ids = list.map((m) => m?.id).filter((x) => typeof x === 'string');
          if (ids.length && !ids.includes(v.model)) {
            finish({ ok: false, statusKind: 'warn', label: '模型不在列表',
              title: '连接通了，但列表里没有这个模型',
              detail: `对方共 ${ids.length} 个模型，没有「${v.model}」：核对模型名拼写，或换一个列表里的。` });
            return;
          }
          finish({ ok: true, statusKind: 'ok',
            title: `连接成功 · ${v.model} 可用`,
            detail: `耗时 ${ms} ms${ids.length ? ` · 对方共 ${ids.length} 个模型` : ''}。` });
        } else {
          const tasks = Array.isArray(data) ? data : (Array.isArray(data?.tasks) ? data.tasks : null);
          if (!tasks) {
            finish({ ok: false, statusKind: 'error', label: '协议不对',
              title: '通了，但返回的不是任务列表',
              detail: '主机返回 200 却不是预期的任务格式：确认地址指向 Workbench。' });
            return;
          }
          finish({ ok: true, statusKind: 'ok',
            title: '主机连接成功',
            detail: `耗时 ${ms} ms · 主机现有 ${tasks.length} 条任务，「日程」页能看到。` });
        }
      } catch (err) {
        if (ctrl.signal.aborted && ctrl.signal.reason?.message === 'timeout') {
          finish({ ok: false, statusKind: 'error', label: '超时',
            title: `${Math.round(testTimeoutMs / 1000)} 秒没响应（超时）`,
            detail: isLlm
              ? '检查地址、网络和代理；服务商在境外时直连常会这样。'
              : '检查主机开着没、地址端口对不对、是不是在同一网络 / Tailscale 通不通。' });
        } else if (ctrl.signal.aborted) {
          state.testing = false;
          state.inflight = null;
          refresh();
        } else {
          finish({ ok: false, statusKind: 'error', label: '连不上',
            title: '连不上对方',
            detail: isLlm
              ? '可能是地址不对、服务没开，或被跨域（CORS）拦截：先在浏览器里打开这个地址确认能通。'
              : '可能是主机没开、地址不对，或不在同一网络：确认主机 Workbench 在跑且地址可达。' });
        }
      } finally {
        clearTimeout(timeoutId);
        timers.delete(timeoutId);
      }
    }, { signal });

    for (const f of Object.values(fields)) {
      f.input.addEventListener('input', () => {
        if (state.lastTest && state.dirty) state.lastTest = null;
        refresh();
      }, { signal });
    }

    fillFromStore();
    return state;
  }

  const llmState = makeConfigState('llm');
  llmStateRef = llmState;
  try { showCachedModels(); } catch { /* 私密态进屏不炸，关私密路径保持可达 */ }
  const syncState = makeConfigState('sync');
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

  return {
    update(nextProps) {
      const next = nextProps || {};
      p = { ...p, ...next };
      if (next.theme && next.theme !== theme) applyTheme(next.theme, false);
      if (typeof next.privateMode === 'boolean' && next.privateMode !== privateMode) {
        privateMode = next.privateMode;
        renderPrivacy();
      }
      // 外部换了 store 且用户没在编辑时才回填, 不冲掉正在填的内容。
      if (next.llm && next.llm !== llmState.store && !llmState.dirty) {
        llmState.store = next.llm; llmState.fillFromStore();
      }
      if (next.sync && next.sync !== syncState.store && !syncState.dirty) {
        syncState.store = next.sync; syncState.fillFromStore();
      }
      renderMenu();
    },
    destroy() {
      llmKey.remask();
      syncToken.remask();
      llmState.inflight?.abort();
      syncState.inflight?.abort();
      cancelDiscovery();
      for (const id of timers) clearTimeout(id);
      timers.clear();
      for (const f of fieldHandles) f.destroy();
      ac.abort();
      root.replaceChildren();
      root.classList.remove('settings');
    },
  };
}
