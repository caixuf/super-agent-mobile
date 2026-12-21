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
    row.append(saveBtn, testBtn, clearBtn);
    // 卡内确认条：C12 mountInlineConfirm 单份（原私造 confirm 结构已删）
    const confirm = el('div');
    const confirmHandle = mountInlineConfirm(confirm, {
      className: 'settings__confirm', okLabel: '确认清除', cancelLabel: '取消', danger: true,
    });
    return {
      row, saveBtn, testBtn, clearBtn, confirm,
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
      if (provider.base) llmBase.input.value = provider.base;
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
        detail: `${provider.note} ${keyCleared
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
  function cancelDiscovery() {
    discoverySeq += 1;
    if (discoveryTimer) { clearTimeout(discoveryTimer); discoveryTimer = null; }
    discoveryAbort?.abort();
    discoveryAbort = null;
    modelRefreshBtn.disabled = false;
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
      const cached = store.cachedModels({
        providerId: pendingPresetId,
        base: llmBase.input.value.trim(),
        protocol: pendingProtocol,
      });
      if (!cached?.models?.length) return;
    const when = fmtCacheTime(cached.fetchedAt);
      renderModelList(cached.models, cached.stale
        ? `缓存列表（${when} 拉的，已过期）：点「刷新列表」更新，或直接点选。`
        : `缓存列表（${when} 拉的，24 小时内新鲜）：点选即可，点「刷新列表」强制更新。`);
    } catch { /* 缓存读不到就不展示，不炸屏、不编列表 */ }
  }
  async function runDiscovery(force) {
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
      renderModelList(result.models, result.stale
        ? `刷新没成功，先用 ${when} 的旧列表（已过期）；也可手填模型名。`
        : `${result.fromCache ? '缓存列表' : '刚拉到的列表'}（${when}，共 ${result.models.length} 个）。${reason}。`);
      setStatus(llmCard.status, {
        kind: result.stale ? 'warn' : 'ok',
        title: `模型列表已出现 · 共 ${result.models.length} 个`,
        detail: `当前选：${llmModel.input.value.trim() || '未选'}。点选可换，点「保存模型配置」生效。`,
      });
    } catch (e) {
      if (seq !== discoverySeq || e?.kind === 'aborted') return;
      modelMeta.textContent = '列表没拉到：可以手填模型名保存，不影响使用。';
      const rawDetail = `${e?.message || e}${e?.hint ? ` ${e.hint}` : ''}`;
      // 剥掉括号里的英文原文（Failed to fetch / 上游 error 原文），
      // 屏面只留人话，原文收进技术详情折叠（R4 体验 P1）。
      const humanDetail = rawDetail
        .replace(/（[^）]*[A-Za-z]{3,}[^）]*）/g, '')
        .replace(/\s+/g, ' ').trim()
        || '连不上对方拉模型列表：可能是地址不对、服务没开，或被跨域拦截。';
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
  // 填 key 后自动发现（防抖 900ms，hint/presetHint 已明说会出站）：
  // 选了供应商才自动拉；记录这把 key 是为哪家填的，切家作废。
  llmKey.input.addEventListener('input', () => {
    if (pendingPresetId) keyTypedForProvider = pendingPresetId;
    if (!pendingPresetId) return;
    if (discoveryTimer) clearTimeout(discoveryTimer);
    discoveryTimer = later(() => {
      discoveryTimer = null;
      if (llmKey.input.value.trim().length >= 8) void runDiscovery(false);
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

  const tracesBtns = makeButtons({ saveLabel: '清除对话痕迹', testLabel: 'x', clearLabel: 'x' });
  tracesBtns.testBtn.remove();
  tracesBtns.clearBtn.remove();
  tracesBtns.saveBtn.className = 'settings__btn settings__btn--ghost settings__btn--traces';
  tracesBtns.saveBtn.replaceChildren(iconEl('trash', { className: 'settings__icon' }), document.createTextNode('清除对话痕迹'));
  const tracesAllBtn = el('button', 'settings__btn settings__btn--danger-ghost settings__btn--traces');
  tracesAllBtn.type = 'button';
  tracesAllBtn.replaceChildren(iconEl('trash', { className: 'settings__icon' }), document.createTextNode('清除全部本机数据'));
  tracesBtns.row.append(tracesAllBtn);
  privacyCard.card.append(flowList, privateRow, tracesBtns.row, tracesBtns.confirm, privacyCard.status);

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
