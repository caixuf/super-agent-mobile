// C15 连接中心 — 连接 super-agent 后端（一等功能）。契约：
// docs/frontend-components-contract.md（双主题 token/组件形态/无真
// 数据源优雅缺席或明说未接入，禁止假卡假开关假进度）+ 路线图「部署三档」：
// home 家里电脑/NAS 零新增成本（局域网直连、出门 Tailscale）；
// cloud 自购云服务器常开（域名+HTTPS+强连接密码）；app 只用 App 零部署。
// 地址形态 lan/tailscale/domain（addressKind）。
// 本组件纯 props 向下/回调向上，不直连后端、不写 localStorage；
// 分区渲染（派单/管理/任务/配对/健康/引导）在 connect-sections.js
// 纯函数件（R9 真拆），本件只留装配/状态/字段同步/行为/事件委托；
// 分区文案/结构/data-act 标记与拆分前逐字不变。
// status: 'unconfigured'|'connecting'|'connected'|'degraded'|'auth-failed'
// props: { theme?, assistantName?（缺省随 theme，装配层现只传 theme，
//   回落不得串名）, status, tier, config:{address,addressKind,tokenSaved,
//   hostName,fingerprint}, health:{latencyMs,version,lastCheckedAt,
//   lastSeenAt,checks:[{key,label,state,detail}]}, connectPhase,
//   tasks:[{id,title,botName,status,stage,progress,updatedAt}],
//   needYou:[{id,title,detail,kind,at}], online, dispatching,
//   dispatchError, error, installCommands:{home,cloud}, initialGuideStep?,
//   scanAvailable?（扫码桥真接入才传 true 点亮；只注入 onScanPair 不
//   点亮，手动配对是现在主路径）, onTierChange, onScanPair, onPairCode,
//   onBack?, onGoto?, onSaveConfig({tier,address,addressKind,token})
//   token=undefined 保持已存, onTestConnection, onCancelConnect, onRetry,
//   onDisconnect, onForgetHost, onDispatch, onNeedYouAction, onTaskOpen,
//   onCopyCommand（缺省 navigator.clipboard，失败显式提示） }
// 回调可返回 Promise：组件管 busy/防重复/错误显式，状态真相归父层。
// 安全：已存 token 永不回填 DOM；新 token 只经回调上交，不进文案/日志/URL。

import { mountField } from './primitives.js';
import {
  TIERS, ADDRESS_KINDS, STATUS_META, guideSteps,
  renderHeader, renderUnconfigured, renderConnecting,
  renderDegradedBanner, renderAuthBanner, renderAuthFix, renderHealth,
  renderDiagnostics, renderNeedYou, renderDispatch, renderTasks, renderManage,
} from './connect-sections.js';

export { TIERS, ADDRESS_KINDS };

// 一键脚本默认值 = 接口假设占位，M9 发布后由 props.installCommands 覆盖。
const DEFAULT_INSTALL_COMMANDS = {
  home: 'curl -fsSL https://get.super-agent.dev/install.sh | sh\nsuper-agent pair --lan',
  cloud:
    'curl -fsSL https://get.super-agent.dev/install.sh | sh\nsuper-agent pair --domain agent.example.com',
};


// ------------------------------------------------------------------ 地址校验
/** 由地址推断形态：100.64/10 与 *.ts.net → tailscale；私网 IP/*.local → lan；其余域名。 */
export function classifyAddress(raw) {
  const host = parseAddress(raw)?.hostname?.toLowerCase();
  if (!host) return null;
  if (host.endsWith('.ts.net')) return 'tailscale';
  if (host === 'localhost' || host.endsWith('.local')) return 'lan';
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 100 && b >= 64 && b <= 127) return 'tailscale';
    if (a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31))
      return 'lan';
    return 'domain'; // 公网 IP 按域名档同等对待：必须 HTTPS + 强 token
  }
  return 'domain';
}

