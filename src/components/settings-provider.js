// C11 设置·供应商区 + 配置卡状态机（R6 自 settings.js 真拆分）。
// 供应商目录/模型发现/key 绑定 UI 接线与 llm/sync 配置卡状态机
// 同属 BYOK 配置域，收在本模块；settings.js 只做装配与主题/私密/
// 菜单。安全口径同 settings.js 头注：已存 key/token 只发已存
// origin、不回填 DOM、不进文案；私密态本层明说不发起发现与
// 测试连接（见 runDiscovery / test handler，llm/sync 同口径）。
//
// mountProviderSection(deps) -> handle
//   deps: { signal, later, setStatus, fmtCacheTime, fetchImpl,
//           fields: {base,key,model}, statusBox,
//           getStore(), isPrivateMode(), onStateChange() }
//   handle: { presetRow, presetHint, modelPanel, protocol, presetId,
//             setFromSnapshot({protocol,presetId}),
//             refreshPresetButtons(baseValue), showCachedModels(),
//             cancelDiscovery() }
// createConfigState(kind, deps) -> state（llm/sync 共用，见下）

import { PROVIDERS } from '../llm.js';
// 注入的 fake store 无 discoverModels 时的纯发现兜底（真 store 走
// llm.discoverModels 同闸+缓存）；目录/发现逻辑单一真相源在 providers.js。
import { discoverModels as discoverModelsPure, providerById, authHeaders } from '../modules/providers.js';
import { el, iconEl } from './primitives.js';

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

export function originOf(url) {
  try { return new URL(String(url || '').trim()).origin; } catch { return ''; }
}

