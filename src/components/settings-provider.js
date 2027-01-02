// C11 设置·供应商区（R8 自配置卡状态机剥离：createConfigState
// 迁 settings-config.js，本件只管供应商目录/模型发现/key 绑定 UI）。
// 安全口径同 settings.js 头注：已存 key 只发已存 origin、不回填
// DOM、不进文案；私密态本层明说不发起发现（llm/sync 同口径在
// settings-config.js 测试连接处）。
//
// mountProviderSection(deps) -> handle
//   deps: { signal, later, setStatus, fmtCacheTime, fetchImpl,
//           fields: {base,key,model}, statusBox,
//           getStore(), isPrivateMode(), onStateChange(),
//           onOpenProvider(provider) }
//   handle: { savedSection, providerList, presetHint, detailHead,
//             detailSaved, modelPanel, protocol, presetId,
//             setFromSnapshot({protocol,presetId}),
//             refreshPresetButtons(baseValue), refreshProfiles(),
//             showCachedModels(), cancelDiscovery() }
// 呈现（2027-01-02 模型界面重做）：列表页=常用（已保存置顶）+
// 国内/国际/自定义分组列表行（首字母牌+名称+右值+chevron，
// 不挂「未实测」黄牌）；点行进供应商详情子页（detailHead 说清
// 这家 key 怎么填+实测状态人话一句，表单/模型列表/保存测试
// 在详情页）。数据层/发现/key 绑定口径不变。

import { PROVIDERS } from '../llm.js';
// 注入的 fake store 无 discoverModels 时的纯发现兜底（真 store 走
// llm.discoverModels 同闸+缓存）；目录/发现逻辑单一真相源在 providers.js。
import { discoverModels as discoverModelsPure, providerById, providerTileText, isPrivateBase } from '../modules/providers.js';
import { el, iconEl, bindScrollFade, refreshScrollFade } from './primitives.js';

const originOf = (url) => { try { return new URL(String(url || '').trim()).origin; } catch { return ''; } };
// 剥括号里英文原文（Failed to fetch/上游 error），屏面只留人话（R4 体验 P1）。
const stripTech = (t) => String(t || '').replace(/（[^）]*[A-Za-z]{3,}[^）]*）/g, '').replace(/\s+/g, ' ').trim();
// 标点收口（R9 体验 P3，R8 遗留）：上游真因多无句号（「…是否已过期」）
// 与手填 hint（「也可以手动填模型名…」）空格直拼，屏面成「是否已过期
// 也可以…」缺句号。sentence 补齐句末标点，punctuate 补已预拼串的
// 句间标点；真因只进面板 meta 一处，状态卡不再同句复读（见下两路）。
const sentence = (t) => {
  const s = String(t || '').trim();
  return s && !/[。！？…]$/.test(s) ? `${s}。` : s;
};
const punctuate = (t) => String(t || '')
  .replace(/([^\s。！？；：])\s+(也可以|可以手填)/g, '$1。$2');