export function parseAddress(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`;
  try {
    const url = new URL(withScheme);
    if (!url.hostname) return null;
    return url;
  } catch {
    return null;
  }
}

/**
 * 配置校验（纯函数，可单测）：返回 {ok, errors:{address,token}, warnings[], normalized}。
 * 红线：域名档拒绝明文 http（token 会裸奔）；云档 token 必填且够长。
 */
export function validateConfig({ tier, address, addressKind, token, tokenSaved } = {}) {
  const errors = {};
  const warnings = [];
  const url = parseAddress(address);
  if (!String(address ?? '').trim()) errors.address = '先填主机地址，或粘贴主机给的配对内容';
  else if (!url) errors.address = '这个地址看不懂，检查一下是不是少了端口或写错了';
  else if (!['http:', 'https:'].includes(url.protocol)) errors.address = '只支持 http / https 地址';

  const detected = url ? classifyAddress(address) : null;
  const kind = addressKind || detected;
  if (url && detected && addressKind && detected !== addressKind) {
    warnings.push(
      `这个地址看起来是「${ADDRESS_KINDS[detected].label}」形态，已按你选的「${ADDRESS_KINDS[addressKind].label}」保存；连不上时先核对这里`,
    );
  }
  // 裸域名（没写 scheme）按 https 归一化；显式写 http 才拒绝（明文裸奔）。
  const explicitScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(String(address ?? '').trim());
  if (url && kind === 'domain' && url.protocol !== 'https:' && explicitScheme) {
    errors.address = '域名走公网必须用 https，明文会把连接密码暴露在路上';
  }
  if (tier === 'cloud' && kind && kind !== 'domain') {
    errors.address = '二档云服务器要用域名 + HTTPS，局域网 / Tailscale 地址填一档';
  }
  if (tier === 'home' && kind === 'domain') {
    warnings.push('一档一般用局域网 / Tailscale 地址；域名地址也可以，但确认它真是你家主机');
  }

  const tokenText = String(token ?? '').trim();
  if (tier === 'cloud' && !tokenText && !tokenSaved) {
    errors.token = '云服务器强制鉴权：填一键脚本生成的强连接密码';
  } else if (tokenText && tokenText.length < 16) {
    if (tier === 'cloud' || kind === 'domain')
      errors.token = '公网连接密码太短，至少 16 位，建议直接用脚本生成的';
    else warnings.push('连接密码偏短，自家局域网问题不大，出门远程前建议换长的');
  }
  if (!tokenText && !tokenSaved && tier === 'home') {
    warnings.push('没填连接密码：主机若开了鉴权会连不上，配对内容里一般会带上');
  }

  let normalized = null;
  if (url && !errors.address) {
    const scheme = kind === 'domain' ? 'https:' : url.protocol;
    normalized = `${scheme}//${url.host}${url.pathname === '/' ? '' : url.pathname.replace(/\/$/, '')}`;
  }
  return { ok: Object.keys(errors).length === 0, errors, warnings, normalized, kind };
}


/**
 * 配对内容预检（R2 P2）：区分「格式不对」与「协议版本不支持」。
 * 乱填 sa-pair://garbage 是格式问题，不再误报成版本不支持；
 * 只有明确 v<数字> 且非 v1 才报版本。返回 null = 形态可交给后端核对。
 */
