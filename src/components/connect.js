// C15 连接中心 — 连接 super-agent 后端（一等功能，用户拍板为核心卖点）。
// 契约：docs/frontend-components-contract.md（双主题 token §2.5 / 组件形态 §2.3 /
// 红线：无真数据源优雅缺席或明说未接入，禁止假卡、假开关、假进度）+
// docs/capability-roadmap-muse-benchmark.md「部署三档」。
//
// 部署三档（引导/配置/诊断文案全部按档位分流）：
// 一档 home 家里电脑/NAS/迷你主机，零新增成本；局域网直连，出门 Tailscale。
// 二档 cloud 自购云服务器常开，月租量级明说；域名 + HTTPS + 强 token。
// 三档 app 只用 App，零部署；独立助理层完整可用，随时升级一/二档。
// 连接配置支持局域网 / Tailscale / 域名三种地址形态（addressKind）。
//
// docs/connect-contract.md（后端 M9 connect 模块）尚未落地，
// 本组件按状态机设计、纯 props 向下 / 回调向上，不直连后端、不写 localStorage：
// status: 'unconfigured' | 'connecting' | 'connected' | 'degraded' | 'auth-failed'
// props: {
// theme?, assistantName?,
// status, tier: 'home'|'cloud'|'app'|null,
// config: { address, addressKind, tokenSaved, hostName, fingerprint},
// health: { latencyMs, version, lastCheckedAt, lastSeenAt,
// checks: [{key,label,state:'ok'|'warn'|'fail'|'pending',detail}]},
// connectPhase: 'resolve'|'connect'|'auth'|'health'（connecting 时）,
// tasks: [{id,title,botName,status:'queued'|'running'|'need-you'|'done'|'failed',
// stage, progress(0-100|null), updatedAt}],
// needYou: [{id,title,detail,kind,at}],
// online, dispatching, dispatchError, error（连接层错误文案）,
// installCommands: {home, cloud}（一键脚本命令，M9 发布后注入覆盖默认值）,
// initialGuideStep?,
// onTierChange(tier), onScanPair(), onPairCode(code), onBack?(), onGoto?(route),
// scanAvailable?（扫码桥真接入时才传 true 点亮扫码钮；缺省置灰明说未接入。
// 只注入 onScanPair 不点亮——避免必然报错的 handler 把死路做成可点按钮，
// 手动配对（粘贴配对内容/填地址）是现在的主路径）,
// onSaveConfig({tier,address,addressKind,token}) token 为 undefined = 保持已存,
// onTestConnection(), onCancelConnect(), onRetry(), onDisconnect(), onForgetHost(),
// onDispatch(text), onNeedYouAction(id,'approve'|'reject'|'open'), onTaskOpen(id),
// onCopyCommand(text)（缺省走 navigator.clipboard，失败显式提示）,
//}
// 回调可返回 Promise：组件负责 busy/防重复/错误显式呈现，状态真相仍归父层 store。
// 已知真实端点（api.js 注释，2026-12-21 核实）：GET /api/tasks、/api/tasks/pending、
// Bearer admin token；配对二维码携带形态与指纹（路线图口径）。
// 安全：已保存 token 永不回填 DOM；新 token 只经回调上交，不进文案/日志/URL。

import { esc, icon, badge, spinner } from './primitives.js';

// C14 图标注册表暂缺的连接域图标（建议 C14 收编后删本地表）：
// qr / server / cloud / smartphone / link / zap / monitor / key。
const EXTRA_ICONS = {
  qr: '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><rect x="7.5" y="7.5" width="3.5" height="3.5" rx="0.8"/><rect x="13.5" y="7.5" width="3.5" height="3.5" rx="0.8"/><rect x="7.5" y="13.5" width="3.5" height="3.5" rx="0.8"/><path d="M13.5 13.5h3.5v3.5h-3.5z"/>',
  server:
    '<rect x="3.5" y="4" width="17" height="7" rx="2"/><rect x="3.5" y="13" width="17" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
  cloud: '<path d="M7 18.5h10.5a4 4 0 0 0.8-7.9A5.5 5.5 0 0 0 7.6 8.7 4.2 4.2 0 0 0 7 18.5Z"/>',
  smartphone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  link: '<path d="M10.5 13.5a4.2 4.2 0 0 0 6 0l3-3a4.24 4.24 0 1 0-6-6l-1.7 1.7"/><path d="M13.5 10.5a4.2 4.2 0 0 0-6 0l-3 3a4.24 4.24 0 1 0 6 6l1.7-1.7"/>',
  zap: '<path d="M13 2.5 4.5 13.5H11L9.5 21.5 18 10.5h-6.5Z"/>',
  monitor: '<rect x="3" y="4" width="18" height="12.5" rx="2"/><path d="M9 20.5h6M12 16.5v4"/>',
  key: '<circle cx="8" cy="15.5" r="4.5"/><path d="m11.2 12.3 8.3-8.3M16.5 7.5l3 3M13.8 10.2l2.2 2.2"/>',
};

function xicon(name, size = 20) {
  if (EXTRA_ICONS[name]) {
    return `<svg class="prim-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${EXTRA_ICONS[name]}</svg>`;
  }
  return icon(name, { size });
}

// ------------------------------------------------------------------ 档位元数据
export const TIERS = [
  {
    key: 'home',
    icon: 'monitor',
    name: '一档 · 家里部署',
    cost: '零新增成本',
    costDetail: '现有电脑 / NAS / 迷你主机，只花电费',
    fit: '大多数人，先在家里用',
    connect: '局域网直连 · 出门 Tailscale',
    kinds: ['lan', 'tailscale'],
  },
  {
    key: 'cloud',
    icon: 'cloud',
    name: '二档 · 自购云服务器',
    cost: '几十元/月起',
    costDetail: '轻量云月租量级，按配置流量浮动',
    fit: '要 24 小时常开、家里无常开设备',
    connect: '域名 + HTTPS + 强 token',
    kinds: ['domain'],
  },
  {
    key: 'app',
    icon: 'smartphone',
    name: '三档 · 只用 App',
    cost: '零部署 · 零成本',
    costDetail: '独立助理开箱即用，随时升级',
    fit: '先体验助理，不急着折腾',
    connect: '无需连接',
    kinds: [],
  },
];

export const ADDRESS_KINDS = {
  lan: {
    label: '局域网',
    placeholder: 'http://192.168.1.20:8765',
    hint: '手机和主机连同一个 Wi-Fi 时用这个；地址在主机配对页能看到。',
  },
  tailscale: {
    label: 'Tailscale',
    placeholder: 'http://100.86.12.34:8765',
    hint: '出门在外用这个：手机和主机都登录同一个 Tailscale，免费档够用。',
  },
  domain: {
    label: '域名',
    placeholder: 'https://agent.example.com',
    hint: '云服务器用域名 + HTTPS；公网只走加密连接，token 必须够强。',
  },
};

const STATUS_META = {
  unconfigured: { label: '未连接主机', tone: 'neutral' },
  connecting: { label: '连接中', tone: 'accent' },
  connected: { label: '已连接', tone: 'ok' },
  degraded: { label: '主机暂时连不上', tone: 'warn' },
  'auth-failed': { label: '鉴权没通过', tone: 'danger' },
};

