// C15 连接中心·分区渲染件（R9 真拆：派单/管理/任务/配对/健康等
// 分区自 connect.js 独立成件，connect.js 本体只留装配/状态/行为）。
// 契约：本件全部为纯渲染函数——入参 ctx 由 mountConnect 构造
// （{uid, ui(只读 Proxy 视图：活读转发、写/删抛错), p(getter
// 跟随 update), config, kind, commands, formContext}），只读
// 不持有状态、不绑事件、不写 DOM；事件仍由
// connect.js 容器委托（data-act/data-field 标记与拆分前逐字一致）。
// 与父组件共享 connect.css（smoke SUBMODULES 豁免由集成线登记）。
// 安全：已存 token 永不进本件文案，字段占位只留 data-field-mount。

import { esc, icon, badge, spinner, fmtWhen } from './primitives.js';
import { transportLabel } from '../modules/native-http.js';

// M4 收敛：连接域图标已收编进 C14 primitives 注册表，本地表删除。
function xicon(name, size = 20) {
  return icon(name, { size });
}

// ------------------------------------------------------------------ 档位元数据
export const TIERS = [
  ['home', 'monitor', '一档 · 家里部署', '零新增成本', '现有电脑 / NAS / 迷你主机，只花电费',
    '大多数人，先在家里用', '局域网直连 · 出门 Tailscale', ['lan', 'tailscale']],
  ['cloud', 'cloud', '二档 · 自购云服务器', '几十元/月起', '轻量云月租量级，按配置流量浮动',
    '要 24 小时常开、家里无常开设备', '域名 + HTTPS + 强连接密码', ['domain']],
  ['app', 'smartphone', '三档 · 只用 App', '零部署 · 零成本', '独立助理开箱即用，随时升级',
    '先体验助理，不急着折腾', '无需连接', []],
].map(([key, icon, name, cost, costDetail, fit, connect, kinds]) =>
  ({ key, icon, name, cost, costDetail, fit, connect, kinds }));

export const ADDRESS_KINDS = Object.fromEntries([
  ['lan', '局域网', 'http://192.168.1.20:8765', '手机和主机连同一个 Wi-Fi 时用这个；地址在主机配对页能看到。'],
  ['tailscale', 'Tailscale', 'http://100.86.12.34:8765', '出门在外用这个：手机和主机都登录同一个 Tailscale，免费档够用。'],
  ['domain', '域名', 'https://agent.example.com', '云服务器用域名 + HTTPS；公网只走加密连接，连接密码必须够强。'],
].map(([k, label, placeholder, hint]) => [k, { label, placeholder, hint }]));

export const STATUS_META = {
  unconfigured: { label: '未连接主机', tone: 'neutral' },
  connecting: { label: '连接中', tone: 'accent' },
  connected: { label: '已连接', tone: 'ok' },
  degraded: { label: '主机暂时连不上', tone: 'warn' },
  'auth-failed': { label: '鉴权没通过', tone: 'danger' },
};