export function pairCodeProblem(raw) {
  const code = String(raw ?? '').trim();
  if (!code) return '先把主机显示的配对内容整段粘进来';
  if (code.startsWith('{')) {
    let fields;
    try { fields = JSON.parse(code); } catch {
      return '配对内容格式不对：这段 JSON 解析不了，核对一下是不是整段复制全了';
    }
    const v = Number(fields?.v ?? fields?.version ?? 1);
    if (v !== 1) return `配对协议版本不支持：v${fields?.v ?? fields?.version}，请升级 App 或主机后再配对`;
    return null;
  }
  const m = /^sa-pair:\/\/([^/?#]+)/i.exec(code);
  if (!m) {
    return '配对内容格式不对：应是主机显示的 sa-pair://v1?… 整段内容，或改用下面的手动填写';
  }
  const ver = m[1].toLowerCase();
  if (/^v\d+$/.test(ver) && ver !== 'v1') {
    return `配对协议版本不支持：${ver}，请升级 App 或主机后再配对`;
  }
  if (ver !== 'v1') {
    return '配对内容格式不对：版本段应是 v1，核对一下是不是整段复制全了，或改用下面的手动填写';
  }
  return null;
}

let uidSeq = 0;

// 分区只读 ui 视图（R11+R12-2④+R13-1/3）：ctx.ui/p/config 不直交本体可写
// 对象——get 活读（本体写后下一次渲染读到新值，含嵌套），set/delete/define/
// setPrototypeOf/preventExtensions 一律抛错（freeze 视图不冻本体），本体自写
// 不受影响。口径：①形状只许标量/Set/Map/数组/普通对象，非普通对象（Date/
// 类实例等自带 mutator）访问抛错不漏本体；②普通对象/数组方法与 getter
// this 绑视图，Set/Map 绑本体（内部槽）但 mutator 拦、返回值/迭代器/forEach
// 参数再包装，数组迭代器同走 wrapIterator，map/filter 新鲜数组副本原样给；
// ③descriptor.value 包装；④继承 constructor 给受控构造器（可构造、
// @@species 指回真构造器，prototype 冻结自有、污染不到全局；取舍：
// view.x.constructor!==Object/Array、deepStrictEqual(view.x,本体) 判不等）；
// getPrototypeOf 直交真原型（影子原型伤相等判定），同 realm 第一方代码本就
// 能改全局原型——视图是纯度守卫非安全边界，防误写不防蓄意污染；⑤深冻结
// 原样返回（isFrozen 保真），浅冻结克隆一层包装（不撞 invariant，isFrozen
// 不保真），锁定只读属性指向可变对象访问抛错明说。形状约束：闭包捕获本体
// 直接写的函数字段拦不住，ui/p/config 不许放闭包 mutator，只许经 this。
export function readOnlyUiView(ui, label = 'ui') {
  const cache = new WeakMap(); const ctorCache = new WeakMap();
  const mutators = new Set(['add', 'set', 'delete', 'clear', 'push', 'pop',
    'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin']);
  const isPlain = (t) => [Object.prototype, null].includes(Object.getPrototypeOf(t));
  const wrappable = (v) => Array.isArray(v) || v instanceof Set
    || v instanceof Map || isPlain(v);
  const refuse = (prop) => {
    throw new TypeError(`connect 分区 ${label} 只读：字段 ${String(prop)} 是非普通对象`
      + '（Date/类实例等自带 mutator），不进只读视图，请改 ui 形状');
  };
  // 深冻结：全嵌套普通对象/数组冻结且无 getter/函数/Set/Map/Date 才真不可写。
  const isDeepFrozen = (v, seen = new Set()) => {
    if (typeof v === 'function') return false;
    if (!v || typeof v !== 'object' || seen.has(v)) return true;
    if (!wrappable(v) || v instanceof Set || v instanceof Map
      || !Object.isFrozen(v)) return false;
    seen.add(v);
    return Reflect.ownKeys(v).every((k) => {
      const d = Object.getOwnPropertyDescriptor(v, k);
      return d && 'value' in d && isDeepFrozen(d.value, seen);
    });
  };
  const controlledCtor = (real) => {
    if (typeof real !== 'function') return real;
    let ctor = ctorCache.get(real);
    if (!ctor) {
      ctor = function (...args) { return Reflect.construct(real, args); };
      Object.defineProperties(ctor, {
        name: { value: real.name || 'ReadOnlyCtor' },
        prototype: { value: Object.freeze({}), writable: false },
        [Symbol.species]: { get: () => real },
      });
      ctorCache.set(real, ctor);
    }
    return ctor;
  };
  // 锁定只读属性指向对象/函数：深冻结原样安全，其余抛错明说。
  const lockedDesc = (t, prop) => {
    const d = Reflect.getOwnPropertyDescriptor(t, prop);
    return d && 'value' in d && !d.writable && !d.configurable && d.value
      && ['object', 'function'].includes(typeof d.value) ? d : null;
  };
  const refuseLocked = (prop) => { throw new TypeError(`connect 分区 ${label} 只读：字段 ${String(prop)} 是锁定只读属性指向可变对象，无法包装也不漏本体，请改 ui 形状`); };
  const wrapValue = (value, prop) => {
    if (!value || typeof value !== 'object') return value;
    if (!wrappable(value)) refuse(prop);
    if (cache.get(value)) return cache.get(value);
    if ((Array.isArray(value) || isPlain(value)) && Object.isFrozen(value)) {
      if (isDeepFrozen(value)) return value;
      const clone = Array.isArray(value) ? Object.assign([], value)
        : Object.assign(Object.create(Object.getPrototypeOf(value)), value);
      const view = wrap(clone); cache.set(value, view); return view;
    }
    return wrap(value);
  };
  const wrapIterator = (it, prop) => ({
    next() {
      const r = it.next();
      if (r.done) return r;
      const v = Array.isArray(r.value)
        ? r.value.map((x) => wrapValue(x, prop)) : wrapValue(r.value, prop);
      return { value: v, done: false };
    },
    [Symbol.iterator]() { return this; },
  });
  const isIterator = (r) => r && typeof r === 'object'
    && typeof r.next === 'function' && typeof r[Symbol.iterator] === 'function';
  const wrap = (target) => {
    let view = cache.get(target);
    if (view) return view;
    const deny = (what) => () => { throw new TypeError(`connect 分区 ${label} 只读，不许 ${what}`); };
    view = new Proxy(target, {
      get(t, prop) {
        // 自有 constructor 字段是数据按普通字段走，继承的给受控构造器。
        if (prop === 'constructor'
          && !Object.prototype.hasOwnProperty.call(t, prop)) {
          return controlledCtor(Reflect.get(t, prop, t));
        }
        const locked = lockedDesc(t, prop);
        if (locked) return isDeepFrozen(locked.value) ? locked.value : refuseLocked(prop);
        const isColl = t instanceof Set || t instanceof Map;
        const value = Reflect.get(t, prop, isColl ? t : view);
        if (typeof value !== 'function') return wrapValue(value, prop);
        if ((isColl || Array.isArray(t)) && mutators.has(prop)) return deny(String(prop));
        return (...args) => {
          if (isColl && prop === 'forEach' && typeof args[0] === 'function') {
            const cb = args[0];
            args = [(v, k) => cb(wrapValue(v, prop), wrapValue(k, prop), view),
              args[1]];
          }
          const r = value.apply(isColl ? t : view, args);
          if (isIterator(r)) return wrapIterator(r, prop);
          if (!isColl && Array.isArray(r)) return r; // 新鲜数组副本原样给
          return wrapValue(r, prop);
        };
      },
      set: (_t, prop) => deny(`写 ${String(prop)}`)(),
      deleteProperty: (_t, prop) => deny(`删 ${String(prop)}`)(),
      defineProperty: (_t, prop) => deny(`定义 ${String(prop)}`)(),
      setPrototypeOf: () => deny('改原型')(),
      preventExtensions: () => deny('freeze/封扩展')(),
      getOwnPropertyDescriptor(t, prop) {
        const desc = Reflect.getOwnPropertyDescriptor(t, prop);
        if (!desc) return desc;
        if ('value' in desc) {
          const locked = lockedDesc(t, prop);
          if (locked) return isDeepFrozen(locked.value) ? desc : refuseLocked(prop);
          return { ...desc, value: wrapValue(desc.value, prop) };
        }
        if (typeof desc.get === 'function') {
          const g = desc.get; const isColl = t instanceof Set || t instanceof Map;
          return { ...desc, get: () => wrapValue(g.call(isColl ? t : view), prop) };
        }
        return desc;
      },
    });
    cache.set(target, view);
    return view;
  };
  if (!wrappable(ui)) refuse('(root)');
  return wrapValue(ui, '(root)');
}

export function mountConnect(el, props = {}) {
  const uid = `connect-${++uidSeq}`;
  let p = { ...props };
  // 内部 UI 状态：表单草稿与展开态归组件，连接真相归父层 props。
  const ui = {
    tier: p.tier || 'home', guideStep: Number.isInteger(p.initialGuideStep) ? p.initialGuideStep : 0,
    guideDone: new Set(), manualOpen: false, manageOpen: false,
    addressKind: p.config?.addressKind || null, address: p.config?.address || '',
    token: '', pairCode: '', formErrors: {}, formWarnings: [], formBusy: false, formNote: '',
    dispatchText: '', dispatchBusy: false, dispatchNote: '', dispatchErrorLocal: '',
    needYouBusy: new Set(), copiedKey: '', confirmForget: false, confirmDisconnect: false,
    authToken: '', authBusy: false, authError: '',
  };
  let destroyed = false;
  let copyTimer = null;

  const status = () => (STATUS_META[p.status] ? p.status : 'unconfigured');
  const config = () => p.config || {};
  const kind = () =>
    config().addressKind || ui.addressKind || classifyAddress(config().address) || 'lan';
  const commands = () => ({ ...DEFAULT_INSTALL_COMMANDS, ...(p.installCommands || {}) });
  // 分区渲染助手（R8 收敛）：各分区共用骨架单份，文案/结构逐字不变。

  // ---------------------------------------------------------- 表单字段
  // 统一 C14 mountField（R6：原手拼字段收敛为占位+规格）。分区 HTML
  // 只留 data-field-mount 占位，render 落 DOM 后 syncFields 挂载/更新：
  // 分区未变输入 identity 不动（IME/选区不打断），变区按 ui 草稿重挂。
  // 文案/placeholder/hint/error 与手拼版逐字一致，热区同 prim 规格；
  // token/auth 走 secret 变体（只看刚输入值、10 秒/失焦掩码、粘贴去空格）。
  const fieldHandles = new Map();
  function formContext() {
    const tier = status() === 'unconfigured' ? ui.tier : p.tier === 'cloud' ? 'cloud' : 'home';
    const meta = TIERS.find((t) => t.key === tier) || TIERS[0];
    const kinds = meta.kinds.length ? meta.kinds : ['lan', 'tailscale', 'domain'];
    return { tier, kinds, activeKind: kinds.includes(ui.addressKind) ? ui.addressKind : kinds[0] };
  }
  function fieldSpecs() {
    const { tier, activeKind } = formContext();
    const kindMeta = ADDRESS_KINDS[activeKind];
    const base = { clearable: false, autocomplete: 'off' };
    return {
      pairCode: { ...base, id: `${uid}-pair-code`, focusKey: 'pair-code', label: '粘贴配对内容',
        value: ui.pairCode, placeholder: '把主机显示的配对内容整段粘进来',
        enterKeyHint: 'go', error: ui.formErrors.pairCode || '' },
      address: { ...base, id: `${uid}-address`, focusKey: 'address', label: '主机地址',
        required: true, value: ui.address, inputMode: 'url', enterKeyHint: 'next',
        icon: activeKind === 'domain' ? 'cloud' : activeKind === 'tailscale' ? 'link' : 'wifi',
        placeholder: kindMeta.placeholder, error: ui.formErrors.address || '',
        hint: ui.formErrors.address ? '' : kindMeta.hint },
      token: { ...base, id: `${uid}-token`, focusKey: 'token', secret: true, icon: 'key',
        secretLabel: '连接密码', label: '连接密码（token）', required: tier === 'cloud',
        value: ui.token, enterKeyHint: 'go', error: ui.formErrors.token || '',
        placeholder: config().tokenSaved ? '已保存，留空不改'
          : tier === 'cloud' ? '一键脚本生成的强连接密码' : '主机开了鉴权才需要填',
        hint: ui.formErrors.token ? ''
          : `就是主机给你的连接密码，只存这台手机，不进日志、不进链接。${tier === 'cloud' ? '公网强制鉴权，至少 16 位。' : ''}` },
      authToken: { ...base, focusKey: 'auth-token', secret: true, secretLabel: '连接密码',
        ariaLabel: '新连接密码', value: ui.authToken,
        placeholder: '粘贴新连接密码', error: ui.authError || '' },
    };
  }
  function syncFields() {
    const specs = fieldSpecs();
    for (const mountEl of el.querySelectorAll('[data-field-mount]')) {
      const key = mountEl.dataset.fieldMount;
      if (!specs[key]) continue;
      const { focusKey, ...spec } = specs[key];
      let entry = fieldHandles.get(key);
      if (!entry || entry.mountEl !== mountEl) {
        entry?.handle.destroy(); // 旧占位已被分区重建替换，清掩码定时器
        const handle = mountField(mountEl, spec);
        handle.input.dataset.field = key;
        handle.input.dataset.focusKey = focusKey;
        entry = { mountEl, handle };
        fieldHandles.set(key, entry);
      } else entry.handle.update(spec);
    }
    for (const [key, entry] of fieldHandles) {
      if (!el.contains(entry.mountEl)) { entry.handle.destroy(); fieldHandles.delete(key); }
    }
  }

  // 分区渲染 ctx（R9 真拆）：connect-sections.js 纯函数只读 ctx；
  // p 用 getter 跟随 update 换引用，uid 是本实例身份，ui/p/config
  // 全给只读 Proxy 视图（R11 ui、R12 p/config 补齐：活读转发、
  // 写/删/freeze 抛错，分区改 p.status/config().address 当场显式
  // 失败，纯度不再靠约定），kind/commands/formContext 是读当前
  // p/ui 的闭包——分区不持有状态、不改状态。视图按本体对象身份
  // 缓存：同一 p/config 引用恒同一视图，update 换引用给新视图。
  const viewCache = new WeakMap();
  const readOnlyOf = (obj, label) => {
    let view = viewCache.get(obj);
    if (!view) { view = readOnlyUiView(obj, label); viewCache.set(obj, view); }
    return view;
  };
  const emptyConfig = {};
  const ctx = Object.freeze({
    uid, ui: readOnlyUiView(ui),
    config: () => readOnlyOf(p.config || emptyConfig, 'config'),
    kind, commands, formContext,
    get p() { return readOnlyOf(p, 'p'); },
  });

  // ---------------------------------------------------------- 渲染骨架
  // 分区签名渲染（R3 P2-8）：每区 HTML 串即签名，未变区保留原 DOM 节点
  // （identity/滚动/选区/IME 不动），只有变了的区重建——latencyMs 这类
  // 高频字段只重建 health 区，不再整屏 innerHTML。输入草稿在 ui 里 +
  // 焦点/光标恢复兜底保留（变区内输入框被重建时）。
  const sectionDom = new Map(); // key -> {html, nodes}
  function render() {
    if (destroyed) return;
    const active = el.querySelector(':focus');
    const focusKey = active?.dataset?.focusKey;
    const selStart = active?.selectionStart;
    const selEnd = active?.selectionEnd;

    const st = status();
    const sections = [['header', renderHeader(ctx, st)]];
    if (st === 'degraded') sections.push(['banner', renderDegradedBanner(ctx)]);
    if (st === 'auth-failed') sections.push(['banner', renderAuthBanner(ctx)]);
    // 离线提示只留壳层 modeBar 一处（R2 P1-4），连接屏不再叠横幅。
    if (st === 'unconfigured') sections.push(['body', renderUnconfigured(ctx)]);
    else if (st === 'connecting') sections.push(['body', renderConnecting(ctx)]);
    else sections.push(...renderConnectedLike(st));

    el.classList.add('connect'); // 不覆盖壳层 .screen 类（集成裁决）
    const desired = [];
    const seen = new Set();
    for (const [key, html] of sections) {
      seen.add(key);
      const prev = sectionDom.get(key);
      if (prev && prev.html === html) { desired.push(...prev.nodes); continue; }
      const tmp = document.createElement('div');
      tmp.innerHTML = html;
      const nodes = [...tmp.childNodes];
      sectionDom.set(key, { html, nodes });
      desired.push(...nodes);
    }
    for (const [key, entry] of sectionDom) {
      if (!seen.has(key)) { entry.nodes.forEach(n => n.remove()); sectionDom.delete(key); }
    }
    const current = [...el.childNodes];
    const sameOrder = current.length === desired.length
      && current.every((n, i) => n === desired[i]);
    if (!sameOrder) el.replaceChildren(...desired);
    syncFields();

    if (focusKey) {
      const next = el.querySelector(`[data-focus-key="${focusKey}"]`);
      if (next) {
        next.focus({ preventScroll: true });
        if (selStart != null && next.setSelectionRange) {
          try {
            next.setSelectionRange(selStart, selEnd);
          } catch {
            /* 非文本输入忽略 */
          }
        }
      }
    }
  }

  function renderConnectedLike(st) {
    const parts = [];
    if (st === 'auth-failed') parts.push(['auth-fix', renderAuthFix(ctx)]);
    parts.push(['health', renderHealth(ctx, st)]);
    if (st === 'degraded') parts.push(['diagnostics', renderDiagnostics(ctx, st)]);
    parts.push(['need-you', renderNeedYou(ctx, st)]);
    parts.push(['dispatch', renderDispatch(ctx, st)]);
    parts.push(['tasks', renderTasks(ctx, st)]);
    parts.push(['manage', renderManage(ctx, st)]);
    return parts;
  }


  // ---------------------------------------------------------- 行为
  async function runMaybeAsync(fn, { onError } = {}) {
    try {
      const r = fn?.();
      if (r && typeof r.then === 'function') await r;
      return true;
    } catch (err) {
      onError?.(err instanceof Error ? err.message : String(err || '操作失败'));
      return false;
    }
  }

  async function submitConfig() {
    const { tier, activeKind: addressKind } = formContext();
    const v = validateConfig({ tier, address: ui.address, addressKind,
      token: ui.token, tokenSaved: !!config().tokenSaved });
    ui.formErrors = v.errors;
    ui.formWarnings = v.warnings;
    ui.formNote = '';
    if (!v.ok) {
      render();
      return;
    }
    if (typeof p.onSaveConfig !== 'function') {
      ui.formNote = '保存接口待后端接入，配置还没有写进去。';
      render();
      return;
    }
    ui.formBusy = true;
    render();
    const ok = await runMaybeAsync(
      () => p.onSaveConfig({ tier, address: v.normalized, addressKind: v.kind,
        token: ui.token.trim() || undefined }),
      { onError: (msg) => { ui.formNote = `没连上：${msg}`; } });
    ui.formBusy = false;
    if (ok) {
      ui.token = '';
      ui.formNote = '已保存，正在连接并做健康检查。';
    }
    render();
  }

  const actions = {
    back: () => {
      if (typeof p.onBack === 'function') p.onBack();
      else if (typeof p.onGoto === 'function') p.onGoto('me');
      else location.hash = 'me';
    },
    tier: (btn) => {
      ui.tier = btn.dataset.tier; ui.guideStep = 0;
      ui.formErrors = {}; ui.formWarnings = [];
      p.onTierChange?.(ui.tier); render();
    },
    'guide-step': (btn) => {
      const i = Number(btn.dataset.step);
      ui.guideStep = ui.guideStep === i ? -1 : i;
      render();
    },
    'guide-next': (btn) => {
      const steps = guideSteps(ui.tier, commands());
      ui.guideDone.add(steps[Number(btn.dataset.step)].key);
      ui.guideStep = Number(btn.dataset.step) + 1;
      render();
    },
    'guide-done': (btn) => {
      ui.guideDone.add(btn.dataset.key);
      ui.guideStep = -1;
      ui.manualOpen = false;
      render();
      el.querySelector('[data-field="pairCode"]')?.focus({ preventScroll: false });
    },
    'copy-command': async (btn) => {
      const steps = guideSteps(ui.tier, commands());
      const cmd = steps.find((s) => s.key === btn.dataset.key)?.command || '';
      const ok = await runMaybeAsync(async () => {
        if (typeof p.onCopyCommand === 'function') return p.onCopyCommand(cmd);
        if (!navigator.clipboard?.writeText) throw new Error('当前环境不支持自动复制');
        return navigator.clipboard.writeText(cmd);
      }, { onError: () => { ui.copiedKey = ''; } });
      if (ok) {
        ui.copiedKey = btn.dataset.key;
        clearTimeout(copyTimer);
        copyTimer = setTimeout(() => {
          ui.copiedKey = '';
          render();
        }, 2600);
      }
      render();
    },
    scan: () => {
      void runMaybeAsync(() => p.onScanPair?.(), {
        onError: (msg) => {
          ui.formErrors = { pairCode: `扫码没完成：${msg}` };
          render();
        },
      });
    },
    'pair-code': async () => {
      const code = ui.pairCode.trim();
      const problem = pairCodeProblem(code);
      if (problem) {
        ui.formErrors = { pairCode: problem };
        render();
        return;
      }
      ui.formErrors = {};
      if (typeof p.onPairCode !== 'function') {
        ui.formErrors = { pairCode: '配对接口待后端接入，先用下面的手动填写。' };
        render();
        return;
      }
      await runMaybeAsync(() => p.onPairCode(code),
        { onError: (msg) => { ui.formErrors = { pairCode: `配对没成：${msg}` }; } });
      render();
    },
    'manual-toggle': () => { ui.manualOpen = !ui.manualOpen; render(); },
    'manage-toggle': () => { ui.manageOpen = !ui.manageOpen; render(); },
    kind: (btn) => {
      ui.addressKind = btn.dataset.kind;
      ui.formErrors = {};
      render();
      el.querySelector('[data-focus-key="address"]')?.focus({ preventScroll: true });
    },
    'cancel-connect': () => void runMaybeAsync(() => p.onCancelConnect?.()),
    retry: () => void runMaybeAsync(() => (p.onRetry || p.onTestConnection)?.()),
    test: () => void runMaybeAsync(() => p.onTestConnection?.()),
    'auth-save': async () => {
      const token = ui.authToken.trim();
      if (!token) {
        ui.authError = '先把新连接密码填进来';
        render();
        return;
      }
      if ((p.tier === 'cloud' || kind() === 'domain') && token.length < 16) {
        ui.authError = '公网连接密码至少 16 位，建议用主机新生成的';
        render();
        return;
      }
      ui.authBusy = true;
      ui.authError = '';
      render();
      const ok = await runMaybeAsync(
        () => p.onSaveConfig?.({ tier: p.tier || 'home', address: config().address,
          addressKind: kind(), token }),
        { onError: (msg) => { ui.authError = `还是没通过：${msg}`; } });
      ui.authBusy = false;
      if (ok) ui.authToken = '';
      render();
    },
    example: (btn) => {
      ui.dispatchText = btn.dataset.text || '';
      ui.dispatchNote = '';
      render();
      el.querySelector('[data-focus-key="dispatch"]')?.focus({ preventScroll: true });
    },
    dispatch: async () => {
      const text = ui.dispatchText.trim();
      if (!text || ui.dispatchBusy || typeof p.onDispatch !== 'function') return;
      ui.dispatchBusy = true;
      ui.dispatchNote = '';
      ui.dispatchErrorLocal = '';
      render();
      const ok = await runMaybeAsync(() => p.onDispatch(text),
        { onError: (msg) => { ui.dispatchErrorLocal = `没派出去：${msg}`; } });
      ui.dispatchBusy = false;
      if (ok) {
        ui.dispatchText = '';
        ui.dispatchNote = '已派给主机，进度在下方任务卡片里，前台照常聊天。';
      }
      render();
    },
    'need-approve': (btn) => void needYouAction(btn.dataset.id, 'approve'),
    'need-reject': (btn) => void needYouAction(btn.dataset.id, 'reject'),
    'task-open': (btn) => p.onTaskOpen?.(btn.dataset.id),
    disconnect: () => { ui.confirmDisconnect = true; ui.confirmForget = false; render(); },
    forget: () => { ui.confirmForget = true; ui.confirmDisconnect = false; render(); },
    'confirm-cancel': () => { ui.confirmDisconnect = false; ui.confirmForget = false; render(); },
    'disconnect-yes': async () => {
      ui.confirmDisconnect = false;
      await runMaybeAsync(() => p.onDisconnect?.());
      render();
    },
    'forget-yes': async () => {
      ui.confirmForget = false;
      await runMaybeAsync(() => p.onForgetHost?.());
      render();
    },
  };

  async function needYouAction(id, action) {
    if (ui.needYouBusy.has(id) || typeof p.onNeedYouAction !== 'function') return;
    ui.needYouBusy.add(id);
    render();
    await runMaybeAsync(() => p.onNeedYouAction(id, action));
    ui.needYouBusy.delete(id);
    render();
  }

  function onClick(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn || btn.disabled || !el.contains(btn)) return;
    actions[btn.dataset.act]?.(btn, e);
  }
  function onInput(e) {
    const field = e.target.dataset?.field;
    if (!field || !(field in ui)) return;
    ui[field] = e.target.value;
    if (field === 'address' || field === 'token') {
      // 输入时只清对应错误，不全量重渲染打断输入法；形态自动识别在失焦时做。
      if (ui.formErrors[field]) {
        delete ui.formErrors[field];
        render();
      }
    } else if (field === 'pairCode') {
      const btn = el.querySelector('[data-act="pair-code"]');
      if (btn) btn.disabled = !ui.pairCode.trim();
    } else if (field === 'dispatchText') {
      const count = el.querySelector('.connect__count');
      if (count) count.textContent = `${ui.dispatchText.length}/2000`;
      const send = el.querySelector('[data-act="dispatch"]');
      if (send) send.disabled = !(status() === 'connected' && ui.dispatchText.trim());
    }
  }
  function onChange(e) {
    if (e.target.dataset?.field === 'address') {
      const detected = classifyAddress(ui.address);
      const tier = status() === 'unconfigured' ? ui.tier : p.tier;
      const kinds = TIERS.find((t) => t.key === tier)?.kinds || [];
      if (detected && kinds.includes(detected) && detected !== ui.addressKind) {
        ui.addressKind = detected;
        render();
      }
    }
  }
  function onSubmit(e) {
    if (e.target.dataset?.form === 'config') {
      e.preventDefault();
      void submitConfig();
    }
  }
  function onKeydown(e) {
    // 档位/形态 radiogroup 方向键
    const radio = e.target.closest?.('[role="radio"]');
    if (radio && ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key)) {
      const group = [...radio.parentElement.querySelectorAll('[role="radio"]')];
      const idx = group.indexOf(radio);
      const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
      const next = group[(idx + dir + group.length) % group.length];
      e.preventDefault();
      next.focus();
      next.click();
      return;
    }
    if (e.target.dataset?.field === 'pairCode' && e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      void actions['pair-code']();
    }
    // 派单框 Cmd/Ctrl+Enter 发送，普通 Enter 换行（长任务描述常多行）
    if (
      e.target.dataset?.field === 'dispatchText' &&
      e.key === 'Enter' &&
      (e.metaKey || e.ctrlKey) &&
      !e.isComposing
    ) {
      e.preventDefault();
      void actions.dispatch();
    }
  }

  el.addEventListener('click', onClick);
  el.addEventListener('input', onInput);
  el.addEventListener('change', onChange);
  el.addEventListener('submit', onSubmit);
  el.addEventListener('keydown', onKeydown);
  render();

  return {
    update(next = {}) {
      const prevAddress = p.config?.address;
      const prev = p;
      p = { ...p, ...next };
      // 浅比较早退：数据面（去函数）与回调引用都没变就不全量 innerHTML 重建。
      const sig = (x) => JSON.stringify(x, (k, v) => (typeof v === 'function' ? undefined : v));
      const sameCallbacks = Object.keys({ ...prev, ...p })
        .every((k) => typeof prev[k] !== 'function' && typeof p[k] !== 'function'
          || prev[k] === p[k]);
      const addressSyncNeeded = next.config?.address
        && next.config.address !== prevAddress && ui.address === (prevAddress || '');
      if (sig(p) === sig(prev) && sameCallbacks && !addressSyncNeeded) return;
      if (next.tier && status() === 'unconfigured') ui.tier = next.tier;
      // 父层地址变化且用户没在编辑草稿时同步表单，避免覆盖正在打的字
      if (
        next.config?.address &&
        next.config.address !== prevAddress &&
        ui.address === (prevAddress || '')
      ) {
        ui.address = next.config.address;
        ui.addressKind = next.config.addressKind || ui.addressKind;
      }
      render();
    },
    destroy() {
      destroyed = true;
      clearTimeout(copyTimer);
      el.removeEventListener('click', onClick);
      el.removeEventListener('input', onInput);
      el.removeEventListener('change', onChange);
      el.removeEventListener('submit', onSubmit);
      el.removeEventListener('keydown', onKeydown);
      for (const entry of fieldHandles.values()) entry.handle.destroy();
      fieldHandles.clear();
      sectionDom.clear();
      el.innerHTML = '';
      el.classList.remove('connect');
    },
  };
}
