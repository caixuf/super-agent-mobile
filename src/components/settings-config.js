// C11 设置·配置卡状态机（R8 自 settings-provider.js 剥离，行为不变）：
// llm/sync 共用 createConfigState——保存/测试/清除/放弃、secret 绑定
// 来源（已存 key/token 只用在已存 origin、孤儿态前置拦截）、私密态
// 测试连接本层拦截零外发、保存期编辑保留。供应商目录/模型发现归
// settings-provider.js，装配归 settings.js。
//
// createConfigState(kind, deps) -> state
//   deps: { signal, later, clearLater, testTimeoutMs, fetchImpl,
//           setStatus, setBadge, setPill, pillLlm, pillSync,
//           syncSummary, providerSection, getProps(), defaultLlm,
//           defaultSync, isPrivateMode(), onNotifyConfig(kind, ok),
//           llmCard/syncCard, llmBtns/syncBtns, llmFields/syncFields }
//   state: { kind, isLlm, ui, btns, fields, store, snapshot, testing,
//            lastTest, inflight, configured, dirty, refresh(),
//            fillFromStore(), adoptStore(next), abortInflight() }
//   外部（settings.js）只走门面 adoptStore/abortInflight，不直改
//   store/inflight 内部字段（R9 集成收口）。

import {
  authHeaders, readBodyCapped, cancelResponseBody, MODELS_RESPONSE_MAX_BYTES,
  isPrivateBase, modelsUrl,
} from '../modules/providers.js';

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

function validateSecret(raw, { label, hasSaved, required, allowShort = false }) {
  const value = String(raw || '').trim();
  if (!value) {
    if (hasSaved || !required) return { value, keepSaved: hasSaved };
    return { value, error: `${label}还没填` };
  }
  if (/\s/.test(value)) return { value, error: `${label}中间有空格，多半是粘贴时带进来的，删掉再试` };
  if (value.length < 8 && !allowShort) return { value, error: `${label}太短了，不像完整的 Key，检查有没有粘全` };
  return { value };
}

// 连接测试错误分类: 每类都给「发生了什么 + 下一步怎么办」, 不回显响应体。
function classifyHttp(status, kind) {
  const secretName = kind === 'llm' ? 'API Key' : '连接密码';
  const table = {
    auth: [`${secretName} 被拒绝了（${status}）`, kind === 'llm'
      ? '地址通了，但对方不认这个 Key：检查有没有粘全、是否已过期或被禁用。'
      : '主机通了，但连接密码不对：核对主机给你的连接密码，或确认主机是否允许无鉴权访问。'],
    notfound: ['地址下没有这个接口（404）', kind === 'llm'
      ? '多半是 API 地址少了 /v1 这类路径前缀，或填成了网页地址。'
      : '主机通了但没有任务接口：检查地址和端口是不是 Workbench 的。'],
    balance: ['账户余额不足（402）', '地址和 Key 都对，但账户没钱了：去服务商后台充值，或换一个预设模型。'],
    ratelimit: ['被限流了（429）', '对方暂时不让测：等一分钟再试，或检查账号额度。配置本身可能没问题。'],
    server: [`对方服务出错（${status}）`, '这是服务端的问题，不是你的配置：稍后再测。'],
    http: [`对方返回了 ${status}`, '地址能通但请求被拒：核对地址路径与 Key 是否属于这个服务。'],
  };
  const key = status === 401 || status === 403 ? 'auth' : status === 404 ? 'notfound'
    : status === 402 ? 'balance' : status === 429 ? 'ratelimit' : status >= 500 ? 'server' : 'http';
  // kind 口径与旧版一致：402 归 auth 类（余额），其余同名。
  return { kind: key === 'balance' ? 'auth' : key, title: table[key][0], detail: table[key][1] };
}

function originOf(url) {
  try { return new URL(String(url || '').trim()).origin; } catch { return ''; }
}