// 分步引导（检测 → 一键脚本 → 粘贴配对/手动填 → 健康检查），文案按档位分流。
export function guideSteps(tier, commands) {
  const rows = tier === 'cloud' ? [
    ['detect', '先备好一台云服务器',
      '轻量云服务器就够跑（几十元/月起，按配置与流量浮动）。还要一个域名指向它——没有域名先别开公网端口，裸 IP + 明文不安全。',
      ['系统选主流 Linux（Ubuntu / Debian）', '域名解析到服务器，准备签 HTTPS 证书', '安全组只开 443，SSH 记得改强口令或密钥']],
    ['install', '在服务器上跑一键脚本',
      'SSH 登录服务器后粘贴运行。脚本会装好 super-agent、签好 HTTPS 证书、生成强连接密码，并显示可复制的配对内容。连接密码只在服务器和这台手机里，别发到聊天软件。',
      null, commands.cloud],
    ['pair', '粘贴配对内容配对',
      '把服务器终端里配对二维码的完整内容复制下来，粘到下方「粘贴配对内容」里，地址与主机指纹会一起核对，对不上当场拦下。也可以直接手动填地址和连接密码。'],
    ['health', '健康检查',
      '配对后自动检查域名、证书、鉴权和延迟，全绿才算连上。之后 24 小时常开，晨报和长任务都不用等你回家开机。'],
  ] : [
    ['detect', '先看看家里有什么能常开',
      '一台不关机的电脑、NAS 或迷你主机都行（Windows / macOS / Linux）。手机和它连同一个 Wi-Fi 就能直连；想出门也连，再给两边都装 Tailscale（免费档够用）。',
      ['主机别设自动睡眠，或设成唤醒可用', '局域网地址建议在路由器里固定下来', '出门远程：手机与主机同一 Tailscale 账号']],
    ['install', '在主机上跑一键脚本',
      '在主机终端粘贴运行。脚本会装好 super-agent 并显示配对内容（二维码和可复制文本），顺便把局域网与 Tailscale 两种地址都准备好。',
      null, commands.home],
    ['pair', '配对这台手机',
      '把主机屏幕上配对二维码的完整内容复制下来，粘到下方配对框里，地址、连接密码和主机指纹一次核对。也可以直接手动填地址和连接密码，不用等扫码。'],
    ['health', '健康检查',
      '配对后自动测连通、鉴权和延迟，全绿才算连上。家里断网或主机睡了，App 会切回独立助理模式，记忆和待办照常。'],
  ];
  return rows.map(([key, title, body, bullets, command]) =>
    ({ key, title, body, ...(bullets ? { bullets } : {}), ...(command ? { command } : {}) }));
}

// 按地址形态的诊断清单（断连/鉴权失败时呈现，不给假修复按钮）。
function diagnosticsFor(kind, status) {
  if (status === 'auth-failed') return [
    '连接密码可能被主机换过：在主机配对页重新生成配对内容，或把新连接密码填到下面',
    '确认填的是主机给你的连接密码，不是模型 API 的 key',
    kind === 'domain' ? '域名档强制鉴权：服务器重装后连接密码会变，旧的作废'
      : '主机若关了鉴权，清空连接密码也能连——但只建议在自家局域网'];
  return {
    tailscale: ['打开 Tailscale，看主机是不是在线（灰了就是主机睡了或断网）',
      '手机 Tailscale 是否还连着，换网络后有时要手动重连',
      '主机地址变了？Tailscale 地址一般不变，变了就重新配对'],
    domain: ['域名解析还在吗，服务器是不是欠费停机了',
      'HTTPS 证书过期会直接拦下连接，去服务器上续签', '安全组 / 防火墙的 443 还开着吗'],
  }[kind] || ['手机和主机还在同一个 Wi-Fi 吗（访客网络、5G 切换都会断）',
    '主机是不是睡了或关机了，super-agent 还在跑吗',
    '路由器重启后主机地址可能变了，固定 IP 或重新配对'];
}

// ------------------------------------------------------------------ 任务/阶段元数据

function latencyLabel(ms) {
  if (!Number.isFinite(ms)) return null;
  if (ms < 30) return '同网段量级，很跟手';
  if (ms < 120) return '远程也跟手';
  if (ms < 400) return '能用，大文件会慢一点';
  return '偏慢，查查网络或服务器负载';
}

const TASK_META = Object.fromEntries([
  ['queued', '排队中', 'neutral', 'clock'], ['running', '进行中', 'accent', 'activity'],
  ['need-you', '等你确认', 'warn', 'bell'], ['done', '已完成', 'ok', 'check-circle'],
  ['failed', '失败了', 'danger', 'x-circle'],
].map(([k, label, tone, icon]) => [k, { label, tone, icon }]));