export function mountProviderSection(deps) {
  const {
    signal, later, setStatus, fmtCacheTime, fetchImpl, transport, statusBox,
    getStore, isPrivateMode, isPrivateModeUnknown, onStateChange,
  } = deps;
  // 私密 unknown 态 fail-closed（R10-3，与 settings-config 同闸）
  const privateGate = () => isPrivateMode()
    || (typeof isPrivateModeUnknown === 'function' && isPrivateModeUnknown());
  const { base: llmBase, key: llmKey, model: llmModel } = deps.fields;
  // 已保存模型一键切换（2026-12-22 用户反馈：保存后切换太麻烦）：
  // 保存过的自动进列表页「常用」组置顶，点行整套换（地址/key/
  // 协议），不用每次改地址填 key。删除要确认（删的是这条已保存
  // 配置连同它的 key，当前在用的不给删，先切走）。
  // 字母牌（R5 UI）：首字+区分字，同 vendor 不撞牌
  // （providerTileText 单源：阿·百/阿·云、M·国/M·际…）。
  const letterTile = (text, cls = 'settings__provider-tile') => {
    const t = String(text || '?');
    const tile = el('span', cls, t);
    if (t.length > 1) tile.classList.add('settings__provider-tile--duo');
    tile.setAttribute('aria-hidden', 'true');
    return tile;
  };
  const savedSection = el('section', 'settings__provider-group settings__saved-models');
  savedSection.hidden = true;
  const savedTitle = el('h4', 'settings__group-title', '常用');
  const savedRows = el('div', 'settings__provider-rows');
  savedRows.setAttribute('role', 'group');
  savedRows.setAttribute('aria-label', '已保存的模型，点选切换');
  savedSection.append(savedTitle, savedRows,
    el('p', 'settings__saved-note', '点行切换，垃圾桶删除（key 一起删）。'));
  // 详情页里这家的已保存条目（切换/删 key 与常用组同账）
  const detailSaved = el('div', 'settings__detail-saved');
  detailSaved.hidden = true;
  let confirmDeleteId = ''; // 正在确认删除的 profile id（两处共用一份状态）
  function profileRow(p, { inDetail = false } = {}) {
    // 反馈写在用户正在看的页：列表行→列表页状态行，详情行→详情状态。
    const feedbackBox = inDetail ? statusBox : (deps.listStatusBox || statusBox);
    const wrap = el('div', 'settings__saved-row-wrap');
    const row = el('div', 'settings__saved-row');
    const main = el('button', 'settings__saved-main m-press-soft');
    main.type = 'button';
    main.dataset.profileId = p.id;
    main.dataset.on = String(!!p.current);
    main.setAttribute('aria-pressed', String(!!p.current));
    main.setAttribute('aria-label', p.current
      ? `当前使用的模型 ${p.model}` : `切换到已保存的 ${p.model}`);
    const tx = el('span', 'settings__provider-tx');
    tx.append(el('b', 'settings__provider-name', p.label || p.model));
    if (p.sub) tx.append(el('small', 'settings__provider-sub', p.sub));
    const value = el('span', 'settings__provider-value');
    if (p.current) value.append(iconEl('check', { className: 'settings__icon settings__provider-mark' }));
    value.append(document.createTextNode(p.current ? '当前使用' : '点选切换'));
    const vendor = providerById(p.providerId);
    main.append(letterTile(
      vendor && !vendor.label.startsWith('自定义')
        ? providerTileText(vendor)
        : String(p.model || '?').trim().charAt(0).toUpperCase()), tx, value);
    main.addEventListener('click', async () => {
      if (p.current) return;
      try {
        cancelDiscovery();
        await getStore().switchProfile(p.id);
        deps.onProfileSwitched?.();
        refreshProfiles();
        showCachedModels();
        setStatus(feedbackBox, {
          kind: 'ok', title: `已切换到 ${p.model}`,
          detail: '地址和 key 已整套换好，直接聊就行。',
        });
        onStateChange?.();
      } catch (e) {
        setStatus(feedbackBox, {
          kind: 'error', title: '切换没成功',
          detail: String(e?.message || '稍后再试，或在下面手动改。'),
        });
      }
    }, { signal });
    row.append(main);
    if (!p.current) {
      const del = el('button', 'settings__saved-del m-press-soft');
      del.type = 'button';
      del.setAttribute('aria-label', `删除已保存的 ${p.model}`);
      del.append(iconEl('trash', { className: 'settings__icon' }));
      del.addEventListener('click', () => {
        confirmDeleteId = confirmDeleteId === p.id ? '' : p.id;
        refreshProfiles();
      }, { signal });
      row.append(del);
    }
    wrap.append(row);
    if (confirmDeleteId === p.id && !p.current) {
      const confirm = el('div', 'settings__saved-confirm');
      confirm.append(el('span', 'settings__saved-confirm-tx',
        `删掉已保存的 ${p.model}？它的 key 会一起删，当前用的模型不动。`));
      const yes = el('button', 'settings__saved-confirm-yes', '确认删除');
      yes.type = 'button';
      yes.addEventListener('click', async () => {
        try {
          await getStore().removeProfile(p.id);
          confirmDeleteId = '';
          refreshProfiles();
          setStatus(feedbackBox, {
            kind: 'info', title: `已删掉 ${p.model}`,
            detail: '只是从已保存列表移除，当前用的模型没动。',
          });
          onStateChange?.();
        } catch (e) {
          setStatus(feedbackBox, {
            kind: 'error', title: '删除没成功',
            detail: String(e?.message || '稍后再试。'),
          });
        }
      }, { signal });
      const no = el('button', 'settings__saved-confirm-no', '取消');
      no.type = 'button';
      no.addEventListener('click', () => {
        confirmDeleteId = '';
        refreshProfiles();
      }, { signal });
      confirm.append(yes, no);
      wrap.append(confirm);
    }
    if (inDetail) wrap.classList.add('settings__saved-row-wrap--detail');
    return wrap;
  }
  function refreshProfiles() {
    let list = [];
    try { list = getStore().profiles || []; } catch { list = []; }
    // 三重复去重（R2 UI）：当前在用的已在顶部状态卡完整报过，
    // 常用组只列可切换的已保存，不再复读一遍「当前使用」。
    const switchable = list.filter((p) => !p.current);
    savedSection.hidden = !switchable.length;
    savedRows.replaceChildren(...switchable.map((p) => profileRow(p)));
    // 详情页只列当前这家的已保存条目
    const mine = list.filter((p) => providerById(p.providerId)?.id === pendingPresetId);
    detailSaved.hidden = !mine.length;
    const detailRows = el('div', 'settings__provider-rows');
    detailRows.append(...mine.map((p) => profileRow(p, { inDetail: true })));
    detailSaved.replaceChildren(
      el('h4', 'settings__group-title', '这家已保存的'), detailRows);
    refreshProviderRows(llmBase.input.value);
  }
  // 供应商目录：列表页分组行（国内/国际/自定义，按预设 region
  // 归类；常用=已保存置顶在 savedSection）。点行进详情子页填
  // key，模型列表自动出现点选。状态机 pendingProtocol/
  // pendingPresetId/discoverySeq/discoveryTimer 全在本模块。
  // R4 P0 key 绑定：已存 key 只发已存地址——换家未填新 key 不自动
  // 发现、不复用旧 key，为上一家填的 key 切家即作废。
  const providerList = el('div', 'settings__provider-list');
  const providerRows = {}; // id -> { btn, value }
  const REGION_GROUPS = [
    ['cn', '国内'], ['intl', '国际'], ['custom', '自定义'],
  ];
  const groupRows = {};
  for (const [region, title] of REGION_GROUPS) {
    const group = el('section', 'settings__provider-group');
    const rows = el('div', 'settings__provider-rows');
    rows.setAttribute('role', 'group');
    rows.setAttribute('aria-label', `${title}供应商`);
    group.append(el('h4', 'settings__group-title', title), rows);
    providerList.append(group);
    groupRows[region] = rows;
  }
  let pendingProtocol = 'openai';
  let pendingPresetId = ''; // 语义=providerId（与 cfg.presetId 镜像兼容）
  // 详情头：首字母牌+名称+这家 key 怎么填（note）+实测状态人话
  // 一句（列表不挂黄牌，实测与否只在这里说，2027-01-02 重做）。
  const detailHead = el('div', 'settings__provider-head');
  const detailTop = el('div', 'settings__provider-head-top');
  const detailTile = letterTile('?', 'settings__provider-tile settings__provider-tile--big');
  // 页头中段不空着（R5 UI）：地区·协议小字，名字仍只在导航标题
  const detailSub = el('span', 'settings__provider-head-sub');
  const detailNote = el('p', 'settings__provider-head-note');
  const detailVerified = el('p', 'settings__provider-head-verified');
  // 名字只在导航标题出现一遍（R4 UI 三重复）：页头只留字母牌+
  // 状态徽章，说明在下方 note。
  detailTop.append(detailTile, detailSub);
  detailHead.append(detailTop, detailNote, detailVerified);
  function paintDetailHead(provider) {
    if (!provider) return;
    detailTile.textContent = providerTileText(provider);
    detailTile.classList.toggle('settings__provider-tile--duo',
      detailTile.textContent.length > 1);
    detailSub.textContent = [
      { cn: '国内', intl: '国际', custom: '自定义' }[provider.region] || '',
      provider.protocol === 'anthropic' ? 'Anthropic 兼容' : 'OpenAI 兼容',
    ].filter(Boolean).join(' · ');
    // 说明砍半（R2 UI）：note 只取首句（画图/额度等第二句不上屏），
    // 实测状态并进同一段，不再三行说明墙。
    const sentences = String(provider.note || '').split('。').filter(Boolean);
    const kept = sentences.filter((s, i) => i === 0 || s.startsWith('注意'));
    const note = kept.length ? `${kept.join('。')}。` : '';
    const verified = provider.source === 'custom'
      ? 'key 只存这台手机。'
      : provider.verified
        ? '这家测过，填上就能用；key 只存这台手机。'
        : '这家还没测过，列表拉不到时手填模型名也能用；key 只存这台手机。';
    detailNote.textContent = [note, verified].filter(Boolean).join('');
    detailNote.hidden = !detailNote.textContent;
    detailVerified.textContent = '';
    detailVerified.hidden = true;
    deps.onProviderHeadChange?.(provider);
  }
  // 地址 hint 不再叠说明（R2 说明砍半）：预填值自明。
  const updateBaseHint = () => {
    if (!llmBase.hintEl) return;
    llmBase.hintEl.textContent = '';
    llmBase.hintEl.hidden = true;
  };
  let keyTypedForProvider = ''; // 当前 key 框内容是为哪家填的（切家作废）
  let modelTypedForProvider = ''; // 模型名手填归属（进别家不串家）
  let discoveryAbort = null; // 在途发现可取消（切供应商/销毁）
  for (const provider of PROVIDERS) {
    const btn = el('button', 'settings__provider-row m-press-soft');
    btn.type = 'button';
    btn.dataset.presetId = provider.id;
    btn.dataset.providerId = provider.id;
    const rowTx = el('span', 'settings__provider-tx');
    rowTx.append(el('b', 'settings__provider-name', provider.label));
    const rowValue = el('span', 'settings__provider-value', '');
    btn.append(letterTile(providerTileText(provider)), rowTx, rowValue,
      iconEl('chev', { className: 'settings__icon settings__chev' }));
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
      paintDetailHead(provider);
      const savedCfg = getStore().cfg || {};
      const isCurrentSaved = providerById(savedCfg.providerId || savedCfg.presetId)?.id === provider.id
        && !!savedCfg.base;
      let savedProfile = null;
      try {
        savedProfile = (getStore().profiles || [])
          .find((x) => providerById(x.providerId)?.id === provider.id) || null;
      } catch { savedProfile = null; }
      let baseCleared = false;
      if (isCurrentSaved) {
        llmBase.input.value = savedCfg.base;
        // 不是为这家手填的模型名不串进来（浏览别家留下的回填值）
        if (modelTypedForProvider !== provider.id) {
          llmModel.input.value = savedCfg.model || '';
        }
      } else if (savedProfile) {
        // 这家保存过：表单回填这家的地址/模型，不串当前家的
        llmBase.input.value = savedProfile.base || provider.base || llmBase.input.value;
        if (modelTypedForProvider !== provider.id) {
          llmModel.input.value = savedProfile.model || '';
        }
      } else {
        if (provider.base) llmBase.input.value = provider.base;
        else if (provider.source === 'custom') {
          // 切自定义不清地址会把上一家地址挂在自定义名下误存（R5 P2）：
          // 当前地址若是某家预设的继承值就清空明说；用户自己手填的
          // 独有地址保留，不误伤。
          const cur = llmBase.input.value.trim().replace(/\/+$/, '');
          const strip = (v) => String(v || '').trim().replace(/\/+$/, '');
          const inherited = cur && (PROVIDERS.some((q) => q.base
            && strip(q.base) === cur)
            || (savedCfg.base && strip(savedCfg.base) === cur
              && providerById(savedCfg.providerId || savedCfg.presetId)?.id !== provider.id)
            || (getStore().profiles || []).some((x) => strip(x.base) === cur
              && providerById(x.providerId)?.id !== provider.id));
          if (inherited) { llmBase.input.value = ''; baseCleared = true; }
        }
        // 模型名串家修（R2 体验）：没配过这家，模型框里不许挂着
        // 别家的模型名冒充这家的；用户为这家手填的草稿保留。
        const curModel = llmModel.input.value.trim();
        let knownOtherModel = curModel
          && curModel === String(savedCfg.model || '').trim();
        if (curModel && !knownOtherModel) {
          try {
            knownOtherModel = (getStore().profiles || [])
              .some((x) => x.model === curModel
                && providerById(x.providerId)?.id !== provider.id);
          } catch { /* profiles 读不到按未知处理 */ }
        }
        if (modelTypedForProvider !== provider.id && knownOtherModel) {
          llmModel.input.value = '';
        }
      }
      // key 占位与绑定口径一致（R4 P 自查）：切到与已存 key 不同
      // origin 的供应商时，「已保存，留空不改」会误导以为旧 key
      // 能用——明说要填这家的；切回原地址恢复原占位。
      if (!llmKey.input.value.trim()) {
        const cfg = getStore().cfg || {};
        const withheld = !!cfg.key && !!llmBase.input.value.trim()
          && originOf(llmBase.input.value) !== originOf(cfg.base);
        llmKey.input.placeholder = withheld
          ? '填这家的 key（旧 key 不会带过来）'
          : cfg.key ? '已保存，留空不改' : '粘贴你的 API Key';
        // 占位已说清，hint 不再复读同一句（R2 说明砍半）
        if (llmKey.hintEl) {
          llmKey.hintEl.textContent = '';
          llmKey.hintEl.hidden = true;
        }
      }
      llmBase.setError(''); llmModel.setError('');
      // 预填定基线：进门不算改动，不误报未保存（R2 体验）
      deps.onEnterProviderForm?.(isCurrentSaved);
      // info 盒只报新闻（R4 UI）：名字在导航标题、填 key 出列表
      // 在模型名占位各说一遍，这里不再复读；没新闻就不挂盒子。
      if (baseCleared) {
        setStatus(statusBox, { kind: 'info', title: '上一家的地址已清空',
          detail: '填你自己的地址。' });
      } else if (keyCleared) {
        setStatus(statusBox, { kind: 'info', title: '上一家的 key 已清空',
          detail: '不会发给这家，填这家的 key 就行。' });
      } else if (!isCurrentSaved && savedProfile) {
        setStatus(statusBox, { kind: 'info', title: '这家保存过',
          detail: '点上面一行就能整套切换。' });
      } else if (!isCurrentSaved && savedCfg.key) {
        setStatus(statusBox, { kind: 'info', title: '旧 key 不会带过来',
          detail: '已保存的旧 key 不会发给这家，填这家的 key。' });
      } else {
        statusBox.hidden = true;
      }
      refreshProfiles(); // 详情页「这家已保存的」随当前家刷新
      deps.onOpenProvider?.(provider);
      onStateChange?.();
      showCachedModels();
      // 只有本家 key（新填或同地址已存）才自动发现；换家未填不发
      if (currentKeyForDiscovery()) void runDiscovery(false);
      else if (!isCurrentSaved) llmKey.input.focus();
    }, { signal });
    providerRows[provider.id] = { btn, value: rowValue };
    (groupRows[provider.region] || groupRows.custom).append(btn);
  }
  // 说明砍半（R2 UI）：粘 key 出列表已在进门状态里说过，
  // 不再单独挂一行；元素保留供 handle 契约兼容。
  const presetHint = el('p', 'settings__hint', '');
  presetHint.hidden = true;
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
  bindScrollFade(modelListEl, 'y'); // 长模型列表底部渐隐（滚动条已隐藏）
  let discoverySeq = 0;
  let discoveryTimer = null;

  // 取消在途发现：本地代际+abort 与 llm 层 cancelDiscovery() 双取消
  // （只 abort 本地时 llm 层在途仍可能落缓存）。防抖 timer 不在此清：
  // base 编辑后防抖照常触发、由 boundOrigin 闸零出站明说，不静默吞。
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
  const DEFAULT_REASON_TEXT = { current: '已保留你当前选的模型', flagship: '已帮你选大模型档，可改选',
    fallback: '已帮你选推荐的大模型档，可改选', 'small-only': '这家只有小模型，已先选第一个，可改选' };
  function renderModelList(models, metaText, { stale = false } = {}) {
    modelPanel.hidden = false;
    refreshScrollFade(modelListEl);
    // 旧列表视觉标注（R6 体验 P2）：失败/stale 时列表降饱和，
    // 与 meta「旧列表」文案同口径，不冒充刚拉到的。
    modelListEl.classList.toggle('settings__model-list--stale', stale);
    modelListEl.replaceChildren(...models.map((name) => {
      // 列表行+桃粉对勾（R2 UI），不再胶囊 chips 墙
      const btn = el('button', 'settings__model-btn settings__model-row');
      btn.type = 'button';
      btn.dataset.model = name;
      const nameEl = el('span', 'settings__model-row-name', name);
      const check = el('span', 'settings__model-row-check');
      check.append(iconEl('check', { className: 'settings__icon' }));
      btn.append(nameEl, check);
      const on = llmModel.input.value.trim() === name;
      btn.dataset.on = String(on);
      btn.setAttribute('aria-pressed', String(on));
      btn.addEventListener('click', () => {
        llmModel.input.value = name;
        modelTypedForProvider = pendingPresetId;
        llmModel.setError('');
        for (const b of modelListEl.children) {
          const sel = b.dataset.model === name;
          b.dataset.on = String(sel);
          b.setAttribute('aria-pressed', String(sel));
        }
        modelMeta.textContent = `已改选 ${name}，保存后生效。`;
        setStatus(statusBox, {
          kind: 'info', title: `已选模型：${name}`,
          detail: '点「保存并测试」生效。',
        });
        onStateChange?.();
      }, { signal });
      return btn;
    }));
    modelMeta.textContent = metaText || '';
  }
  function showCachedModels() {
    // 读缓存永不炸屏（R4 P1）：llm 层已改读不抛，这里再兜 fake store 抛错。
    try {
      const store = getStore();
      if (typeof store.cachedModels !== 'function') return;
      // 传 typed key 验指纹：新账号 key 时旧账号缓存不展示，防配错账号。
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
      renderModelList(cached.models, cached.stale
        ? '上次拉到的列表，可能旧了。'
        : '',
        { stale: !!cached.stale });
    } catch { /* 缓存读不到就不展示，不炸屏、不编列表 */ }
  }
  // 短 key 反馈一处收口（R11 体验 P3-2 刷新路 + R12 体验 P3
  // 自动路）：字段级人话 + 面板 meta/stale 同步，自动防抖/刷新/
  // 点供应商三路同口径。meta 只说后果、不复读字段级的位数/粘
  // 全文案；面板未展示（无旧列表）不硬弹面板，字段级明说足够。
  function syncShortKeyFeedback() {
    llmKey.setError('这个 key 太短了（不到 8 位），多半没粘全；粘全后会自动拉模型列表。');
    if (modelListEl.children.length) {
      // 视线在面板处时 meta 若仍挂「刚拉到的列表（…共 N 个）」
      // 易读成已按新 key 更新/刷新成功：同步明说这次没拉、列表
      // 是上次的并给旧列表 stale 标注（与刷新失败路同口径）。
      modelPanel.hidden = false;
      modelListEl.classList.add('settings__model-list--stale');
      modelMeta.textContent = 'key 太短，这次没拉新列表，列表还是上次拉到的。';
    } else if (!modelPanel.hidden) {
      // 面板在屏但无列表（如「正在拉…」残留）：清掉会误读的
      // 进行时/刚拉到表述，不冒充已刷新。
      modelMeta.textContent = 'key 太短，这次没拉模型列表。';
    }
  }
  // boundOrigin 仅防抖自动发现传（typed key 填写时的地址 origin，
  // R5 S 接线）：防抖窗口内改 base 到新 origin，llm/纯发现层零
  // 出站拒绝并明说。手动刷新/点供应商是当场意志，不传。
  async function runDiscovery(force, boundOrigin = '') {
    // 私密态本层拦截明说（R6 P2）：同家点击/手动刷新/key 防抖一律
    // 不发起发现、不靠 llm 层拒绝兜底；明说暂停原因+恢复路径。
    if (privateGate()) {
      const unknown = !isPrivateMode();
      if (modelListEl.children.length) {
        modelPanel.hidden = false;
        modelMeta.textContent = unknown
          ? '私密状态未确认，模型列表拉取已暂停（没有发出请求）；确认状态后恢复，也可以手填模型名保存。'
          : '私密模式开着，模型列表拉取已暂停（没有发出请求）；关掉私密模式后恢复，也可以手填模型名保存。';
      }
      setStatus(statusBox, {
        kind: 'warn',
        title: unknown ? '私密状态未确认，暂停拉取模型列表' : '私密模式暂停拉取模型列表',
        detail: unknown
          ? '私密模式状态还没确认（配置未读完或已损坏），按私密开处理：没有向供应商发出请求。重启 App 或重新保存私密开关后恢复；现在也可以手填模型名保存。'
          : '私密模式开着，没有向供应商发出请求。关掉私密模式（数据与私密）后恢复自动发现；现在也可以手填模型名保存。',
      });
      return;
    }
    const base = llmBase.input.value.trim().replace(/\/+$/, '');
    const localBase = isPrivateBase(base);
    const key = currentKeyForDiscovery();
    if (!base || (!key && !localBase)) {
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
    // 短 key 闸全路同口径（R10 体验 P3-3）：自动发现防抖路拦
    // <8 位 typed key 明说，刷新/点供应商路此前绕闸直发吃 401，
    // 同一 key 两种待遇。现 runDiscovery 入口统一拦：字段级
    // 人话与自动路逐字一致、零出站。只拦 typed key——已保存
    // key（typed 空）照常刷新，不误伤存量短 key 本地端点。
    const typedKey = llmKey.input.value.trim();
    if (!localBase && typedKey && key === typedKey && typedKey.length < 8) {
      syncShortKeyFeedback();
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
          // 通道明说（R16 P3）：仅真注入才透传 fetchImpl；缺省
          // 传 undefined 让发现层自解析桥/Web 并回 transport，
          // 不拿 settings 已解析的函数冒充 injected。
          force, fetchImpl: transport === 'injected' ? fetchImpl : undefined,
          signal: discSignal,
          boundOrigin: boundOrigin || undefined,
          currentModel: llmModel.input.value.trim(),
        });
      } else {
        // 注入 fake store 的兜底：纯发现（无缓存落盘），私密态明说拒绝
        if (store.privateMode || store.privateModeUnknown) {
          throw Object.assign(new Error('私密模式开着：已拒绝向远程拉模型列表'),
            { kind: 'private', hint: '本地模型名可手动填。' });
        }
        const r = await discoverModelsPure({
          base, protocol: pendingProtocol, key, allowNoKey: localBase,
          fetchImpl: transport === 'injected' ? fetchImpl : undefined,
          signal: discSignal, boundOrigin: boundOrigin || undefined,
        });
        result = { models: r.models, fetchedAt: Date.now(), fromCache: false,
          stale: false, defaultModel: '', defaultReason: '',
          transport: r.transport ?? null };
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
        // 刷新失败说真因、不误标过期：真因就近写面板 meta，年龄按 fetchedAt 真算。
        const cause = punctuate(stripTech(result.error?.message)) || '没拉到新列表（原因未知）';
        const fresh = Number.isFinite(result.fetchedAt)
          && Date.now() - result.fetchedAt < 24 * 3600 * 1000;
        const ageTx = fresh
          ? `先用 ${when} 的列表（还没过期，可以直接点选）`
          : `先用 ${when} 的旧列表（已过期）`;
        // 手填提示只说一遍（R7 体验 P2-3）：真因里已带手填句就不复读。
        const handFillTx = /手填|手动填/.test(cause) ? '' : '；也可手填模型名'; // 手填提示只说一遍（下同）
        renderModelList(result.models,
          `刷新没成功：${sentence(cause)}${ageTx}${handFillTx}。`, { stale: true });
        // 同句去重（R9 P3）：真因+年龄+手填只在上方 meta 说一遍，
        // 状态卡只报当前选与指向上方，不再整句复读。
        setStatus(statusBox, {
          kind: 'warn', title: '刷新没成功，列表还是旧的',
          detail: `原因见上方模型列表面板；当前选：${llmModel.input.value.trim() || '未选'}。`,
        });
      } else {
        renderModelList(result.models,
          `共 ${result.models.length} 个模型${reason ? `。${reason}` : ''}。`);
        setStatus(statusBox, {
          kind: 'ok',
          title: `模型列表已出现 · 共 ${result.models.length} 个`,
          detail: `当前选：${llmModel.input.value.trim() || '未选'}。点「保存并测试」生效。`,
        });
      }
    } catch (e) {
      if (seq !== discoverySeq || e?.kind === 'aborted') return;
      // 真因就近面板（R5 体验 P2）：401/连不上原因直接写在模型列表
      // 面板里，不用下滑到表单底部状态卡才看得到（下方人话同源）。
      const rawDetail = `${e?.message || e}${e?.hint ? ` ${e.hint}` : ''}`;
      // 真因与 hint 句间标点收口：message 无句号时先补句号再接 hint，
      // 不出「是否已过期 也可以手动填…」；预拼串同形缺口 punctuate 补。
      const humanDetail = punctuate(stripTech(
        `${sentence(e?.message || e)}${e?.hint || ''}`))
        || '连不上对方拉模型列表：可能是地址不对、服务没开，或被跨域拦截。';
      // 旧列表残留必须标注（R6 体验 P2）：面板里还有上一轮按钮时
      // 明说这是旧列表，不让用户以为是这次拉到的。
      const hasOldList = modelListEl.children.length > 0;
      if (hasOldList) modelListEl.classList.add('settings__model-list--stale');
      // 手填提示只说一遍（R7 体验 P2-3）：引擎真因已带「也可以手动
      // 填模型名…」时不再追加同义句，meta 不复读。
      const handFillTx = /手填模型名|手动填模型名/.test(humanDetail)
        ? '' : '也可以手填模型名保存，不影响使用。';
      modelMeta.textContent = hasOldList
        ? `旧列表（这次没拉到新列表）：${sentence(humanDetail)}${handFillTx}`
        : `列表没拉到：${sentence(humanDetail)}${handFillTx}`;
      // 同句去重（R9 P3，自动发现与刷新两路同此）：真因+手填只在
      // 上方 meta 说一遍，状态卡只指向上方+旧列表标注，不整句复读。
      setStatus(statusBox, {
        kind: 'error', title: '模型列表没拉到',
        detail: '原因见上方模型列表面板；处理好后点「刷新列表」重试。'
          + (hasOldList ? '面板里现在显示的是旧列表。' : ''),
        // techDetail 只留被剥掉的英文原文段（R9 集成：整串 rawDetail
        // 会把已在 meta 说过的人话真因在折叠里复读一遍，全屏两遍）。
        techDetail: [...rawDetail.matchAll(/（([^）]*[A-Za-z]{3,}[^）]*)）/g)]
          .map(m => m[1].trim()).join('；'),
      });
    } finally {
      if (seq === discoverySeq) modelRefreshBtn.disabled = false;
      onStateChange?.();
    }
  }
  modelRefreshBtn.addEventListener('click', () => { void runDiscovery(true); }, { signal });
  // base 编辑取消在途发现（旧结果不落缓存不上屏）；防抖 timer 不清，
  // 改址后触发时 boundOrigin 闸零出站明说。
  llmBase.input.addEventListener('input', () => {
    cancelInflightDiscovery();
    // 双协议自动判定（2026-12-22 真机缺陷）：地址改成局域网/
    // 本地服务（llama.cpp/Ollama）自动切「自定义（OpenAI 兼容）」，
    // 不让 Anthropic 协议挂在局域网地址上；明确选了 custom-
    // anthropic 的不抢。切完防抖自动拉模型列表（免 key）。
    const base = llmBase.input.value.trim();
    if (isPrivateBase(base) && pendingPresetId !== 'custom-anthropic'
      && pendingPresetId !== 'custom-openai') {
      pendingProtocol = 'openai';
      pendingPresetId = 'custom-openai';
      updateBaseHint();
      setStatus(statusBox, {
        kind: 'info', title: '已识别为局域网本地服务',
        detail: '按 OpenAI 兼容协议连接（llama.cpp/Ollama 都是这口径），key 可留空或任意填，模型列表会自动拉。',
      });
      onStateChange?.();
    }
    if (isPrivateBase(base) && !privateGate()) {
      if (discoveryTimer) clearTimeout(discoveryTimer);
      discoveryTimer = later(() => {
        discoveryTimer = null;
        if (isPrivateBase(llmBase.input.value.trim())) void runDiscovery(false);
      }, 900);
    }
  }, { signal });
  // 填 key 后自动发现（防抖 900ms，hint 已明说会出站）：选了供应商才
  // 自动拉；key 归属记录切家作废；boundOrigin 捕获填写当刻 origin 验绑定。
  llmModel.input.addEventListener('input', () => {
    if (pendingPresetId) modelTypedForProvider = pendingPresetId;
  }, { signal });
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
      if (n >= 8 || isPrivateBase(llmBase.input.value.trim())) {
        void runDiscovery(false, boundOrigin);
      }
      else if (n > 0) {
        // 短 key 不静默（R5 体验 P2）：粘入不到 8 位不触发自动
        // 发现、零出站。反馈与刷新/点供应商路同一收口（R12 体
        // 验 P3）：此前只出字段级错误，面板 meta 仍挂「刚拉到
        // 的列表」无 stale，视线下移易读成已按新 key 更新。
        syncShortKeyFeedback();
      } else if (modelMeta.textContent.startsWith('key 太短')) {
        // 短 key 被删空：字段级错误已在 input 时清掉，meta 的
        // 「key 太短」也不能再挂着与空框矛盾；旧列表仍是上次
        // 的，stale 标注保留，填好 key 后自动路照常恢复。
        modelMeta.textContent = modelListEl.children.length
          ? '列表还是上次拉到的，填好 key 后会自动拉新列表。'
          : '';
      }
    }, 900);
  }, { signal });
  // 列表行右值/当前标记：当前家打勾，已保存过显保存的模型，
  // 没配过留空。只读 cfg/profiles
  // 掩码版，不碰 key。
  function refreshProviderRows(baseValue) {
    let cfg = {}; let profiles = [];
    try {
      const store = getStore();
      cfg = store.cfg || {};
      profiles = store.profiles || [];
    } catch { /* store 读不到按未配置画，不炸屏 */ }
    const currentId = providerById(cfg.providerId || cfg.presetId)?.id || '';
    const canonical = providerById(pendingPresetId)?.id || pendingPresetId;
    for (const provider of PROVIDERS) {
      const row = providerRows[provider.id];
      if (!row) continue;
      const on = canonical === provider.id
        || (!pendingPresetId && provider.base
          && String(baseValue || '').trim().replace(/\/+$/, '') === provider.base
          && pendingProtocol === provider.protocol);
      row.btn.dataset.on = String(!!on);
      row.btn.setAttribute('aria-pressed', String(!!on));
      const saved = profiles.find((x) => providerById(x.providerId)?.id === provider.id);
      const isCurrent = currentId === provider.id && !!cfg.model;
      row.btn.dataset.current = String(isCurrent);
      row.btn.dataset.saved = String(!!saved);
      row.value.replaceChildren();
      if (isCurrent) {
        // 当前模型名已在顶部状态卡+常用组说过，这里只打勾去重。
        row.value.append(iconEl('check', { className: 'settings__icon settings__provider-mark' }),
          document.createTextNode('当前'));
      } else if (saved) {
        row.value.append(document.createTextNode(`已保存 · ${saved.model}`));
      } else {
        // 每行给状态右值（R6 UI）：没配过明说未配置，不靠整列
        // 空白猜；当前打勾/已保存模型名与之同列可扫。
        row.value.append(document.createTextNode('未配置'));
      }
      row.value.dataset.kind = isCurrent ? 'current' : saved ? 'saved' : 'none';
    }
  }
  return {
    savedSection, refreshProfiles,
    providerList, presetHint, detailHead, detailSaved, modelPanel,
    get protocol() { return pendingProtocol; },
    get presetId() { return pendingPresetId; },
    setFromSnapshot({ protocol, presetId }) {
      pendingProtocol = protocol;
      pendingPresetId = presetId;
      keyTypedForProvider = '';
      updateBaseHint();
      paintDetailHead(providerById(presetId));
    },
    refreshPresetButtons: refreshProviderRows,
    showCachedModels,
    cancelDiscovery,
  };
}