export function mountProviderSection(deps) {
  const {
    signal, later, setStatus, fmtCacheTime, fetchImpl, statusBox,
    getStore, isPrivateMode, onStateChange,
  } = deps;
  const { base: llmBase, key: llmKey, model: llmModel } = deps.fields;
  // 供应商区（R6 真拆分自 settings.js，行为不变）：presetRow→
  // runDiscovery→key 防抖。状态机 pendingProtocol/pendingPresetId/
  // discoverySeq/discoveryTimer 全在本模块；入参字段句柄 + setStatus
  // + getStore/isPrivateMode/onStateChange 回调，出参 handle。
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
  // 地址 hint 按协议对口（CORS 修复轮小问题）：Anthropic 预设下
  // 不写 OpenAI 兼容口径，反之亦然。
  const updateBaseHint = () => {
    if (!llmBase.hintEl) return;
    llmBase.hintEl.textContent = pendingProtocol === 'anthropic'
      ? '选供应商会自动填好（Anthropic 协议地址）；自定义时填服务商给的 Anthropic 兼容地址。'
      : '选供应商会自动填好（OpenAI 兼容地址，通常以 /v1 结尾）；自定义时填服务商给的地址。';
  };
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
      updateBaseHint();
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
        const cfg = getStore().cfg || {};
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
      setStatus(statusBox, {
        kind: 'info', title: `已选供应商：${provider.label}`,
        detail: `${provider.note} ${baseCleared
          ? '上一家的地址已清空，填你自己的 API 地址；粘上 key 后模型列表会自动出现。'
          : keyCleared
            ? '刚才为上一家填的 key 已清空，不会发给这家；粘上这家的 key 后模型列表会自动出现。'
            : switched && !llmKey.input.value.trim()
              ? '已保存的旧 key 不会发给这家；粘上这家的 key 后模型列表会自动出现，点选再保存。'
              : '粘上 key 后模型列表会自动出现，点选再保存。'}`,
      });
      onStateChange?.();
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
      const store = getStore();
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
    const store = getStore();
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
  function renderModelList(models, metaText, { stale = false } = {}) {
    modelPanel.hidden = false;
    // 旧列表视觉标注（R6 体验 P2）：失败/stale 时列表降饱和，
    // 与 meta「旧列表」文案同口径，不冒充刚拉到的。
    modelListEl.classList.toggle('settings__model-list--stale', stale);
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
        setStatus(statusBox, {
          kind: 'info', title: `已选模型：${name}`,
          detail: '点「保存模型配置」生效；切换模型不丢 key，也不动已有对话。',
        });
        onStateChange?.();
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
      const store = getStore();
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
        modelListEl.classList.remove('settings__model-list--stale');
        modelMeta.textContent = '';
        return;
      }
    const when = fmtCacheTime(cached.fetchedAt);
      renderModelList(cached.models, cached.stale
        ? `缓存列表（${when} 拉的，已过期）：点「刷新列表」更新，或直接点选。`
        : `缓存列表（${when} 拉的，24 小时内新鲜）：点选即可，点「刷新列表」强制更新。`,
        { stale: !!cached.stale });
    } catch { /* 缓存读不到就不展示，不炸屏、不编列表 */ }
  }
  // boundOrigin 仅防抖自动发现传（typed key 填写时的地址 origin，
  // R5 S 接线）：防抖窗口内改 base 到新 origin，llm/纯发现层零
  // 出站拒绝并明说。手动刷新/点供应商是当场意志，不传。
  async function runDiscovery(force, boundOrigin = '') {
    // 私密态本层拦截明说（R6 P2）：同家点击/手动刷新/key 防抖一律
    // 不发起发现、不靠 llm 层拒绝兜底；明说暂停原因+恢复路径。
    if (isPrivateMode()) {
      if (modelListEl.children.length) {
        modelPanel.hidden = false;
        modelMeta.textContent = '私密模式开着，模型列表拉取已暂停（没有发出请求）；关掉私密模式后恢复，也可以手填模型名保存。';
      }
      setStatus(statusBox, {
        kind: 'warn', title: '私密模式暂停拉取模型列表',
        detail: '私密模式开着，没有向供应商发出请求。关掉私密模式（数据与私密）后恢复自动发现；现在也可以手填模型名保存。',
      });
      return;
    }
    const base = llmBase.input.value.trim().replace(/\/+$/, '');
    const key = currentKeyForDiscovery();
    if (!base || !key) {
      // 手动刷新没 key/没地址明说，不做静默死按钮；自动触发不打扰
      if (force) {
        setStatus(statusBox, {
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
    const store = getStore();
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
        // 手填提示只说一遍（R7 体验 P2-3）：真因里已带手填句就不复读。
        const handFillTx = /手填|手动填/.test(cause) ? '' : '；也可手填模型名';
        renderModelList(result.models,
          `刷新没成功：${cause}。${ageTx}${handFillTx}。`, { stale: true });
        setStatus(statusBox, {
          kind: 'warn', title: '刷新没成功，列表还是旧的',
          detail: `${cause}。${ageTx}；当前选：${llmModel.input.value.trim() || '未选'}，也可手填模型名保存。`,
        });
      } else {
        renderModelList(result.models,
          `${result.fromCache ? '缓存列表' : '刚拉到的列表'}（${when}，共 ${result.models.length} 个）。${reason}。`);
        setStatus(statusBox, {
          kind: 'ok',
          title: `模型列表已出现 · 共 ${result.models.length} 个`,
          detail: `当前选：${llmModel.input.value.trim() || '未选'}。点选可换，点「保存模型配置」生效。`,
        });
      }
    } catch (e) {
      if (seq !== discoverySeq || e?.kind === 'aborted') return;
      // 真因就近面板（R5 体验 P2）：401/连不上原因直接写在模型列表
      // 面板里，不用下滑到表单底部状态卡才看得到（下方人话同源）。
      const rawDetail = `${e?.message || e}${e?.hint ? ` ${e.hint}` : ''}`;
      // 剥掉括号里的英文原文（Failed to fetch / 上游 error 原文），
      // 屏面只留人话，原文收进技术详情折叠（R4 体验 P1）。
      const humanDetail = rawDetail
        .replace(/（[^）]*[A-Za-z]{3,}[^）]*）/g, '')
        .replace(/\s+/g, ' ').trim()
        || '连不上对方拉模型列表：可能是地址不对、服务没开，或被跨域拦截。';
      // 旧列表残留必须标注（R6 体验 P2）：面板里还有上一轮按钮时
      // 明说这是旧列表，不让用户以为是这次拉到的。
      const hasOldList = modelListEl.children.length > 0;
      if (hasOldList) modelListEl.classList.add('settings__model-list--stale');
      // 手填提示只说一遍（R7 体验 P2-3）：引擎真因已带「也可以手动
      // 填模型名…」时不再追加同义句，meta 不复读。
      const handFillTx = /手填模型名|手动填模型名/.test(humanDetail)
        ? '' : ' 可以手填模型名保存，不影响使用。';
      modelMeta.textContent = hasOldList
        ? `旧列表（这次没拉到新列表）：${humanDetail}${handFillTx}`
        : `列表没拉到：${humanDetail}${handFillTx}`;
      setStatus(statusBox, {
        kind: 'error', title: '模型列表没拉到',
        detail: (/手动填模型名|手填模型名/.test(humanDetail)
          ? humanDetail : `${humanDetail} 也可以在下面手动填模型名，不影响保存。`)
          + (hasOldList ? ' 面板里现在显示的是旧列表。' : ''),
        techDetail: rawDetail !== humanDetail ? rawDetail : '',
      });
    } finally {
      if (seq === discoverySeq) modelRefreshBtn.disabled = false;
      onStateChange?.();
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
  return {
    presetRow, presetHint, modelPanel,
    get protocol() { return pendingProtocol; },
    get presetId() { return pendingPresetId; },
    setFromSnapshot({ protocol, presetId }) {
      pendingProtocol = protocol;
      pendingPresetId = presetId;
      keyTypedForProvider = '';
      updateBaseHint();
    },
    refreshPresetButtons(baseValue) {
      for (const provider of PROVIDERS) {
        const canonical = providerById(pendingPresetId)?.id || pendingPresetId;
        const on = canonical === provider.id
          || (!pendingPresetId && provider.base
            && String(baseValue || '').trim().replace(/\/+$/, '') === provider.base
            && pendingProtocol === provider.protocol);
        presetBtns[provider.id].dataset.on = String(!!on);
        presetBtns[provider.id].setAttribute('aria-pressed', String(!!on));
      }
    },
    showCachedModels,
    cancelDiscovery,
  };
}

// ---------- 配置卡状态机（llm / sync 共用，R6 随供应商区迁入） ----------
// badge 优先级: 测试中 > 有未保存修改 > 上次测试结果 > 已配置未测试 > 未配置。
export function createConfigState(kind, deps) {
  const {
    signal, later, clearLater, testTimeoutMs, fetchImpl, setStatus,
    setBadge, setPill, pillLlm, pillSync, syncSummary,
    providerSection, getProps, defaultLlm, defaultSync,
    isPrivateMode, onNotifyConfig,
  } = deps;
  const isLlm = kind === 'llm';
  const ui = isLlm ? deps.llmCard : deps.syncCard;
  const btns = isLlm ? deps.llmBtns : deps.syncBtns;
  const fields = isLlm ? deps.llmFields : deps.syncFields;
  const state = {
    kind, isLlm, ui, btns, fields,
    store: (isLlm ? getProps().llm : getProps().sync) || (isLlm ? defaultLlm : defaultSync),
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
      if (isLlm && providerSection.protocol !== this.snapshot.protocol) return true;
      return fields.secret.input.value.trim().length > 0;
    },
  };

  let saving = false; // 保存进行中（refresh 禁用按钮、保存期编辑保留）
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

    btns.saveBtn.disabled = saving || state.testing || (!state.dirty && state.configured);
    btns.saveBtn.textContent = saving
      ? '保存中…'
      : !state.dirty && state.configured
        ? '已保存'
        : (isLlm ? '保存模型配置' : '保存同步配置');
    btns.testBtn.disabled = saving || state.testing;
    btns.testBtn.lastChild.textContent = state.testing ? '测试中…' : '测试连接';
    btns.clearBtn.hidden = !(state.snapshot.base || state.snapshot.hasSecret);
    btns.clearBtn.disabled = saving || state.testing;
    btns.discardBtn.hidden = !state.dirty || state.testing || saving;

    if (isLlm) {
      providerSection.refreshPresetButtons(fields.base.input.value);
      if (state.testing) setPill(pillLlm, 'busy', '模型测试中…');
      else if (state.lastTest?.ok && !state.dirty) setPill(pillLlm, 'ok', `模型已连接 · ${state.snapshot.model}`);
      else if (state.lastTest && !state.dirty) setPill(pillLlm, 'error', '模型连接失败');
      else if (state.configured) setPill(pillLlm, 'info', isPrivateMode()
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
      providerSection.setFromSnapshot({
        protocol: state.snapshot.protocol, presetId: state.snapshot.presetId,
      });
    }
    fields.base.input.value = state.snapshot.base;
    if (isLlm) fields.model.input.value = state.snapshot.model;
    fields.secret.input.value = '';
    fields.secret.remask();
    fields.secret.syncSecretBtns();
    // 孤儿 secret（有 key/token 无 base，R6 P1 + R7 sync 同构）：
    // 「留空不改」在此是误导——留空保存/测试都会被拦，占位与
    // hint 直接明说要重填，llm/sync 同口径。
    const orphanSecret = state.snapshot.hasSecret && !state.snapshot.base;
    fields.secret.input.placeholder = orphanSecret
      ? (isLlm ? '重新填这家的 key' : '重新填连接密码')
      : state.snapshot.hasSecret
        ? '已保存，留空不改'
        : (isLlm ? '粘贴你的 API Key' : '留空则不带鉴权');
    fields.secret.hintEl.textContent = orphanSecret
      ? (isLlm
        ? '已保存的 key 没有绑定地址（旧配置不完整）：留空不能保存也不能测试，重新填这家的 key；若就是同一把，先点「清除」清掉旧配置再填。'
        : '已保存的连接密码没有绑定主机地址（旧配置不完整）：留空不能保存也不能测试，重新填连接密码；若就是同一个，先点「清除」清掉旧配置再填。')
      : state.snapshot.hasSecret
        ? (isLlm
          ? '已保存的不会回显；留空保存保持不变，填新值则替换。换供应商要填新家的 key，旧 key 不会带过去。'
          : '已保存的不会回显；留空保存保持不变，填新值则替换。换主机要填新主机的连接密码，旧连接密码不会带过去。')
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
          detail: isLlm && isPrivateMode()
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
          detail: orphanSecret
            ? (isLlm
              ? '已保存的 key 没有绑定地址：填地址时要重新填这家的 key，留空保存/测试会被拒绝。'
              : '已保存的连接密码没有绑定主机地址：填主机地址时要重新填连接密码，留空保存/测试会被拒绝。')
            : isLlm ? '补齐保存后就能真聊；现在本地记/查记忆不受影响。' : '补齐主机地址后保存即可。',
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
    // secret 绑定来源（R4 P0 + R6 P1 孤儿态 + R7 sync 同构）：
    // secret 框留空时已保存的旧 key/token 只许用在已保存的
    // origin——换了 origin、或孤儿态（有 secret 无 base、从未绑
    // 过 origin）都前置拦截要求重填，保存与测试连接同拦，
    // 绝不透传已存 secret 出站/换绑。llm/sync 同口径。
    if (!secret.error && !secret.value && state.snapshot.hasSecret
      && base.value
      && (!state.snapshot.base
        || originOf(base.value) !== originOf(state.snapshot.base))) {
      secret.error = !state.snapshot.base
        ? (isLlm
          ? '已保存的 key 没有绑定地址，不能直接用到这个地址：重新填这家的 key（若就是同一把，先清除旧配置再填）'
          : '已保存的连接密码没有绑定主机地址，不能直接用到这个主机：重新填连接密码（若就是同一个，先清除旧配置再填）')
        : (isLlm
          ? '换了供应商/地址，要填这家的 key（已保存的旧 key 不会带过去）'
          : '换了主机，要填这台主机的连接密码（已保存的旧连接密码不会带过去）');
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
      protocol: isLlm ? providerSection.protocol : 'openai',
      presetId: isLlm ? providerSection.presetId : '',
      providerId: isLlm ? providerSection.presetId : '',
    };
  }

  function notifyConfig() {
    onNotifyConfig(kind, state.configured);
  }

  // 保存零假绿（R6 P1）：store.save 是 async 且会拒绝（孤儿换绑/
  // 落盘失败等），必须 await 成功才报「已保存」；失败人话报错、
  // 保留表单填写、不回填不通知，绝不假报落盘。
  btns.saveBtn.addEventListener('click', async () => {
    if (saving) return;
    const v = validate();
    if (!v) return;
    fields.secret.remask();
    const prev = state.store.cfg || {};
    // 保存期编辑不被回填冲掉（R7 P3）：记下提交当刻草稿，save
    // 在途时字段被改动，成功回填后把改动恢复成未保存草稿明说，
    // 不静默丢失、也不假报改动已保存。
    const draftAtSave = {
      base: fields.base.input.value,
      model: isLlm ? fields.model.input.value : '',
      secret: fields.secret.input.value,
      protocol: isLlm ? providerSection.protocol : '',
      presetId: isLlm ? providerSection.presetId : '',
    };
    saving = true;
    refresh();
    try {
      if (isLlm) {
        await state.store.save({
          ...prev, base: v.base, key: v.secret, model: v.model,
          protocol: v.protocol, presetId: v.presetId, providerId: v.providerId,
        });
      } else {
        await state.store.save({ ...prev, base: v.base, token: v.secret });
      }
    } catch (e) {
      const raw = String(e?.message || e || '');
      const detail = /绑定|换绑|只绑定原来的地址/.test(raw)
        ? (isLlm
          ? '已保存的 key 只绑定原来的地址，不能换绑到这个地址：重新填这家的 key 再保存（若就是同一把，先清除旧配置再填）。刚才填的还在，没有保存。'
          : '已保存的连接密码只绑定原来的主机地址，不能换绑到这个主机：重新填连接密码再保存（若就是同一个，先清除旧配置再填）。刚才填的还在，没有保存。')
        : /落盘|存储|storage/i.test(raw)
          ? '配置没能存到本机（存储暂时不可用），没有保存成功：刚才填的还在，稍后重试；重启前别指望它还在。'
          : `保存被拒绝了，没有保存成功：刚才填的还在，检查地址和${isLlm ? ' key' : '连接密码'}后重试。`;
      setStatus(ui.status, {
        kind: 'error', title: '保存没成功', detail,
        techDetail: raw && !(v.secret && raw.includes(v.secret)) ? raw : '',
      });
      saving = false;
      refresh();
      return;
    }
    saving = false;
    const testedOk = state.lastTest?.ok;
    // 保存期间的编辑（与提交草稿比对）：回填前先收走，填完恢复。
    const editedDuringSave = {
      base: fields.base.input.value !== draftAtSave.base
        ? fields.base.input.value : null,
      model: isLlm && fields.model.input.value !== draftAtSave.model
        ? fields.model.input.value : null,
      secret: fields.secret.input.value !== draftAtSave.secret
        ? fields.secret.input.value : null,
      protocol: isLlm && providerSection.protocol !== draftAtSave.protocol
        ? providerSection.protocol : null,
      presetId: isLlm && providerSection.presetId !== draftAtSave.presetId
        ? providerSection.presetId : null,
    };
    const hasSavePeriodEdit = Object.values(editedDuringSave).some((x) => x !== null);
    fillFromStore({ keepStatus: true });
    if (hasSavePeriodEdit) {
      if (editedDuringSave.base !== null) fields.base.input.value = editedDuringSave.base;
      if (editedDuringSave.model !== null) fields.model.input.value = editedDuringSave.model;
      if (editedDuringSave.secret !== null) {
        fields.secret.input.value = editedDuringSave.secret;
        fields.secret.syncSecretBtns();
      }
      if (isLlm && (editedDuringSave.protocol !== null || editedDuringSave.presetId !== null)) {
        providerSection.setFromSnapshot({
          protocol: editedDuringSave.protocol ?? draftAtSave.protocol,
          presetId: editedDuringSave.presetId ?? draftAtSave.presetId,
        });
      }
    }
    if (testedOk) state.lastTest = { ...state.lastTest };
    setStatus(ui.status, {
      kind: v.warning || hasSavePeriodEdit ? 'warn' : 'ok',
      title: isLlm ? `已保存：${v.model} @ ${hostOf(v.base)}` : `已保存主机：${hostOf(v.base)}`,
      detail: [v.warning,
        hasSavePeriodEdit
          ? '保存期间你改的内容还没保存，已保留在表单里，检查后点保存。'
          : testedOk ? '刚才测试已通过，可以直接用了。' : '点「测试连接」确认真的能通。']
        .filter(Boolean).join(' '),
    });
    refresh();
    notifyConfig();
  }, { signal });

  btns.discardBtn.addEventListener('click', () => {
    // 放弃坏改动恢复已保存（R5 P2）：在途发现一并取消，字段/key 框
    // 回填已保存快照；已保存配置本身不动，明说恢复的是哪份。
    if (isLlm) providerSection.cancelDiscovery();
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
    if (isLlm) providerSection.showCachedModels();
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
  btns.confirmYes.addEventListener('click', async () => {
    try {
      await state.store.clear();
    } catch (e) {
      const raw = String(e?.message || e || '');
      setStatus(ui.status, {
        kind: 'error', title: '清除没成功',
        detail: '本机存储暂时不可用，配置还在，没有清掉；稍后再试。',
        techDetail: raw,
      });
      refresh();
      return;
    }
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
    // 私密态测试连接本层拦截明说（R7 P2，与发现同口径）：不发起
    // 请求、已存 key/token 零外发；明说暂停原因+恢复路径。
    // 保存配置是本地操作不受影响。
    if (isPrivateMode()) {
      fields.secret.remask();
      setStatus(ui.status, {
        kind: 'warn', title: '私密模式暂停测试连接',
        detail: isLlm
          ? '私密模式开着，没有向供应商发出请求（已保存的 key 没有发出去）。关掉私密模式（数据与私密）后恢复测试；现在也可以保存配置，保存只存本机。'
          : '私密模式开着，没有向主机发出请求（已保存的连接密码没有发出去）。关掉私密模式（数据与私密）后恢复测试；现在也可以保存配置，保存只存本机。',
      });
      refresh();
      return;
    }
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
      // 鉴权头走 authHeaders 单一真相源（CORS 口径见 providers.js）；
      // sync 主机测试保持 Bearer token 口径不变。
      const headers = {
        Accept: 'application/json',
        ...(anthropic ? { 'Content-Type': 'application/json' } : {}),
        ...(isLlm
          ? authHeaders({
            protocol: v.protocol, providerId: v.providerId || v.presetId,
            base: v.base, key: v.secret,
          })
          : (v.secret ? { Authorization: `Bearer ${v.secret}` } : {})),
      };
      // body 读取与 fetch 同罩 timeout/abort（R6 P2，与 providers
      // 同口径）：fake/异常响应 res.json() 永挂时靠 race settle，
      // 不裸 await 恒 busy。
      const raceAbort = (promise) => Promise.race([promise, new Promise((_, reject) => {
        if (ctrl.signal.aborted) {
          reject(ctrl.signal.reason ?? new Error('aborted'));
          return;
        }
        ctrl.signal.addEventListener('abort', () => {
          reject(ctrl.signal.reason ?? new Error('aborted'));
        }, { once: true });
      })]);
      const res = await raceAbort(fetchImpl(url, {
        method: anthropic ? 'POST' : 'GET', headers, signal: ctrl.signal,
        ...(anthropic ? {
          body: JSON.stringify({
            model: v.model, max_tokens: 1,
            messages: [{ role: 'user', content: 'ping' }],
          }),
        } : {}),
        redirect: 'error',
        cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
      }));
      const ms = Math.max(1, Math.round(performance.now() - started));
      if (!res.ok) {
        const c = classifyHttp(res.status, kind);
        finish({ ok: false, statusKind: 'error', label: String(res.status), ...c });
        return;
      }
      let data = null;
      try { data = await raceAbort(res.json()); } catch (e) {
        if (ctrl.signal.aborted) throw e; // 超时/取消明说，不吞成协议错误
        /* 下面按协议错误分类 */
      }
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
      clearLater(timeoutId);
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