// 一键脚本默认值 = 接口假设占位，M9 发布后由 props.installCommands 覆盖。
const DEFAULT_INSTALL_COMMANDS = {
  home: 'curl -fsSL https://get.super-agent.dev/install.sh | sh\nsuper-agent pair --lan',
  cloud:
    'curl -fsSL https://get.super-agent.dev/install.sh | sh\nsuper-agent pair --domain agent.example.com',
};

// 分步引导（检测 → 一键脚本 → 粘贴配对/手动填 → 健康检查），文案按档位分流。
function guideSteps(tier, commands) {
  if (tier === 'cloud') {
    return [
      {
        key: 'detect',
        title: '先备好一台云服务器',
        body: '轻量云服务器就够跑（几十元/月起，按配置与流量浮动）。还要一个域名指向它——没有域名先别开公网端口，裸 IP + 明文不安全。',
        bullets: [
          '系统选主流 Linux（Ubuntu / Debian）',
          '域名解析到服务器，准备签 HTTPS 证书',
          '安全组只开 443，SSH 记得改强口令或密钥',
        ],
      },
      {
        key: 'install',
        title: '在服务器上跑一键脚本',
        body: 'SSH 登录服务器后粘贴运行。脚本会装好 super-agent、签好 HTTPS 证书、生成强 token，并显示可复制的配对内容。token 只在服务器和这台手机里，别发到聊天软件。',
        command: commands.cloud,
      },
      {
        key: 'pair',
        title: '粘贴配对内容配对',
        body: '把服务器终端里配对二维码的完整内容复制下来，粘到下方「粘贴配对内容」里，地址与主机指纹会一起核对，对不上当场拦下。也可以直接手动填地址和 token。',
      },
      {
        key: 'health',
        title: '健康检查',
        body: '配对后自动检查域名、证书、鉴权和延迟，全绿才算连上。之后 24 小时常开，晨报和长任务都不用等你回家开机。',
      },
    ];
  }
  return [
    {
      key: 'detect',
      title: '先看看家里有什么能常开',
      body: '一台不关机的电脑、NAS 或迷你主机都行（Windows / macOS / Linux）。手机和它连同一个 Wi-Fi 就能直连；想出门也连，再给两边都装 Tailscale（免费档够用）。',
      bullets: [
        '主机别设自动睡眠，或设成唤醒可用',
        '局域网地址建议在路由器里固定下来',
        '出门远程：手机与主机同一 Tailscale 账号',
      ],
    },
    {
      key: 'install',
      title: '在主机上跑一键脚本',
      body: '在主机终端粘贴运行。脚本会装好 super-agent 并显示配对内容（二维码和可复制文本），顺便把局域网与 Tailscale 两种地址都准备好。',
      command: commands.home,
    },
    {
      key: 'pair',
      title: '配对这台手机',
      body: '把主机屏幕上配对二维码的完整内容复制下来，粘到下方配对框里，地址、token 和主机指纹一次核对。也可以直接手动填地址和 token，不用等扫码。',
    },
    {
      key: 'health',
      title: '健康检查',
      body: '配对后自动测连通、鉴权和延迟，全绿才算连上。家里断网或主机睡了，App 会切回独立助理模式，记忆和待办照常。',
    },
  ];
}

// 按地址形态的诊断清单（断连/鉴权失败时呈现，不给假修复按钮）。
function diagnosticsFor(kind, status) {
  if (status === 'auth-failed') {
    return [
      'token 可能被主机轮换过：在主机配对页重新生成配对内容，或把新 token 填到下面',
      '确认填的是 admin token，不是模型 API Key',
      kind === 'domain'
        ? '域名档强制鉴权：服务器重装后 token 会变，旧的作废'
        : '主机若关了鉴权，清空 token 也能连——但只建议在自家局域网',
    ];
  }
  if (kind === 'tailscale') {
    return [
      '打开 Tailscale，看主机是不是在线（灰了就是主机睡了或断网）',
      '手机 Tailscale 是否还连着，换网络后有时要手动重连',
      '主机地址变了？Tailscale 地址一般不变，变了就重新配对',
    ];
  }
  if (kind === 'domain') {
    return [
      '域名解析还在吗，服务器是不是欠费停机了',
      'HTTPS 证书过期会直接拦下连接，去服务器上续签',
      '安全组 / 防火墙的 443 还开着吗',
    ];
  }
  return [
    '手机和主机还在同一个 Wi-Fi 吗（访客网络、5G 切换都会断）',
    '主机是不是睡了或关机了，super-agent 还在跑吗',
    '路由器重启后主机地址可能变了，固定 IP 或重新配对',
  ];
}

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
    errors.address = '域名走公网必须用 https，明文会把 token 暴露在路上';
  }
  if (tier === 'cloud' && kind && kind !== 'domain') {
    errors.address = '二档云服务器要用域名 + HTTPS，局域网 / Tailscale 地址填一档';
  }
  if (tier === 'home' && kind === 'domain') {
    warnings.push('一档一般用局域网 / Tailscale 地址；域名地址也可以，但确认它真是你家主机');
  }

  const tokenText = String(token ?? '').trim();
  if (tier === 'cloud' && !tokenText && !tokenSaved) {
    errors.token = '云服务器强制鉴权：填一键脚本生成的强 token';
  } else if (tokenText && tokenText.length < 16) {
    if (tier === 'cloud' || kind === 'domain')
      errors.token = '公网 token 太短，至少 16 位，建议直接用脚本生成的';
    else warnings.push('token 偏短，自家局域网问题不大，出门远程前建议换长的');
  }
  if (!tokenText && !tokenSaved && tier === 'home') {
    warnings.push('没填 token：主机若开了鉴权会连不上，配对内容里一般会带上');
  }

  let normalized = null;
  if (url && !errors.address) {
    const scheme = kind === 'domain' ? 'https:' : url.protocol;
    normalized = `${scheme}//${url.host}${url.pathname === '/' ? '' : url.pathname.replace(/\/$/, '')}`;
  }
  return { ok: Object.keys(errors).length === 0, errors, warnings, normalized, kind };
}