const CONNECT_PHASES = [
  ['resolve', '找到主机', { lan: '在局域网里找它', tailscale: '经 Tailscale 找它', domain: '解析域名' }],
  ['connect', '建立连接', { lan: '同一 Wi-Fi 直连', tailscale: 'WireGuard 加密通道', domain: 'HTTPS 加密连接' }],
  ['auth', '鉴权', { lan: '核对连接密码', tailscale: '核对连接密码', domain: '核对强连接密码' }],
  ['health', '健康检查', { lan: '版本、延迟、任务接口', tailscale: '版本、延迟、任务接口', domain: '证书、版本、延迟' }],
].map(([key, label, hint]) => ({ key, label, hint }));

const DISPATCH_EXAMPLES = ['把这个仓库的 CI 修绿', '整理桌面文件并汇报', '查一下明天的日程冲突'];

// ------------------------------------------------------------------ 分区骨架助手

const secHead = (id, titleHtml, note, inCard = false) => `<div class="connect__sec-head${inCard ? ' connect__sec-head--in' : ''}">
      <h3 id="${id}" class="${inCard ? 'connect__card-title' : 'connect__sec-title'}">${titleHtml}</h3>
      <span class="connect__sec-note">${note}</span>
    </div>`;
const checkList = (items, iconName = 'check', cls = '') =>
  `<ul class="connect__check-list${cls}">${items.map((t) => `<li>${xicon(iconName, 15)}${esc(t)}</li>`).join('')}</ul>`;
const warnNote = (t) => `<p class="connect__warn-note">${xicon('alert-triangle', 15)}<span>${esc(t)}</span></p>`;
const banner = (tone, iconName, title, body, extra = '') => `<section class="connect__banner connect__banner--${tone}" role="alert">
    <span class="connect__banner-ic">${xicon(iconName, 20)}</span>
    <div class="connect__banner-main"><b>${title}</b><p>${body}</p></div>${extra}
  </section>`;
const confirmBox = (label, text, act, btnText, btnCls) => `<div class="connect__confirm" role="alertdialog" aria-label="${label}">
              <p>${text}</p>
              <div class="connect__row-actions">
                <button type="button" class="prim-btn ${btnCls}" data-act="${act}">${btnText}</button>
                <button type="button" class="prim-btn prim-btn--ghost" data-act="confirm-cancel">再想想</button>
              </div>
            </div>`;