// badge 优先级: 测试中 > 有未保存修改 > 上次测试结果 > 已配置未测试 > 未配置。
export function createConfigState(kind, deps) {
  const {
    signal, later, clearLater, testTimeoutMs, fetchImpl, transport, setStatus,
    setBadge, setPill, pillLlm, pillSync, syncSummary,
    providerSection, getProps, defaultLlm, defaultSync,
    isPrivateMode, isPrivateModeUnknown, onNotifyConfig,
  } = deps;
  // 私密 unknown 态 fail-closed（R10-3）：配置损坏/未水合时本地
  // bool 显示关，旧闸放行手动测试带 typed key 出站，与 llm/
  // discover fail-closed 不一致。unknown 与私密开同拦、文案明说。
  const privateGate = () => isPrivateMode()
    || (typeof isPrivateModeUnknown === 'function' && isPrivateModeUnknown());
  const isLlm = kind === 'llm';
  // llm/sync 文案名词单源（同口径只换名词，不两份整句漂移）。
  const S = isLlm
    ? { secret: ' key', secretGap: ' key ', secretFull: 'API Key', addr: 'API 地址', boundAddr: '地址',
        refill: '这家的 key', same: '同一把', peer: '供应商', newSecret: '新家的 key' }
    : { secret: '连接密码', secretGap: '连接密码', secretFull: '连接密码', addr: '主机地址', boundAddr: '主机地址',
        refill: '连接密码', same: '同一个', peer: '主机', newSecret: '新主机的连接密码' };
  const ui = isLlm ? deps.llmCard : deps.syncCard;
  const btns = isLlm ? deps.llmBtns : deps.syncBtns;
  const fields = isLlm ? deps.llmFields : deps.syncFields;
  const state = {
    kind, isLlm, ui, btns, fields,
    store: (isLlm ? getProps().llm : getProps().sync) || (isLlm ? defaultLlm : defaultSync),
    snapshot: { base: '', model: '', hasSecret: false, protocol: 'openai', presetId: '' },
    // 表单基线（R2 体验）：进供应商详情的预填值是基线不是改动，
    // dirty 对基线比——浏览别家不误报「有未保存修改」。基线默认
    // =已保存快照，进别家详情时由 provider 区重定。
    formBaseline: { base: '', model: '', protocol: 'openai' },
    testing: false, lastTest: null, inflight: null,
    get configured() {
      return isLlm
        ? !!(this.snapshot.base && this.snapshot.model && this.snapshot.hasSecret)
        : !!this.snapshot.base;
    },
    // 当前表单基线就是已保存配置本身（没在浏览别家）
    get formIsSavedConfig() {
      return this.formBaseline.base === this.snapshot.base
        && this.formBaseline.model === this.snapshot.model
        && this.formBaseline.protocol === this.snapshot.protocol;
    },
    get dirty() {
      if (fields.base.input.value.trim().replace(/\/+$/, '') !== this.formBaseline.base) return true;
      if (isLlm && fields.model.input.value.trim() !== this.formBaseline.model) return true;
      if (isLlm && providerSection.protocol !== this.formBaseline.protocol) return true;
      return fields.secret.input.value.trim().length > 0;
    },
  };
  state.setFormBaseline = ({ fromSnapshot = false } = {}) => {
    state.formBaseline = fromSnapshot
      ? { base: state.snapshot.base, model: state.snapshot.model,
          protocol: state.snapshot.protocol }
      : { base: fields.base.input.value.trim().replace(/\/+$/, ''),
          model: isLlm ? fields.model.input.value.trim() : '',
          protocol: isLlm ? providerSection.protocol : 'openai' };
  };

  let saving = false; // 保存进行中（refresh 禁用按钮、保存期编辑保留）
  function refresh() {
    const { badge } = ui;
    if (state.testing) setBadge(badge, 'busy', '测试中…');
    else if (state.dirty && state.lastTest?.ok && state.formIsSavedConfig) setBadge(badge, 'warn', '连接通了 · 未保存');
    else if (state.dirty) setBadge(badge, 'warn', '有未保存修改');
    else if (!state.formIsSavedConfig) setBadge(badge, 'info', '未启用');
    else if (state.lastTest?.ok) setBadge(badge, 'ok', `已连接 · ${state.lastTest.at}`);
    else if (state.lastTest) setBadge(badge, 'error', `连接失败 · ${state.lastTest.label}`);
    else if (state.configured) setBadge(badge, 'info', '已配置');
    else if (state.snapshot.base || state.snapshot.hasSecret) setBadge(badge, 'warn', '配置不完整');
    else setBadge(badge, 'muted', isLlm ? '未配置' : '未配置 · 独立运行');

    const savedForm = !state.dirty && state.configured && state.formIsSavedConfig;
    btns.saveBtn.disabled = saving || state.testing || savedForm;
    btns.saveBtn.textContent = saving
      ? '保存中…'
      : savedForm
        ? '已保存'
        : (isLlm ? '保存并测试' : '保存同步配置');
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
      else if (state.configured) setPill(pillSync, 'info', '主机已配置');
      else setPill(pillSync, 'muted', '独立运行 · 未连主机');
      // 只看配置不报已连上（R6 体验三态同口径）：连没连上看
      // 连接中心探活，这里只报配置事实。
      syncSummary.textContent = state.configured
        ? `已配置主机 ${hostOf(state.snapshot.base) || ''}，连没连上去连接中心看。`
        : '还没连主机。';
    }
    deps.onRefresh?.(kind, state);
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
    state.setFormBaseline({ fromSnapshot: true });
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
      ? `已保存的${S.secretGap}没有绑定${S.boundAddr}（旧配置不完整）：留空不能保存也不能测试，重新填${S.refill}；若就是${S.same}，先点「清除」清掉旧配置再填。`
      : isLlm
        ? '' // 占位已说清（已保存留空不改/粘贴），不再叠一行说明
        : state.snapshot.hasSecret
          ? '已保存，留空不改；填新值则替换。'
          : '主机开了鉴权才需要填；只存这台手机。';
    fields.secret.hintEl.hidden = !fields.secret.hintEl.textContent;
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
            ? `已保存的${S.secretGap}没有绑定${S.boundAddr}：填${isLlm ? '地址' : '主机地址'}时要重新填${S.refill}，留空保存/测试会被拒绝。`
            : isLlm ? '补齐保存后就能真聊；现在本地记/查记忆不受影响。' : '补齐主机地址后保存即可。',
        });
      } else if (isLlm) {
        setStatus(ui.status, {
          kind: 'info',
          title: '还没配置模型',
          detail: '填好就能真聊真记；不填也能本地记/查记忆。',
        });
      } else {
        // 主机未连只在摘要行说一遍（R3 三遍收一遍），状态盒不复读
        ui.status.hidden = true;
      }
    }
    refresh();
  }
  state.fillFromStore = fillFromStore;

  // 门面：外部换 store（update 路径）——同引用/编辑中不采纳，
  // 不冲掉正在填的内容；采纳后回填表单。返回是否采纳。
  state.adoptStore = (nextStore) => {
    // 编辑中或正在浏览别家详情（基线≠已保存）都不采纳，不冲表单
    if (!nextStore || nextStore === state.store || state.dirty
      || !state.formIsSavedConfig) return false;
    state.store = nextStore;
    fillFromStore();
    return true;
  };
  // 门面：外部取消在途测试（私密切换/destroy），不摸 inflight 字段。
  state.abortInflight = () => { state.inflight?.abort(); };

  // 校验当前表单; 返回 null 表示已把错误画到字段上并聚焦首个问题。
  function validate() {
    const errors = [];
    const base = validateBase(fields.base.input.value, S.addr);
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
    // 局域网本地端点（llama.cpp/Ollama）免 key/任意短 key
    // （2026-12-22 真机缺陷：填 local 被短 key 闸拦、留空被旧
    // key 绑定闸拦，家里服务死活连不上）。
    const localBase = isLlm && !!base.value && isPrivateBase(base.value);
    const secret = validateSecret(fields.secret.input.value, {
      label: S.secretFull,
      hasSaved: state.snapshot.hasSecret,
      required: isLlm && !localBase,
      allowShort: localBase,
    });
    // secret 绑定来源（R4 P0 + R6 P1 孤儿态 + R7 sync 同构）：
    // secret 框留空时已保存的旧 key/token 只许用在已保存的
    // origin——换了 origin、或孤儿态（有 secret 无 base、从未绑
    // 过 origin）都前置拦截要求重填，保存与测试连接同拦，
    // 绝不透传已存 secret 出站/换绑。llm/sync 同口径。
    if (!localBase && !secret.error && !secret.value && state.snapshot.hasSecret
      && base.value
      && (!state.snapshot.base
        || originOf(base.value) !== originOf(state.snapshot.base))) {
      secret.error = !state.snapshot.base
        ? `已保存的${S.secretGap}没有绑定${S.boundAddr}，不能直接用到这个${isLlm ? '地址' : '主机'}：重新填${S.refill}（若就是${S.same}，先清除旧配置再填）`
        : isLlm
          ? '换了供应商/地址，要填这家的 key（已保存的旧 key 不会带过去）'
          : '换了主机，要填这台主机的连接密码（已保存的旧连接密码不会带过去）';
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
    // 本地端点留空 key = 真免 key，绝不透传已存远程 key 到局域网；
    // 协议自动 OpenAI 兼容（明确选 custom-anthropic 除外）。
    const keepAnthropic = providerSection.presetId === 'custom-anthropic';
    return {
      base: base.value, model, warning: base.warning || '',
      secret: secret.value || (localBase ? '' : savedSecret || ''),
      secretTyped: !!secret.value,
      protocol: isLlm
        ? (localBase && !keepAnthropic ? 'openai' : providerSection.protocol)
        : 'openai',
      presetId: isLlm
        ? (localBase && !keepAnthropic ? 'custom-openai' : providerSection.presetId)
        : '',
      providerId: isLlm
        ? (localBase && !keepAnthropic ? 'custom-openai' : providerSection.presetId)
        : '',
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
    const readDraft = () => ({ base: fields.base.input.value,
      model: isLlm ? fields.model.input.value : '', secret: fields.secret.input.value,
      protocol: isLlm ? providerSection.protocol : '', presetId: isLlm ? providerSection.presetId : '' });
    const draftAtSave = readDraft();
    saving = true;
    refresh();
    try {
      if (isLlm) {
        await state.store.save({ ...prev, base: v.base, key: v.secret, model: v.model,
          protocol: v.protocol, presetId: v.presetId, providerId: v.providerId });
      } else {
        await state.store.save({ ...prev, base: v.base, token: v.secret });
      }
    } catch (e) {
      const raw = String(e?.message || e || '');
      const detail = /绑定|换绑|只绑定原来的地址/.test(raw)
        ? `已保存的${S.secret}只绑定原来的${S.boundAddr}，不能换绑到这个${isLlm ? '地址' : '主机'}：重新填${S.refill}再保存（若就是${S.same}，先清除旧配置再填）。刚才填的还在，没有保存。`
        : /落盘|存储|storage/i.test(raw)
          ? '配置没能存到本机（存储暂时不可用），没有保存成功：刚才填的还在，稍后重试；重启前别指望它还在。'
          : `保存被拒绝了，没有保存成功：刚才填的还在，检查地址和${S.secret}后重试。`;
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
    const nowDraft = readDraft();
    const editedDuringSave = Object.fromEntries(Object.keys(draftAtSave)
      .map((k) => [k, nowDraft[k] !== draftAtSave[k] ? nowDraft[k] : null]));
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
          : testedOk ? '刚才测试已通过，可以直接用了。'
            : isLlm && !privateGate() ? '保存好了，正在帮你测连接…'
            : '点「测试连接」确认真的能通。']
        .filter(Boolean).join(' '),
    });
    refresh();
    notifyConfig();
    // 保存并测试一条龙（2027-01-02 模型界面重做）：模型保存成功
    // 后自动测一次，结果人话反馈（连接成功/失败原因），不用再
    // 手点测试连接。私密态不自动测（测试会被私密闸拦，状态卡
    // 已明说保存只存本机）；保存期有未保存编辑也不测草稿。
    if (isLlm && !hasSavePeriodEdit && !privateGate()) {
      btns.testBtn.click();
    }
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
    if (privateGate()) {
      fields.secret.remask();
      const unknown = !isPrivateMode();
      setStatus(ui.status, {
        kind: 'warn',
        title: unknown ? '私密状态未确认，暂停测试连接' : '私密模式暂停测试连接',
        detail: unknown
          ? '私密模式状态还没确认（配置未读完或已损坏），按私密开处理：没有发出请求，key/连接密码没有发出去。重启 App 或重新保存私密开关后再测；现在也可以保存配置，保存只存本机。'
          : isLlm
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
    const wasDirty = state.dirty || !state.formIsSavedConfig;
    state.testing = true;
    refresh();
    setStatus(ui.status, {
      kind: 'busy', title: '正在测试连接…',
      detail: '最多等几秒。',
    });
    const ctrl = new AbortController();
    state.inflight = ctrl;
    const timeoutId = later(() => ctrl.abort(new Error('timeout')), testTimeoutMs);
    const finish = (result) => {
      state.testing = false;
      state.inflight = null;
      state.lastTest = result.ok
        ? { ok: true, at: new Date().toTimeString().slice(0, 5) }
        : { ok: false, label: result.label || '失败' };
      setStatus(ui.status, {
        kind: result.statusKind,
        title: result.title,
        // 通道明说（R16 P3）：测试实际走的通道随结果呈现，
        // web-fetch 回落受 CORS 约束明说，不静默冒充桥面。
        detail: [result.detail,
          wasDirty && result.ok ? '测的是当前填写，记得点保存。' : '']
          .filter(Boolean).join(' '),
      });
      refresh();
    };
    try {
      // Anthropic 协议（MiniMax/DeepSeek 预设）没有 OpenAI 的 /models 口径，
      // 用一条 max_tokens=1 的最小消息真测；OpenAI 兼容走只读 /models。
      const anthropic = isLlm && v.protocol === 'anthropic';
      const url = anthropic ? `${v.base}/v1/messages` : isLlm ? modelsUrl(v.base) : `${v.base}/api/tasks`;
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
      // 同口径）：fake/异常响应 body 永挂时靠 race settle，不裸
      // await 恒 busy。共享单个 abort promise（R9-1 逐块读每块
      // race 不累积监听器，与 providers 同口径）。
      const abortPromise = new Promise((_, reject) => {
        if (ctrl.signal.aborted) {
          reject(ctrl.signal.reason ?? new Error('aborted'));
          return;
        }
        ctrl.signal.addEventListener('abort', () => {
          reject(ctrl.signal.reason ?? new Error('aborted'));
        }, { once: true });
      });
      abortPromise.catch(() => {}); // 无 race 消费时不 unhandled
      const raceAbort = (promise) => Promise.race([promise, abortPromise]);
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
      if (!res.ok) {
        cancelResponseBody(res); // 错误体不读，主动断流不悬连接
        const c = classifyHttp(res.status, kind);
        finish({ ok: false, statusKind: 'error', label: String(res.status), ...c });
        return;
      }
      // 逐块读帽（R9-1）：旧口径 res.json() 整包无界，失控端点可在
      // 超时窗口内灌爆内存。reader 逐块计数 1MiB（与模型发现同帽），
      // 超帽 cancel 断流并明说；无流式 body 的 fake/旧环境回落
      // json() 并保留 race settle（R6 P2 口径不变）。
      const declared = Number(res.headers?.get?.('content-length'));
      if (Number.isFinite(declared) && declared > MODELS_RESPONSE_MAX_BYTES) {
        cancelResponseBody(res);
        finish({ ok: false, statusKind: 'error', label: '返回过大',
          title: '对方返回内容过大',
          detail: '返回内容大得不正常，已断开：核对地址是不是填错了服务。' });
        return;
      }
      let data = null;
      try {
        const { text, truncated, source } = await readBodyCapped(
          res, MODELS_RESPONSE_MAX_BYTES, { race: raceAbort });
        if (truncated) {
          finish({ ok: false, statusKind: 'error', label: '返回过大',
            title: '对方返回内容过大',
            detail: '返回内容大得不正常，已断开：核对地址是不是填错了服务。' });
          return;
        }
        if (source === 'none' && typeof res.json === 'function') {
          data = await raceAbort(res.json());
        } else {
          try { data = JSON.parse(text); } catch { data = null; }
        }
      } catch (e) {
        if (ctrl.signal.aborted) throw e; // 超时/取消明说，不吞成协议错误
        /* 下面按协议错误分类 */
      }
      if (anthropic) {
        if (data?.type === 'message' || Array.isArray(data?.content)) {
          finish({ ok: true, statusKind: 'ok',
            title: `连接成功 · ${v.model} 可用`,
            detail: '已经真发一条消息测过，保存后就能聊。' });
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
          detail: '这家能连上，保存后就能聊。' });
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
          detail: `主机现有 ${tasks.length} 条任务，「日程」页能看到。` });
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
            ? '可能是地址不对、服务没开，或被浏览器拦下：先在浏览器里打开这个地址确认能通。'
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