// ------------------------------------------------------------------ 小工具
function fmtWhen(ts, now = Date.now()) {
  const t = typeof ts === 'number' ? ts : Date.parse(ts ?? '');
  if (!Number.isFinite(t)) return null;
  const diff = now - t;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  const d = new Date(t);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return d.toDateString() === new Date(now).toDateString()
    ? `今天 ${hm}`
    : `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

function latencyLabel(ms) {
  if (!Number.isFinite(ms)) return null;
  if (ms < 30) return '同网段量级，很跟手';
  if (ms < 120) return '远程也跟手';
  if (ms < 400) return '能用，大文件会慢一点';
  return '偏慢，查查网络或服务器负载';
}

const TASK_META = {
  queued: { label: '排队中', tone: 'neutral', icon: 'clock' },
  running: { label: '进行中', tone: 'accent', icon: 'activity' },
  'need-you': { label: '需要你', tone: 'warn', icon: 'bell' },
  done: { label: '已完成', tone: 'ok', icon: 'check-circle' },
  failed: { label: '失败了', tone: 'danger', icon: 'x-circle' },
};

const CONNECT_PHASES = [
  {
    key: 'resolve',
    label: '找到主机',
    hint: { lan: '在局域网里找它', tailscale: '经 Tailscale 找它', domain: '解析域名' },
  },
  {
    key: 'connect',
    label: '建立连接',
    hint: { lan: '同一 Wi-Fi 直连', tailscale: 'WireGuard 加密通道', domain: 'HTTPS 加密连接' },
  },
  {
    key: 'auth',
    label: '鉴权',
    hint: { lan: '核对 token', tailscale: '核对 token', domain: '核对强 token' },
  },
  {
    key: 'health',
    label: '健康检查',
    hint: {
      lan: '版本、延迟、任务接口',
      tailscale: '版本、延迟、任务接口',
      domain: '证书、版本、延迟',
    },
  },
];

const DISPATCH_EXAMPLES = ['把这个仓库的 CI 修绿', '整理桌面文件并汇报', '查一下明天的日程冲突'];

let uidSeq = 0;

export function mountConnect(el, props = {}) {
  const uid = `connect-${++uidSeq}`;
  let p = { ...props };
  // 内部 UI 状态：表单草稿与展开态归组件，连接真相归父层 props。
  const ui = {
    tier: p.tier || 'home',
    guideStep: Number.isInteger(p.initialGuideStep) ? p.initialGuideStep : 0,
    guideDone: new Set(),
    manualOpen: false,
    manageOpen: false,
    addressKind: p.config?.addressKind || null,
    address: p.config?.address || '',
    token: '',
    showToken: false,
    pairCode: '',
    formErrors: {},
    formWarnings: [],
    formBusy: false,
    formNote: '',
    dispatchText: '',
    dispatchBusy: false,
    dispatchNote: '',
    dispatchErrorLocal: '',
    needYouBusy: new Set(),
    copiedKey: '',
    confirmForget: false,
    confirmDisconnect: false,
    authToken: '',
    authBusy: false,
    authError: '',
  };
  let destroyed = false;
  let copyTimer = null;

  const status = () => (STATUS_META[p.status] ? p.status : 'unconfigured');
  const config = () => p.config || {};
  const kind = () =>
    config().addressKind || ui.addressKind || classifyAddress(config().address) || 'lan';
  const commands = () => ({ ...DEFAULT_INSTALL_COMMANDS, ...(p.installCommands || {}) });

  // ---------------------------------------------------------- 渲染骨架
  // 全量重渲染 + 输入草稿在 ui 里 + 焦点/光标恢复：进度推送 update() 不打断打字。
  function render() {
    if (destroyed) return;
    const active = el.querySelector(':focus');
    const focusKey = active?.dataset?.focusKey;
    const selStart = active?.selectionStart;
    const selEnd = active?.selectionEnd;

    const st = status();
    const parts = [renderHeader(st)];
    if (st === 'degraded') parts.push(renderDegradedBanner());
    if (st === 'auth-failed') parts.push(renderAuthBanner());
    if (p.online === false && st !== 'unconfigured') parts.push(renderOfflineNote());
    if (st === 'unconfigured') parts.push(renderUnconfigured());
    else if (st === 'connecting') parts.push(renderConnecting());
    else parts.push(renderConnectedLike(st));

    el.classList.add('connect'); // 不覆盖壳层 .screen 类（集成裁决）
    el.innerHTML = parts.join('');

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

  function renderHeader(st) {
    const meta = STATUS_META[st];
    const host = config().hostName;
    const sub = {
      unconfigured: '手机是随身助理，你自己的机器是肌肉',
      connecting: host ? `正在连 ${host}` : '正在连你的主机',
      connected: host ? `${host} 在线，重活可以派给它` : '主机在线，重活可以派给它',
      degraded: '独立助理模式照常，主机回来自动接上',
      'auth-failed': '主机在，但它不认这台手机了',
    }[st];
    return `<button type="button" class="connect__back" data-act="back"
        aria-label="返回上一页">${xicon('chevron-right', 18)}<span>返回</span></button>
    <header class="connect__head">
      <div class="connect__head-text">
        <h2 class="connect__title">连接中心</h2>
        <p class="connect__sub">${esc(sub)}</p>
      </div>
      <span class="connect__status connect__status--${meta.tone}" role="status">
        <span class="connect__status-dot" aria-hidden="true"></span>${esc(meta.label)}
      </span>
    </header>`;
  }

  function renderOfflineNote() {
    return `<p class="connect__offline">${xicon('wifi-off', 16)}<span>手机现在没网：本地记忆、聊天记录和待办照常，主机相关功能等有网再说。</span></p>`;
  }

  // ---------------------------------------------------------- 未配置：三档分流
  function renderUnconfigured() {
    const tier = ui.tier;
    return `
    <section class="connect__hero" aria-label="为什么连接主机">
      <div class="connect__hero-visual" aria-hidden="true">
        <span class="connect__hero-node connect__hero-node--phone">${xicon('smartphone', 26)}</span>
        <span class="connect__hero-link"><i></i><i></i><i></i></span>
        <span class="connect__hero-node connect__hero-node--host">${xicon('server', 26)}</span>
      </div>
      <h3 class="connect__hero-title">连上你的 super-agent，助理长出肌肉</h3>
      <p class="connect__hero-body">不连主机，${esc(p.assistantName || '小桃')}也是完整的个人助理：记忆、聊天、待办都在手机里。连上你自己部署的主机，多子代理并行、长任务、真浏览器、完整开发链路一起解锁。</p>
      <ul class="connect__unlock">
        <li>${xicon('zap', 15)}重活派单，进度回 App</li>
        <li>${xicon('database', 15)}记忆加密同步到主机</li>
        <li>${xicon('clock', 15)}24 小时监工与晨报</li>
        <li>${xicon('shield', 15)}数据在你自己机器上</li>
      </ul>
    </section>

    <section aria-labelledby="${uid}-tier-h">
      <div class="connect__sec-head">
        <h3 id="${uid}-tier-h" class="connect__sec-title">选一档开始</h3>
        <span class="connect__sec-note">没有功能墙绑架</span>
      </div>
      <div class="connect__tiers" role="radiogroup" aria-label="部署档位">
        ${TIERS.map(
          (t) => `
        <button type="button" role="radio" aria-checked="${tier === t.key}"
          class="connect__tier${tier === t.key ? ' is-on' : ''}" data-act="tier" data-tier="${t.key}">
          <span class="connect__tier-ic">${xicon(t.icon, 22)}</span>
          <span class="connect__tier-main">
            <span class="connect__tier-name">${esc(t.name)}${t.key === 'home' ? badge({ text: '推荐', tone: 'accent', className: 'connect__tier-badge' }) : ''}</span>
            <span class="connect__tier-fit">${esc(t.fit)}</span>
            <span class="connect__tier-meta">${esc(t.connect)}</span>
          </span>
          <span class="connect__tier-cost"><b>${esc(t.cost)}</b><small>${esc(t.costDetail)}</small></span>
          <span class="connect__tier-radio" aria-hidden="true"></span>
        </button>`,
        ).join('')}
      </div>
    </section>
    ${tier === 'app' ? renderAppOnly() : renderGuide(tier) + renderPairing(tier)}
    <p class="connect__privacy">${xicon('lock', 14)}<span>记忆库默认不出手机；token 只存这台手机，配对指纹对不上会当场拦下。连接是增强，不是使用前提。</span></p>`;
  }

  function renderAppOnly() {
    return `<section class="connect__card connect__app-only" aria-label="只用 App">
      <h3 class="connect__card-title">${xicon('heart', 18)}现在这样就很好</h3>
      <p class="connect__card-body">独立助理层完整可用：本地记忆引擎、BYOK 聊天、待办与提醒、轻工具都在手机上，飞行模式也不耽误。等你想让它干重活了，再回来选一档或二档，记忆会加密同步过去，不用从头来。</p>
      <ul class="connect__check-list">
        <li>${xicon('check', 15)}记得住、查得准、能纠错，记忆不出手机</li>
        <li>${xicon('check', 15)}聊天带本地召回，人格与主题照常</li>
        <li>${xicon('check', 15)}之后升级连接，不丢任何数据</li>
      </ul>
      <div class="connect__row-actions">
        <button type="button" class="prim-btn prim-btn--soft" data-act="tier" data-tier="home">${xicon('monitor', 17)}<span>看看家里部署</span></button>
        <button type="button" class="prim-btn prim-btn--ghost" data-act="tier" data-tier="cloud">${xicon('cloud', 17)}<span>看看云服务器</span></button>
      </div>
    </section>`;
  }

  function renderGuide(tier) {
    const steps = guideSteps(tier, commands());
    return `<section aria-labelledby="${uid}-guide-h">
      <div class="connect__sec-head">
        <h3 id="${uid}-guide-h" class="connect__sec-title">部署引导</h3>
        <span class="connect__sec-note">${tier === 'cloud' ? '域名 + HTTPS，别裸奔' : '家里有常开设备就能开'}</span>
      </div>
      <ol class="connect__steps">
        ${steps
          .map((s, i) => {
            const open = ui.guideStep === i;
            const done = ui.guideDone.has(s.key);
            return `<li class="connect__step${open ? ' is-open' : ''}${done ? ' is-done' : ''}">
            <button type="button" class="connect__step-head" data-act="guide-step" data-step="${i}"
              aria-expanded="${open}" aria-controls="${uid}-step-${s.key}">
              <span class="connect__step-no" aria-hidden="true">${done ? xicon('check', 15) : i + 1}</span>
              <span class="connect__step-title">${esc(s.title)}</span>
              <span class="connect__step-chev" aria-hidden="true">${xicon('chevron-down', 18)}</span>
            </button>
            ${
              open
                ? `<div class="connect__step-body" id="${uid}-step-${s.key}">
              <p>${esc(s.body)}</p>
              ${s.bullets ? `<ul class="connect__check-list">${s.bullets.map((b) => `<li>${xicon('check', 15)}${esc(b)}</li>`).join('')}</ul>` : ''}
              ${
                s.command
                  ? `<div class="connect__command">
                  <code>${esc(s.command).replaceAll('/', '/<wbr>')}</code>
                  <button type="button" class="prim-btn prim-btn--icon connect__command-copy"
                    data-act="copy-command" data-key="${s.key}" aria-label="复制一键脚本命令">
                    ${xicon(ui.copiedKey === s.key ? 'check' : 'copy', 17)}
                  </button>
                </div>
                <p class="connect__command-note" role="status">${ui.copiedKey === s.key ? '已复制，去主机终端粘贴运行' : '在主机终端粘贴运行，跑完会显示可复制的配对内容'}</p>`
                  : ''
              }
              <div class="connect__step-actions">
                ${
                  i < steps.length - 1
                    ? `<button type="button" class="prim-btn prim-btn--soft" data-act="guide-next" data-step="${i}">这步好了，下一步${xicon('chevron-right', 16)}</button>`
                    : `<button type="button" class="prim-btn prim-btn--soft" data-act="guide-done" data-key="${s.key}">知道了，去配对</button>`
                }
              </div>
            </div>`
                : ''
            }
          </li>`;
          })
          .join('')}
      </ol>
    </section>`;
  }

  // ---------------------------------------------------------- 配对与手动配置
  function renderPairing(tier) {
    // 主路径 = 粘贴配对内容 / 手动填地址（现在就能走通）；
    // 扫码依赖真机相机桥，未接入时绝不做主 CTA（R1 P1 死路主按钮）。
    const scanReady = p.scanAvailable === true && typeof p.onScanPair === 'function';
    return `<section class="connect__card connect__pair" aria-labelledby="${uid}-pair-h">
      <h3 id="${uid}-pair-h" class="connect__card-title">${xicon('link', 18)}配对这台手机</h3>
      <p class="connect__card-body">这里是连接主机的唯一入口（设置里只看状态，不用两边填）。主机跑完一键脚本后，把它显示的配对内容整段复制下来粘到下面，地址、token 和主机指纹一次核对；也可以直接手动填地址和 token。</p>
      <div class="connect__pair-code">
        <label class="prim-field__label" for="${uid}-pair-code">粘贴配对内容</label>
        <div class="connect__inline-field">
          <span class="prim-field__box connect__inline-box">
            <input class="prim-field__input" id="${uid}-pair-code" data-focus-key="pair-code"
              data-field="pairCode" value="${esc(ui.pairCode)}" placeholder="把主机显示的配对内容整段粘进来"
              autocomplete="off" spellcheck="false" enterkeyhint="go">
          </span>
          <button type="button" class="prim-btn prim-btn--primary" data-act="pair-code"
            ${ui.pairCode.trim() ? '' : 'disabled'}>用配对内容连接</button>
        </div>
        ${ui.formErrors.pairCode ? `<p class="prim-field__err" role="alert">${xicon('alert-triangle', 15)}<span>${esc(ui.formErrors.pairCode)}</span></p>` : ''}
      </div>
      <button type="button" class="connect__manual-toggle" data-act="manual-toggle"
        aria-expanded="${ui.manualOpen}" aria-controls="${uid}-manual">
        ${xicon('sliders', 16)}<span>手动填地址和 token</span>
        <span class="connect__step-chev" aria-hidden="true">${xicon('chevron-down', 17)}</span>
      </button>
      ${ui.manualOpen ? `<div id="${uid}-manual">${renderConfigForm(tier)}</div>` : ''}
      <button type="button" class="prim-btn prim-btn--ghost prim-btn--block connect__scan"
        data-act="scan" ${scanReady ? '' : 'disabled aria-describedby="' + uid + '-scan-note"'}>
        ${xicon('qr', 18)}<span>扫码配对${scanReady ? '' : '（还没接入）'}</span>
      </button>
      ${scanReady ? '' : `<p class="connect__note" id="${uid}-scan-note">扫码需要真机相机桥，当前还没接入，所以置灰；上面的粘贴配对和手动填写现在就能用。</p>`}
    </section>`;
  }

  function renderConfigForm(tier) {
    const meta = TIERS.find((t) => t.key === tier) || TIERS[0];
    const kinds = meta.kinds.length ? meta.kinds : ['lan', 'tailscale', 'domain'];
    const activeKind = kinds.includes(ui.addressKind) ? ui.addressKind : kinds[0];
    const kindMeta = ADDRESS_KINDS[activeKind];
    const tokenSaved = !!config().tokenSaved;
    return `<form class="connect__form" data-form="config" novalidate>
      <div class="connect__kind-seg" role="radiogroup" aria-label="地址形态">
        ${kinds
          .map(
            (k) => `<button type="button" role="radio" aria-checked="${activeKind === k}"
          class="connect__kind${activeKind === k ? ' is-on' : ''}" data-act="kind" data-kind="${k}">
          ${esc(ADDRESS_KINDS[k].label)}</button>`,
          )
          .join('')}
      </div>
      <div class="prim-field${ui.formErrors.address ? ' is-error' : ''}">
        <label class="prim-field__label" for="${uid}-address">主机地址<span class="prim-field__req" aria-hidden="true">*</span></label>
        <span class="prim-field__box">
          <span class="prim-field__ic">${xicon(activeKind === 'domain' ? 'cloud' : activeKind === 'tailscale' ? 'link' : 'wifi', 18)}</span>
          <input class="prim-field__input" id="${uid}-address" data-focus-key="address" data-field="address"
            value="${esc(ui.address)}" placeholder="${esc(kindMeta.placeholder)}"
            inputmode="url" autocomplete="off" spellcheck="false" enterkeyhint="next"
            aria-invalid="${!!ui.formErrors.address}"
            ${ui.formErrors.address ? `aria-describedby="${uid}-address-err"` : `aria-describedby="${uid}-address-hint"`}>
        </span>
        ${
          ui.formErrors.address
            ? `<p class="prim-field__err" id="${uid}-address-err" role="alert">${xicon('alert-triangle', 15)}<span>${esc(ui.formErrors.address)}</span></p>`
            : `<p class="prim-field__hint" id="${uid}-address-hint">${esc(kindMeta.hint)}</p>`
        }
      </div>
      <div class="prim-field${ui.formErrors.token ? ' is-error' : ''}">
        <label class="prim-field__label" for="${uid}-token">admin token${tier === 'cloud' ? '<span class="prim-field__req" aria-hidden="true">*</span>' : ''}</label>
        <span class="prim-field__box">
          <span class="prim-field__ic">${xicon('key', 18)}</span>
          <input class="prim-field__input" id="${uid}-token" data-focus-key="token" data-field="token"
            type="${ui.showToken ? 'text' : 'password'}" value="${esc(ui.token)}"
            placeholder="${tokenSaved ? '已保存，留空不改' : tier === 'cloud' ? '一键脚本生成的强 token' : '主机开了鉴权才需要填'}"
            autocomplete="off" spellcheck="false" enterkeyhint="go"
            aria-invalid="${!!ui.formErrors.token}"
            ${ui.formErrors.token ? `aria-describedby="${uid}-token-err"` : `aria-describedby="${uid}-token-hint"`}>
          <button type="button" class="prim-btn prim-btn--icon-plain connect__eye" data-act="toggle-token"
            aria-label="${ui.showToken ? '隐藏 token' : '显示 token'}" aria-pressed="${ui.showToken}">
            ${xicon(ui.showToken ? 'eye-off' : 'eye', 18)}
          </button>
        </span>
        ${
          ui.formErrors.token
            ? `<p class="prim-field__err" id="${uid}-token-err" role="alert">${xicon('alert-triangle', 15)}<span>${esc(ui.formErrors.token)}</span></p>`
            : `<p class="prim-field__hint" id="${uid}-token-hint">只存这台手机，不进日志、不进链接。${tier === 'cloud' ? '公网强制鉴权，至少 16 位。' : ''}</p>`
        }
      </div>
      ${ui.formWarnings.map((w) => `<p class="connect__warn-note">${xicon('alert-triangle', 15)}<span>${esc(w)}</span></p>`).join('')}
      ${ui.formNote ? `<p class="connect__note" role="status">${esc(ui.formNote)}</p>` : ''}
      <button type="submit" class="prim-btn prim-btn--primary prim-btn--block" ${ui.formBusy ? 'disabled aria-busy="true"' : ''}>
        ${ui.formBusy ? `${spinner({ size: 17, label: '正在连接' })}<span>正在连接并做健康检查…</span>` : `${xicon('link', 18)}<span>保存并连接</span>`}
      </button>
    </form>`;
  }

  // ---------------------------------------------------------- 连接中
  function renderConnecting() {
    const phaseIdx = Math.max(
      0,
      CONNECT_PHASES.findIndex((x) => x.key === p.connectPhase),
    );
    const k = kind();
    return `<section class="connect__card connect__connecting" aria-label="正在连接主机">
      <div class="connect__hero-visual connect__hero-visual--live" aria-hidden="true">
        <span class="connect__hero-node connect__hero-node--phone">${xicon('smartphone', 26)}</span>
        <span class="connect__hero-link"><i></i><i></i><i></i></span>
        <span class="connect__hero-node connect__hero-node--host">${xicon('server', 26)}</span>
      </div>
      <h3 class="connect__card-title connect__center">正在连${config().hostName ? ` ${esc(config().hostName)}` : '你的主机'}…</h3>
      <p class="connect__card-body connect__center">${esc(config().address || '')} · ${esc(ADDRESS_KINDS[k].label)} 形态</p>
      <ol class="connect__phases">
        ${CONNECT_PHASES.map(
          (
            ph,
            i,
          ) => `<li class="connect__phase${i < phaseIdx ? ' is-done' : i === phaseIdx ? ' is-live' : ''}">
          <span class="connect__phase-ic" aria-hidden="true">${i < phaseIdx ? xicon('check', 15) : i === phaseIdx ? spinner({ size: 16, label: '进行中' }) : xicon('clock', 15)}</span>
          <span class="connect__phase-main"><b>${esc(ph.label)}</b><small>${esc(ph.hint[k] || '')}</small></span>
          <span class="connect__phase-state">${i < phaseIdx ? '好了' : i === phaseIdx ? '进行中' : '等着'}</span>
        </li>`,
        ).join('')}
      </ol>
      <p class="connect__note">${
        k === 'lan'
          ? '局域网连不上多半是没连同一个 Wi-Fi，或主机睡了。'
          : k === 'tailscale'
            ? 'Tailscale 通道建立要几秒；太久没动静就看主机在 Tailscale 里是不是在线。'
            : '域名档会先验 HTTPS 证书，证书不对会停在这里并明说。'
      }</p>
      ${
        typeof p.onCancelConnect === 'function'
          ? `<button type="button" class="prim-btn prim-btn--ghost prim-btn--block" data-act="cancel-connect">先不等了，取消连接</button>`
          : ''
      }
    </section>`;
  }

  // ---------------------------------------------------------- 已连 / 降级 / 鉴权失败
  function renderDegradedBanner() {
    const seen = fmtWhen(p.health?.lastSeenAt);
    return `<section class="connect__banner connect__banner--warn" role="alert">
      <span class="connect__banner-ic">${xicon('wifi-off', 20)}</span>
      <div class="connect__banner-main">
        <b>主机连不上，独立助理照常</b>
        <p>记忆、聊天、待办都在手机里，不受影响；派单和主机任务先暂停，不假装排队。${seen ? `上次连上是${seen}。` : ''}主机回来会自动接上。</p>
      </div>
      <button type="button" class="prim-btn prim-btn--soft connect__banner-btn" data-act="retry">${xicon('refresh', 16)}<span>重试</span></button>
    </section>`;
  }

  function renderAuthBanner() {
    return `<section class="connect__banner connect__banner--danger" role="alert">
      <span class="connect__banner-ic">${xicon('lock', 20)}</span>
      <div class="connect__banner-main">
        <b>主机在，但鉴权没通过</b>
        <p>多半是 token 被轮换或填错了。独立助理模式照常，先把新 token 给它，或重新配对。</p>
      </div>
    </section>`;
  }

  function renderConnectedLike(st) {
    const parts = [];
    if (st === 'auth-failed') parts.push(renderAuthFix());
    parts.push(renderHealth(st));
    if (st === 'degraded') parts.push(renderDiagnostics(st));
    parts.push(renderNeedYou(st));
    parts.push(renderDispatch(st));
    parts.push(renderTasks(st));
    parts.push(renderManage(st));
    return parts.join('');
  }

  function renderAuthFix() {
    return `<section class="connect__card connect__auth-fix" aria-labelledby="${uid}-auth-h">
      <h3 id="${uid}-auth-h" class="connect__card-title">${xicon('key', 18)}换上新 token</h3>
      <div class="connect__inline-field">
        <span class="prim-field__box connect__inline-box">
          <input class="prim-field__input" data-focus-key="auth-token" data-field="authToken"
            type="${ui.showToken ? 'text' : 'password'}" value="${esc(ui.authToken)}"
            placeholder="粘贴新 token" autocomplete="off" spellcheck="false"
            aria-label="新 token" aria-invalid="${!!ui.authError}">
          <button type="button" class="prim-btn prim-btn--icon-plain connect__eye" data-act="toggle-token"
            aria-label="${ui.showToken ? '隐藏 token' : '显示 token'}" aria-pressed="${ui.showToken}">
            ${xicon(ui.showToken ? 'eye-off' : 'eye', 18)}
          </button>
        </span>
        <button type="button" class="prim-btn prim-btn--primary" data-act="auth-save"
          ${ui.authBusy ? 'disabled aria-busy="true"' : ''}>${ui.authBusy ? spinner({ size: 16, label: '验证中' }) : ''}<span>验证并连接</span></button>
      </div>
      ${ui.authError ? `<p class="prim-field__err" role="alert">${xicon('alert-triangle', 15)}<span>${esc(ui.authError)}</span></p>` : ''}
      ${
        typeof p.onScanPair === 'function'
          ? `<button type="button" class="prim-btn prim-btn--ghost prim-btn--block" data-act="scan">${xicon('qr', 18)}<span>或者重新配对</span></button>`
          : ''
      }
      <ul class="connect__check-list connect__diag-list">
        ${diagnosticsFor(kind(), 'auth-failed')
          .map((d) => `<li>${xicon('info', 15)}${esc(d)}</li>`)
          .join('')}
      </ul>
    </section>`;
  }

  function renderHealth(st) {
    const h = p.health || {};
    const cfg = config();
    const k = kind();
    const checks = Array.isArray(h.checks) ? h.checks : [];
    const grade =
      st !== 'connected'
        ? null
        : checks.some((c) => c.state === 'fail')
          ? { label: '有异常', tone: 'danger' }
          : checks.some((c) => c.state === 'warn')
            ? { label: '能用，有提醒', tone: 'warn' }
            : checks.length
              ? { label: '健康', tone: 'ok' }
              : null;
    const stale = st !== 'connected';
    const checked = fmtWhen(h.lastCheckedAt);
    const metrics = [];
    if (Number.isFinite(h.latencyMs))
      metrics.push({
        label: '延迟',
        value: `${Math.round(h.latencyMs)} ms`,
        sub: latencyLabel(h.latencyMs),
      });
    if (h.version)
      metrics.push({
        label: '主机版本',
        value: String(h.version),
        sub: cfg.fingerprint ? `指纹 ${cfg.fingerprint}` : null,
      });
    if (checked)
      metrics.push({
        label: stale ? '上次检查' : '最近检查',
        value: checked,
        sub: st === 'connected' ? '自动巡检中' : null,
      });
    if (!metrics.length && cfg.fingerprint)
      metrics.push({ label: '主机指纹', value: String(cfg.fingerprint), sub: '配对时核对过' });

    return `<section class="connect__card connect__health${stale ? ' is-stale' : ''}" aria-labelledby="${uid}-health-h">
      <div class="connect__health-head">
        <span class="connect__host-ic">${xicon(p.tier === 'cloud' ? 'cloud' : 'server', 24)}</span>
        <div class="connect__health-titles">
          <h3 id="${uid}-health-h" class="connect__card-title">${esc(cfg.hostName || '你的 super-agent 主机')}</h3>
          <p class="connect__host-addr" title="${esc(cfg.address || '')}">${esc(cfg.address || '地址未记录')}</p>
        </div>
        <span class="connect__kind-tag">${esc(ADDRESS_KINDS[k].label)}${p.tier === 'cloud' ? ' · 二档' : p.tier === 'home' ? ' · 一档' : ''}</span>
      </div>
      ${grade ? `<p class="connect__grade connect__grade--${grade.tone}">${xicon(grade.tone === 'ok' ? 'check-circle' : 'alert-triangle', 16)}<span>健康度：${esc(grade.label)}${checks.length ? `（${checks.filter((c) => c.state === 'ok').length}/${checks.length} 项正常）` : ''}</span></p>` : ''}
      ${stale && (metrics.length || checks.length) ? `<p class="connect__note">${xicon('clock', 14)} 下面是上次连上时的检查结果，不是现在的实时状态。</p>` : ''}
      ${
        metrics.length
          ? `<div class="connect__metrics">${metrics
              .map(
                (m) => `
        <div class="connect__metric"><b>${esc(m.value)}</b><span>${esc(m.label)}</span>${m.sub ? `<small>${esc(m.sub)}</small>` : ''}</div>`,
              )
              .join('')}
      </div>`
          : `<p class="connect__note">还没做过健康检查，点下面测一次，连通、鉴权、延迟一次看清。</p>`
      }
      ${
        checks.length
          ? `<ul class="connect__checks">${checks
              .map(
                (c) => `
        <li class="connect__check connect__check--${esc(c.state || 'pending')}">
          <span class="connect__check-ic" aria-hidden="true">${xicon(
            c.state === 'ok'
              ? 'check-circle'
              : c.state === 'warn'
                ? 'alert-triangle'
                : c.state === 'fail'
                  ? 'x-circle'
                  : 'clock',
            17,
          )}</span>
          <span class="connect__check-main"><b>${esc(c.label || c.key || '检查项')}</b>${c.detail ? `<small>${esc(c.detail)}</small>` : ''}</span>
          <span class="connect__check-state">${{ ok: '正常', warn: '提醒', fail: '异常', pending: '待测' }[c.state] || '待测'}</span>
        </li>`,
              )
              .join('')}</ul>`
          : ''
      }
      ${p.error && st === 'connected' ? `<p class="connect__warn-note">${xicon('alert-triangle', 15)}<span>${esc(p.error)}</span></p>` : ''}
      <div class="connect__row-actions">
        <button type="button" class="prim-btn prim-btn--soft" data-act="test">${xicon('activity', 17)}<span>重新健康检查</span></button>
        ${st === 'degraded' ? `<button type="button" class="prim-btn prim-btn--primary" data-act="retry">${xicon('refresh', 17)}<span>重新连接</span></button>` : ''}
      </div>
    </section>`;
  }

  function renderDiagnostics(st) {
    return `<section class="connect__card" aria-labelledby="${uid}-diag-h">
      <h3 id="${uid}-diag-h" class="connect__card-title">${xicon('search', 18)}按${esc(ADDRESS_KINDS[kind()].label)}形态排查</h3>
      <ul class="connect__check-list connect__diag-list">
        ${diagnosticsFor(kind(), st)
          .map((d) => `<li>${xicon('info', 15)}${esc(d)}</li>`)
          .join('')}
      </ul>
    </section>`;
  }

  function renderNeedYou(st) {
    const items = Array.isArray(p.needYou) ? p.needYou : [];
    if (!items.length) return '';
    const stale = st !== 'connected';
    return `<section class="connect__need" aria-labelledby="${uid}-need-h">
      <div class="connect__sec-head">
        <h3 id="${uid}-need-h" class="connect__sec-title">${xicon('bell', 18)}需要你 ${badge({ count: items.length, tone: 'warn' })}</h3>
        <span class="connect__sec-note">${stale ? '主机离线，先看个大概' : '主机在等你拍板'}</span>
      </div>
      <ul class="connect__need-list">
        ${items
          .map((n) => {
            const busy = ui.needYouBusy.has(n.id);
            return `<li class="connect__need-item">
            <div class="connect__need-main">
              <b>${esc(n.title || '需要你确认')}</b>
              ${n.detail ? `<p>${esc(n.detail)}</p>` : ''}
              <small>${esc(n.kind || '确认')}${fmtWhen(n.at) ? ` · ${fmtWhen(n.at)}` : ''}${stale ? ' · 离线缓存' : ''}</small>
            </div>
            <div class="connect__need-actions">
              <button type="button" class="prim-btn prim-btn--pill" data-act="need-approve" data-id="${esc(n.id)}"
                ${stale || busy ? 'disabled' : ''}>${busy ? spinner({ size: 14, label: '处理中' }) : ''}<span>同意</span></button>
              <button type="button" class="prim-btn prim-btn--ghost connect__need-reject" data-act="need-reject" data-id="${esc(n.id)}"
                ${stale || busy ? 'disabled' : ''}>先不要</button>
            </div>
          </li>`;
          })
          .join('')}
      </ul>
      ${stale ? `<p class="connect__note">主机连回来后才能确认，这里不会替你先答应。</p>` : ''}
    </section>`;
  }

  function renderDispatch(st) {
    const ready = st === 'connected';
    const busy = ui.dispatchBusy || !!p.dispatching;
    const canSend = ready && !busy && ui.dispatchText.trim() && typeof p.onDispatch === 'function';
    const blockedNote =
      st === 'degraded'
        ? '主机离线，派单暂停。写好的话先留在这，连回来再发，不会丢。'
        : st === 'auth-failed'
          ? '鉴权没通过前派不了单，先换 token 或重新配对。'
          : typeof p.onDispatch !== 'function'
            ? '派单接口待后端接入，这里先不假装能发。'
            : '';
    return `<section class="connect__card connect__dispatch" aria-labelledby="${uid}-dispatch-h">
      <div class="connect__sec-head connect__sec-head--in">
        <h3 id="${uid}-dispatch-h" class="connect__card-title">${xicon('zap', 18)}派个重活给主机</h3>
        <span class="connect__sec-note">前台不阻塞，进度看卡片</span>
      </div>
      <label class="connect__sr" for="${uid}-dispatch">派单内容</label>
      <textarea id="${uid}-dispatch" class="connect__dispatch-input" data-focus-key="dispatch"
        data-field="dispatchText" rows="3" maxlength="2000"
        placeholder="比如：把这个仓库的 CI 修绿，修完汇报改了什么"
        ${ready ? '' : 'aria-describedby="' + uid + '-dispatch-note"'}>${esc(ui.dispatchText)}</textarea>
      <div class="connect__dispatch-foot">
        <div class="connect__examples" aria-label="派单示例">
          ${DISPATCH_EXAMPLES.map((ex) => `<button type="button" class="prim-chip connect__example" data-act="example" data-text="${esc(ex)}" aria-pressed="false">${esc(ex)}</button>`).join('')}
        </div>
        <span class="connect__count" aria-hidden="true">${ui.dispatchText.length}/2000</span>
        <button type="button" class="prim-btn prim-btn--primary connect__dispatch-send" data-act="dispatch"
          ${canSend ? '' : 'disabled'} ${busy ? 'aria-busy="true"' : ''}>
          ${busy ? `${spinner({ size: 16, label: '派单中' })}<span>派单中…</span>` : `${xicon('send', 17)}<span>派给主机</span>`}
        </button>
      </div>
      ${blockedNote ? `<p class="connect__note" id="${uid}-dispatch-note">${esc(blockedNote)}</p>` : ''}
      ${ui.dispatchNote ? `<p class="connect__ok-note" role="status">${xicon('check-circle', 15)}<span>${esc(ui.dispatchNote)}</span></p>` : ''}
      ${ui.dispatchErrorLocal || p.dispatchError ? `<p class="prim-field__err" role="alert">${xicon('alert-triangle', 15)}<span>${esc(ui.dispatchErrorLocal || p.dispatchError)}，内容还留着，可以改完再发。</span></p>` : ''}
    </section>`;
  }

  function renderTasks(st) {
    const tasks = Array.isArray(p.tasks) ? p.tasks : [];
    const stale = st !== 'connected';
    const running = tasks.filter((t) => t.status === 'running' || t.status === 'queued').length;
    return `<section aria-labelledby="${uid}-tasks-h">
      <div class="connect__sec-head">
        <h3 id="${uid}-tasks-h" class="connect__sec-title">主机任务</h3>
        <span class="connect__sec-note">${stale ? '离线缓存，连回来刷新' : running ? `${running} 个在跑` : '来源：已连接主机'}</span>
      </div>
      ${
        tasks.length
          ? `<ul class="connect__task-list">${tasks.map((t) => renderTask(t, stale)).join('')}</ul>`
          : `<div class="connect__empty">
            <span class="connect__empty-ic">${xicon('inbox', 26)}</span>
            <b>主机上还没有任务</b>
            <p>${st === 'connected' ? '在上面派第一个重活，进度卡片会出现在这里。' : '连上主机后，它在跑的活会同步到这里。'}</p>
          </div>`
      }
    </section>`;
  }

  function renderTask(t, stale) {
    const meta = TASK_META[t.status] || TASK_META.queued;
    const progress = Number.isFinite(t.progress)
      ? Math.min(100, Math.max(0, Math.round(t.progress)))
      : null;
    const openable = typeof p.onTaskOpen === 'function';
    const inner = `
      <span class="connect__task-ic connect__task-ic--${meta.tone}" aria-hidden="true">${xicon(meta.icon, 19)}</span>
      <span class="connect__task-main">
        <span class="connect__task-top">
          <b class="connect__task-title">${esc(t.title || '（无标题任务）')}</b>
          ${badge({ text: meta.label, tone: meta.tone === 'neutral' ? 'neutral' : meta.tone })}
        </span>
        ${t.stage ? `<span class="connect__task-stage">${esc(t.stage)}</span>` : ''}
        ${
          progress != null && t.status === 'running'
            ? `
          <span class="connect__progress" role="progressbar" aria-valuenow="${progress}" aria-valuemin="0" aria-valuemax="100" aria-label="进度 ${progress}%">
            <span class="connect__progress-bar" style="width:${progress}%"></span>
          </span>`
            : ''
        }
        <small class="connect__task-meta">${esc(t.botName || '主机')}${fmtWhen(t.updatedAt) ? ` · ${fmtWhen(t.updatedAt)}更新` : ''}${progress != null && t.status === 'running' ? ` · ${progress}%` : ''}${stale ? ' · 离线缓存' : ''}</small>
      </span>
      ${openable ? `<span class="connect__task-chev" aria-hidden="true">${xicon('chevron-right', 18)}</span>` : ''}`;
    return `<li>${
      openable
        ? `<button type="button" class="connect__task${t.status === 'need-you' ? ' is-need' : ''}" data-act="task-open" data-id="${esc(t.id)}">${inner}</button>`
        : `<article class="connect__task${t.status === 'need-you' ? ' is-need' : ''}">${inner}</article>`
    }</li>`;
  }

  function renderManage(st) {
    const tierMeta = TIERS.find((t) => t.key === p.tier);
    return `<section class="connect__card connect__manage" aria-labelledby="${uid}-manage-h">
      <button type="button" class="connect__manual-toggle" data-act="manage-toggle"
        aria-expanded="${ui.manageOpen}" aria-controls="${uid}-manage">
        ${xicon('sliders', 16)}<span id="${uid}-manage-h">连接管理${tierMeta ? ` · ${esc(tierMeta.name)}` : ''}</span>
        <span class="connect__step-chev" aria-hidden="true">${xicon('chevron-down', 17)}</span>
      </button>
      ${
        ui.manageOpen
          ? `<div id="${uid}-manage" class="connect__manage-body">
        <p class="connect__card-body">改地址或换档位会重新走配对与健康检查；断开只是暂时不用主机，忘记主机会删掉这台手机里的地址和 token，主机上的数据不受影响。</p>
        ${renderConfigForm(p.tier === 'cloud' ? 'cloud' : 'home')}
        <div class="connect__danger-zone">
          ${
            ui.confirmDisconnect
              ? `<div class="connect__confirm" role="alertdialog" aria-label="确认断开">
                <p>断开后派单和主机任务暂停，独立助理照常。随时能重连。</p>
                <div class="connect__row-actions">
                  <button type="button" class="prim-btn prim-btn--danger-soft" data-act="disconnect-yes">确认断开</button>
                  <button type="button" class="prim-btn prim-btn--ghost" data-act="confirm-cancel">再想想</button>
                </div>
              </div>`
              : `<button type="button" class="prim-btn prim-btn--ghost" data-act="disconnect">${xicon('wifi-off', 17)}<span>断开连接</span></button>`
          }
          ${
            ui.confirmForget
              ? `<div class="connect__confirm" role="alertdialog" aria-label="确认忘记主机">
                <p>忘记这台主机？地址和 token 会从这台手机删掉，下次要重新配对。</p>
                <div class="connect__row-actions">
                  <button type="button" class="prim-btn prim-btn--danger" data-act="forget-yes">确认忘记</button>
                  <button type="button" class="prim-btn prim-btn--ghost" data-act="confirm-cancel">再想想</button>
                </div>
              </div>`
              : `<button type="button" class="prim-btn prim-btn--danger-soft" data-act="forget">${xicon('trash', 17)}<span>忘记这台主机</span></button>`
          }
        </div>
      </div>`
          : ''
      }
    </section>
    <p class="connect__privacy">${xicon('lock', 14)}<span>记忆库默认不出手机；同步走加密增量，token 只存这台手机。主机离线时独立助理模式照常。</span></p>`;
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
    const tier = status() === 'unconfigured' ? ui.tier : p.tier === 'cloud' ? 'cloud' : 'home';
    const kinds = TIERS.find((t) => t.key === tier)?.kinds || [];
    const addressKind = kinds.includes(ui.addressKind) ? ui.addressKind : kinds[0];
    const v = validateConfig({
      tier,
      address: ui.address,
      addressKind,
      token: ui.token,
      tokenSaved: !!config().tokenSaved,
    });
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
      () =>
        p.onSaveConfig({
          tier,
          address: v.normalized,
          addressKind: v.kind,
          token: ui.token.trim() ? ui.token.trim() : undefined,
        }),
      {
        onError: (msg) => {
          ui.formNote = `没连上：${msg}`;
        },
      },
    );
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
      ui.tier = btn.dataset.tier;
      ui.guideStep = 0;
      ui.formErrors = {};
      ui.formWarnings = [];
      p.onTierChange?.(ui.tier);
      render();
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
      const ok = await runMaybeAsync(
        async () => {
          if (typeof p.onCopyCommand === 'function') return p.onCopyCommand(cmd);
          if (!navigator.clipboard?.writeText) throw new Error('当前环境不支持自动复制');
          return navigator.clipboard.writeText(cmd);
        },
        {
          onError: () => {
            ui.copiedKey = '';
          },
        },
      );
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
      if (!/^(sa-pair:\/\/|https?:\/\/)/i.test(code) && code.length < 8) {
        ui.formErrors = { pairCode: '配对内容太短了，核对一下是不是整段复制全了' };
        render();
        return;
      }
      ui.formErrors = {};
      if (typeof p.onPairCode !== 'function') {
        ui.formErrors = { pairCode: '配对接口待后端接入，先用下面的手动填写。' };
        render();
        return;
      }
      await runMaybeAsync(() => p.onPairCode(code), {
        onError: (msg) => {
          ui.formErrors = { pairCode: `配对没成：${msg}` };
        },
      });
      render();
    },
    'manual-toggle': () => {
      ui.manualOpen = !ui.manualOpen;
      render();
    },
    'manage-toggle': () => {
      ui.manageOpen = !ui.manageOpen;
      render();
    },
    kind: (btn) => {
      ui.addressKind = btn.dataset.kind;
      ui.formErrors = {};
      render();
      el.querySelector('[data-focus-key="address"]')?.focus({ preventScroll: true });
    },
    'toggle-token': () => {
      ui.showToken = !ui.showToken;
      render();
    },
    'cancel-connect': () => {
      void runMaybeAsync(() => p.onCancelConnect?.());
    },
    retry: () => {
      void runMaybeAsync(() => (p.onRetry || p.onTestConnection)?.());
    },
    test: () => {
      void runMaybeAsync(() => p.onTestConnection?.());
    },
    'auth-save': async () => {
      const token = ui.authToken.trim();
      if (!token) {
        ui.authError = '先把新 token 填进来';
        render();
        return;
      }
      if ((p.tier === 'cloud' || kind() === 'domain') && token.length < 16) {
        ui.authError = '公网 token 至少 16 位，建议用主机新生成的';
        render();
        return;
      }
      ui.authBusy = true;
      ui.authError = '';
      render();
      const ok = await runMaybeAsync(
        () =>
          p.onSaveConfig?.({
            tier: p.tier || 'home',
            address: config().address,
            addressKind: kind(),
            token,
          }),
        {
          onError: (msg) => {
            ui.authError = `还是没通过：${msg}`;
          },
        },
      );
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
      const ok = await runMaybeAsync(() => p.onDispatch(text), {
        onError: (msg) => {
          ui.dispatchErrorLocal = `没派出去：${msg}`;
        },
      });
      ui.dispatchBusy = false;
      if (ok) {
        ui.dispatchText = '';
        ui.dispatchNote = '已派给主机，进度在下方任务卡片里，前台照常聊天。';
      }
      render();
    },
    'need-approve': (btn) => void needYouAction(btn.dataset.id, 'approve'),
    'need-reject': (btn) => void needYouAction(btn.dataset.id, 'reject'),
    'task-open': (btn) => {
      p.onTaskOpen?.(btn.dataset.id);
    },
    disconnect: () => {
      ui.confirmDisconnect = true;
      ui.confirmForget = false;
      render();
    },
    forget: () => {
      ui.confirmForget = true;
      ui.confirmDisconnect = false;
      render();
    },
    'confirm-cancel': () => {
      ui.confirmDisconnect = false;
      ui.confirmForget = false;
      render();
    },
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
      p = { ...p, ...next };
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
      el.innerHTML = '';
      el.classList.remove('connect');
    },
  };
}