export function renderHeader(ctx, st) {
  const { p, config } = ctx;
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

// ---------------------------------------------------------- 未配置：三档分流
export function renderUnconfigured(ctx) {
  const { uid, p, ui } = ctx;
  const tier = ui.tier;
  // 名字与「也是」之间：英文名留空格（Nova 也是），中文名不留（小桃也是）。
  const name = p.assistantName || (p.theme === 'nova' ? '澜姐' : '小桃');
  return `
  <section class="connect__hero" aria-label="为什么连接主机">
    <div class="connect__hero-visual" aria-hidden="true">
      <span class="connect__hero-node connect__hero-node--phone">${xicon('smartphone', 26)}</span>
      <span class="connect__hero-link"><i></i><i></i><i></i></span>
      <span class="connect__hero-node connect__hero-node--host">${xicon('server', 26)}</span>
    </div>
    <h3 class="connect__hero-title">连上你的 super-agent，助理长出肌肉</h3>
    <p class="connect__hero-body">不连主机，${esc(name)}${/[A-Za-z]$/.test(name) ? ' ' : ''}也是完整的个人助理：记忆、聊天、待办都在手机里。连上你自己部署的主机，多子代理并行、长任务、真浏览器、完整开发链路一起解锁。</p>
    <ul class="connect__unlock">
      <li>${xicon('zap', 15)}重活派单，进度回 App</li>
      <li>${xicon('database', 15)}记忆加密同步到主机</li>
      <li>${xicon('clock', 15)}24 小时监工与晨报</li>
      <li>${xicon('shield', 15)}数据在你自己机器上</li>
    </ul>
  </section>

  <section aria-labelledby="${uid}-tier-h">
    ${secHead(`${uid}-tier-h`, '选一档开始', '没有功能墙绑架')}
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
  ${tier === 'app' ? renderAppOnly(ctx) : renderGuide(ctx, tier) + renderPairing(ctx, tier)}
  <p class="connect__privacy">${xicon('lock', 14)}<span>记忆库默认不出手机；连接密码只存这台手机，配对指纹对不上会当场拦下。连接是增强，不是使用前提。</span></p>`;
}

function renderAppOnly(ctx) {
  const { p } = ctx;
  return `<section class="connect__card connect__app-only" aria-label="只用 App">
    <h3 class="connect__card-title">${xicon('heart', 18)}现在这样就很好</h3>
    <p class="connect__card-body">独立助理层完整可用：本地记忆引擎、用自己的模型 API 聊天、待办与提醒、轻工具都在手机上，飞行模式也不耽误。等你想让它干重活了，再回来选一档或二档，记忆会加密同步过去，不用从头来。</p>
    ${checkList(['记得住、查得准、能纠错，记忆不出手机',
      '聊天能用本地找到的相关记忆，人格与主题照常', '之后升级连接，不丢任何数据'])}
    <div class="connect__row-actions">
      <button type="button" class="prim-btn prim-btn--soft" data-act="tier" data-tier="home">${xicon('monitor', 17)}<span>看看家里部署</span></button>
      <button type="button" class="prim-btn prim-btn--ghost" data-act="tier" data-tier="cloud">${xicon('cloud', 17)}<span>看看云服务器</span></button>
    </div>
  </section>`;
}

function renderGuide(ctx, tier) {
  const { uid, p, ui, commands } = ctx;
  const steps = guideSteps(tier, commands());
  return `<section aria-labelledby="${uid}-guide-h">
    ${secHead(`${uid}-guide-h`, '部署引导', tier === 'cloud' ? '域名 + HTTPS，别裸奔' : '家里有常开设备就能开')}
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
            ${s.bullets ? checkList(s.bullets) : ''}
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
function renderPairing(ctx, tier) {
  const { uid, p, ui } = ctx;
  // 主路径 = 粘贴配对内容 / 手动填地址（现在就能走通）；
  // 扫码未接入时绝不做主 CTA（R1 P1 死路主按钮）。
  const scanReady = p.scanAvailable === true && typeof p.onScanPair === 'function';
  return `<section class="connect__card connect__pair" aria-labelledby="${uid}-pair-h">
    <h3 id="${uid}-pair-h" class="connect__card-title">${xicon('link', 18)}配对这台手机</h3>
    <p class="connect__card-body">这里是连接主机的唯一入口（设置里只看状态，不用两边填）。主机跑完一键脚本后，把它显示的配对内容整段复制下来粘到下面，地址、连接密码（token，就是主机给你的连接密码）和主机指纹一次核对；也可以直接手动填地址和连接密码。</p>
    <div class="connect__pair-code connect__field-row">
      <div data-field-mount="pairCode"></div>
      <button type="button" class="prim-btn prim-btn--primary" data-act="pair-code"
        ${ui.pairCode.trim() ? '' : 'disabled'}>用配对内容连接</button>
    </div>
    <button type="button" class="connect__manual-toggle" data-act="manual-toggle"
      aria-expanded="${ui.manualOpen}" aria-controls="${uid}-manual">
      ${xicon('sliders', 16)}<span>手动填地址和连接密码</span>
      <span class="connect__step-chev" aria-hidden="true">${xicon('chevron-down', 17)}</span>
    </button>
    ${ui.manualOpen ? `<div id="${uid}-manual">${renderConfigForm(ctx)}</div>` : ''}
    <button type="button" class="prim-btn prim-btn--ghost prim-btn--block connect__scan"
      data-act="scan" ${scanReady ? '' : 'disabled aria-describedby="' + uid + '-scan-note"'}>
      ${xicon('qr', 18)}<span>扫码配对${scanReady ? '' : '（还没接入）'}</span>
    </button>
    ${scanReady ? '' : `<p class="connect__note" id="${uid}-scan-note">扫码配对在 App 内可用，当前还没接入，所以置灰；上面的粘贴配对和手动填写现在就能用。</p>`}
  </section>`;
}

function renderConfigForm(ctx) {
  const { p, ui, config, kind, formContext } = ctx;
  const { kinds, activeKind } = formContext();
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
    <div data-field-mount="address"></div>
    <div data-field-mount="token"></div>
    ${ui.formWarnings.map(warnNote).join('')}
    ${ui.formNote ? `<p class="connect__note" role="status">${esc(ui.formNote)}</p>` : ''}
    <button type="submit" class="prim-btn prim-btn--primary prim-btn--block" ${ui.formBusy ? 'disabled aria-busy="true"' : ''}>
      ${ui.formBusy ? `${spinner({ size: 17, label: '正在连接' })}<span>正在连接并做健康检查…</span>` : `${xicon('link', 18)}<span>保存并连接</span>`}
    </button>
  </form>`;
}

// ---------------------------------------------------------- 连接中
export function renderConnecting(ctx) {
  const { p, config, kind } = ctx;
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
export function renderDegradedBanner(ctx) {
  const { p } = ctx;
  const seen = fmtWhen(p.health?.lastSeenAt);
  return banner('warn', 'wifi-off', '主机连不上，独立助理照常',
    `记忆、聊天、待办都在手机里，不受影响；派单和主机任务先暂停，不假装排队。${seen ? `上次连上是${seen}。` : ''}主机回来会自动接上。`,
    `<button type="button" class="prim-btn prim-btn--soft connect__banner-btn" data-act="retry">${xicon('refresh', 16)}<span>重试</span></button>`);
}

export function renderAuthBanner(ctx) {
  return banner('danger', 'lock', '主机在，但鉴权没通过',
    '多半是连接密码被换过或填错了。独立助理模式照常，先把新连接密码给它，或重新配对。');
}

export function renderAuthFix(ctx) {
  const { uid, p, ui, kind } = ctx;
  return `<section class="connect__card connect__auth-fix" aria-labelledby="${uid}-auth-h">
    <h3 id="${uid}-auth-h" class="connect__card-title">${xicon('key', 18)}换上新连接密码</h3>
    <div class="connect__field-row">
      <div data-field-mount="authToken"></div>
      <button type="button" class="prim-btn prim-btn--primary" data-act="auth-save"
        ${ui.authBusy ? 'disabled aria-busy="true"' : ''}>${ui.authBusy ? spinner({ size: 16, label: '验证中' }) : ''}<span>验证并连接</span></button>
    </div>
    ${
      typeof p.onScanPair === 'function'
        ? `<button type="button" class="prim-btn prim-btn--ghost prim-btn--block" data-act="scan">${xicon('qr', 18)}<span>或者重新配对</span></button>`
        : ''
    }
    ${checkList(diagnosticsFor(kind(), 'auth-failed'), 'info', ' connect__diag-list')}
  </section>`;
}

export function renderHealth(ctx, st) {
  const { uid, p, config, kind } = ctx;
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
  if (Number.isFinite(h.latencyMs)) metrics.push({ label: '延迟',
    value: `${Math.round(h.latencyMs)} ms`, sub: latencyLabel(h.latencyMs) });
  if (h.version) metrics.push({ label: '主机版本', value: String(h.version),
    sub: cfg.fingerprint ? `指纹 ${cfg.fingerprint}` : null });
  if (checked) metrics.push({ label: stale ? '上次检查' : '最近检查', value: checked,
    sub: st === 'connected' ? '自动巡检中' : null });
  if (!metrics.length && cfg.fingerprint) metrics.push(
    { label: '主机指纹', value: String(cfg.fingerprint), sub: '配对时核对过' });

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
    ${h.transport ? `<p class="connect__note connect__transport" data-transport="${esc(h.transport)}">${xicon(h.transport === 'native-bridge' ? 'check-circle' : 'alert-triangle', 14)} 出站通道：${esc(transportLabel(h.transport))}${h.transport === 'web-fetch' ? '——桥不可用或飞书 session cookie 模式下会这样，连不上时先核对主机 CORS，或改 token 配对走原生桥' : ''}。</p>` : ''}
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
    ${st !== 'connected' && h.nextRetryAt ? `<p class="connect__note">${xicon('refresh', 14)} 断连自动重连中（退避），下次重试 ${esc(fmtWhen(h.nextRetryAt) || '稍后')}${h.failures ? `，已连续失败 ${esc(String(h.failures))} 次` : ''}；也可以点重新连接立即试。</p>` : ''}
    ${p.syncStatus ? `<p class="connect__note connect__sync-status">${xicon('refresh', 14)} 记忆同步：${p.syncStatus.configured
      ? `待同步 ${esc(String(p.syncStatus.queue ?? '—'))} 条 · 上次同步 ${esc(fmtWhen(p.syncStatus.lastSyncAt) || '还没同步过')}${p.syncStatus.authBlocked ? ' · 鉴权被拒已停队，重新配对后恢复' : ''}${p.syncStatus.endpoint && p.syncStatus.endpoint !== 'ready' ? ` · 同步端点 ${esc(String(p.syncStatus.endpoint))}（后端增量同步未就绪时队列本地留存，不假装已同步）` : ''}`
      : '未连接主机，记忆只存手机本地'}。</p>` : ''}
    ${p.error && st === 'connected' ? warnNote(p.error) : ''}
    <div class="connect__row-actions">
      <button type="button" class="prim-btn prim-btn--soft" data-act="test">${xicon('activity', 17)}<span>重新健康检查</span></button>
      ${st === 'degraded' ? `<button type="button" class="prim-btn prim-btn--primary" data-act="retry">${xicon('refresh', 17)}<span>重新连接</span></button>` : ''}
    </div>
  </section>`;
}

export function renderDiagnostics(ctx, st) {
  const { uid, kind } = ctx;
  return `<section class="connect__card" aria-labelledby="${uid}-diag-h">
    <h3 id="${uid}-diag-h" class="connect__card-title">${xicon('search', 18)}按${esc(ADDRESS_KINDS[kind()].label)}形态排查</h3>
    ${checkList(diagnosticsFor(kind(), st), 'info', ' connect__diag-list')}
  </section>`;
}

export function renderNeedYou(ctx, st) {
  const { uid, p, ui, kind } = ctx;
  const items = Array.isArray(p.needYou) ? p.needYou : [];
  if (!items.length) return '';
  const stale = st !== 'connected';
  return `<section class="connect__need" aria-labelledby="${uid}-need-h">
    ${secHead(`${uid}-need-h`, `${xicon('bell', 18)}等你确认 ${badge({ count: items.length, tone: 'warn' })}`,
      stale ? '主机离线，先看个大概' : '主机在等你拍板')}
    <ul class="connect__need-list">
      ${items
        .map((n) => {
          const busy = ui.needYouBusy.has(n.id);
          return `<li class="connect__need-item">
          <div class="connect__need-main">
            <b>${esc(n.title || '等你确认')}</b>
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

export function renderDispatch(ctx, st) {
  const { uid, p, ui } = ctx;
  const ready = st === 'connected';
  const busy = ui.dispatchBusy || !!p.dispatching;
  const canSend = ready && !busy && ui.dispatchText.trim() && typeof p.onDispatch === 'function';
  const blockedNote =
    st === 'degraded'
      ? '主机离线，派单暂停。写好的话先留在这，连回来再发，不会丢。'
      : st === 'auth-failed'
        ? '鉴权没通过前派不了单，先换连接密码或重新配对。'
        : typeof p.onDispatch !== 'function'
          ? '派单接口待后端接入，这里先不假装能发。'
          : '';
  return `<section class="connect__card connect__dispatch" aria-labelledby="${uid}-dispatch-h">
    ${secHead(`${uid}-dispatch-h`, `${xicon('zap', 18)}派个重活给主机`, '前台不阻塞，进度看卡片', true)}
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

export function renderTasks(ctx, st) {
  const { uid, p } = ctx;
  const tasks = Array.isArray(p.tasks) ? p.tasks : [];
  const stale = st !== 'connected';
  const running = tasks.filter((t) => t.status === 'running' || t.status === 'queued').length;
  return `<section aria-labelledby="${uid}-tasks-h">
    ${secHead(`${uid}-tasks-h`, '主机任务',
      stale ? '离线缓存，连回来刷新' : running ? `${running} 个在跑` : '来源：已连接主机')}
    ${
      tasks.length
        ? `<ul class="connect__task-list">${tasks.map((t) => renderTask(ctx, t, stale)).join('')}</ul>`
        : `<div class="connect__empty">
          <span class="connect__empty-ic">${xicon('inbox', 26)}</span>
          <b>主机上还没有任务</b>
          <p>${st === 'connected' ? '在上面派第一个重活，进度卡片会出现在这里。' : '连上主机后，它在跑的活会同步到这里。'}</p>
        </div>`
    }
  </section>`;
}

function renderTask(ctx, t, stale) {
  const { p, ui } = ctx;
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
  const canInterject = !stale && typeof p.onInterject === 'function'
    && (t.status === 'running' || t.status === 'queued' || t.status === 'need-you');
  const interjectOpen = canInterject && ui.interjectId === t.id;
  return `<li>${
    openable
      ? `<button type="button" class="connect__task${t.status === 'need-you' ? ' is-need' : ''}" data-act="task-open" data-id="${esc(t.id)}">${inner}</button>`
      : `<article class="connect__task${t.status === 'need-you' ? ' is-need' : ''}">${inner}</article>`
  }${canInterject ? `<div class="connect__interject">
      <button type="button" class="prim-btn prim-btn--ghost" data-act="interject" data-id="${esc(t.id)}" aria-expanded="${interjectOpen}"><span>${interjectOpen ? '收起插话' : '插话改方向'}</span></button>
      ${interjectOpen ? `<div class="connect__interject-box">
        <textarea class="connect__dispatch-input" data-field="interjectText" rows="2" maxlength="2000"
          placeholder="跟正在跑的任务说一句，比如：先别合并，改成只出报告">${esc(ui.interjectText)}</textarea>
        <button type="button" class="prim-btn prim-btn--primary" data-act="interject-send" data-id="${esc(t.id)}"
          ${ui.interjectBusy ? 'disabled aria-busy="true"' : ''}><span>${ui.interjectBusy ? '发送中…' : '发送插话'}</span></button>
        ${ui.interjectNote ? `<p class="connect__ok-note" role="status"><span>${esc(ui.interjectNote)}</span></p>` : ''}
        ${ui.interjectError ? `<p class="prim-field__err" role="alert"><span>${esc(ui.interjectError)}，内容还留着。</span></p>` : ''}
      </div>` : ''}
    </div>` : ''}</li>`;
}

export function renderManage(ctx, st) {
  const { uid, p, ui } = ctx;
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
      <p class="connect__card-body">改地址或换档位会重新走配对与健康检查；断开只是暂时不用主机，忘记主机会删掉这台手机里的地址和连接密码，主机上的数据不受影响。</p>
      ${renderConfigForm(ctx)}
      <div class="connect__danger-zone">
        ${
          ui.confirmDisconnect
            ? confirmBox('确认断开', '断开后派单和主机任务暂停，独立助理照常。随时能重连。',
                'disconnect-yes', '确认断开', 'prim-btn--danger-soft')
            : `<button type="button" class="prim-btn prim-btn--ghost" data-act="disconnect">${xicon('wifi-off', 17)}<span>断开连接</span></button>`
        }
        ${
          ui.confirmForget
            ? confirmBox('确认忘记主机', '忘记这台主机？地址和连接密码会从这台手机删掉，下次要重新配对。',
                'forget-yes', '确认忘记', 'prim-btn--danger')
            : `<button type="button" class="prim-btn prim-btn--danger-soft" data-act="forget">${xicon('trash', 17)}<span>忘记这台主机</span></button>`
        }
      </div>
    </div>`
        : ''
    }
  </section>
  <p class="connect__privacy">${xicon('lock', 14)}<span>记忆库默认不出手机；同步走加密增量，连接密码只存这台手机。主机离线时独立助理模式照常。</span></p>`;
}
