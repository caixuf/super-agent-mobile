// M9 connect 子模块：部署三档引导与按形态诊断（纯函数，前端渲染用）。
// 拆分自 connect.js（R2 P1-11）。

import { CONNECT_ERR } from './constants.js';

// ---------------------------------------------------------------- 引导与诊断

/** 部署三档结构化引导数据（前端渲染用；成本量级明说，不设功能墙）。 */
export function deploymentGuide() {
  return {
    tiers: [
      {
        tier: 1, key: 'home', title: '一档 · 家里部署（推荐先这样用起来）',
        summary: '家里电脑/NAS/迷你主机跑 super-agent，手机连上就能派重活。',
        cost: '零新增成本（电费量级）',
        forms: ['lan', 'tailscale'],
        steps: [
          '在家里电脑部署 super-agent 并启动 Workbench（默认 8765 端口）',
          '在家用局域网地址连接（如 http://192.168.1.10:8765）；注意局域网 http 在真机大概率被 Android cleartext 策略拦截（仅 localhost 放行），真机优先用 tailscale serve 的 https；主机若只绑 127.0.0.1，需改绑 0.0.0.0 或用 tailscale serve 映射',
          '出门在外：手机和主机都装 Tailscale，用 *.ts.net 地址远程连接（免费档够用）',
          '在主机侧生成配对二维码，App 扫码配对（默认走配对下发的连接密码）；主机未实现配对时才手动填地址+连接密码兜底，借用管理员凭据（admin token）权限过大、泄露等于交出主机管理权，只临时用并在用后轮换',
        ],
      },
      {
        tier: 2, key: 'cloud', title: '二档 · 自购云服务器（24h 常开）',
        summary: '没有常开设备、或要全天候监工/晨报时，把 super-agent 放云服务器。',
        cost: '服务器月租量级（轻量云几十元/月起，按配置与流量浮动）',
        forms: ['domain'],
        steps: [
          '买一台轻量云服务器，部署 super-agent',
          '域名解析到服务器，配 HTTPS 证书（反向代理），公网只开 443',
          '主机侧扫码配对下发连接密码（默认路径）；未实现配对才设强连接密码（≥16 字符）兜底，勿把管理员凭据当日常连接密码；管理面不直接暴露公网',
          'App 填 https 域名地址配对连接',
        ],
      },
      {
        tier: 3, key: 'app-only', title: '三档 · 只用 App（零部署）',
        summary: '独立助理层开箱完整可用：本地记忆、聊天、任务与提醒。',
        cost: '零',
        forms: [],
        steps: [
          '无需连接任何主机，先把助理用起来',
          '之后随时升级一档/二档解锁重活执行，不丢本地记忆',
        ],
      },
    ],
  };
}

/**
 * 按形态+失败细分给诊断清单（纯函数）。浏览器 fetch 网络错误不区分
 * refused/timeout/DNS/TLS，detail 仅在运行时暴露 cause 时有值；
 * 本函数给的是按形态排序的排查清单，不是断言根因。
 */
export function diagnoseConnection({ form, state, errorCode, errorDetail, auth } = {}) {
  const tier = form === 'domain' ? 2 : form ? 1 : null;
  const causes = [];
  const steps = [];
  if (state === 'unpaired' || errorCode === CONNECT_ERR.NOT_CONFIGURED) {
    return {
      form: form ?? null, tier: 3,
      likely_causes: ['尚未连接主机（当前为独立助理模式，功能完整可用）'],
      steps: ['想解锁重活：按一档（家里部署，零新增成本）或二档（云服务器，月租量级）部署 super-agent 后扫码配对'],
    };
  }
  if (state === 'auth-failed' || errorCode === CONNECT_ERR.AUTH) {
    causes.push(auth === 'feishu-session'
      ? '飞书 session 已过期（App 内推荐改用 token 鉴权）'
      : 'token 错误、已在主机侧轮换、或配对已被主机撤销');
    steps.push('在主机侧重新生成配对二维码扫码，或手动更新 token 后重试');
    if (form === 'domain') steps.push('公网域名形态须强 token（≥16 字符），弱 token 会被客户端拒绝');
    return { form: form ?? null, tier, likely_causes: causes, steps };
  }
  if (errorDetail === 'endpoint-not-found' || errorCode === CONNECT_ERR.ENDPOINT_MISSING) {
    causes.push('地址能连通但不是 super-agent 接口（路径/端口填错，或主机版本太旧无此端点）');
    steps.push('确认地址指向 super-agent Workbench（如 http://192.168.1.10:8765，不要带多余路径）');
    steps.push('配对端点 404 说明主机未实现扫码配对：默认本应走配对连接密码，现只能手动填地址+连接密码兜底；借用管理员凭据（admin token）风险大（权限远超配对密码），只临时用、用后轮换');
    return { form: form ?? null, tier, likely_causes: causes, steps };
  }
  if (form === 'loopback') {
    causes.push('填的是 127.0.0.1/localhost：那指的是手机自己，不是家里主机');
    steps.push('改填主机局域网地址（如 192.168.x.x:8765）或 Tailscale 地址（*.ts.net）');
    steps.push('主机 Workbench 若只绑 127.0.0.1:8765，手机仍连不上：主机改绑 0.0.0.0:8765，或用 tailscale serve 把 127.0.0.1:8765 映射到 tailnet');
    return { form, tier, likely_causes: causes, steps };
  }
  if (form === 'lan') {
    causes.push('手机与主机不在同一 Wi-Fi/网段，或路由器开了 AP 隔离');
    causes.push('主机 Workbench 只绑 127.0.0.1:8765（回环），局域网地址连过去被拒——这是已知卡点');
    causes.push('主机 IP 被 DHCP 换掉、防火墙拦 8765、或 http 被 Android cleartext 策略拦截');
    steps.push('确认手机连家里 Wi-Fi 且与主机同网段');
    steps.push('主机二选一：改绑 0.0.0.0:8765 并放行防火墙；或 tailscale serve 映射 127.0.0.1:8765（推荐，不改绑不暴露公网）');
    steps.push('给主机设固定 IP 或用 mDNS 名（*.local），避免 IP 漂移');
    steps.push('局域网 http 在真机大概率被 Android cleartext 策略直接拦截（仅 localhost 放行，浏览器能通不算数）：改 https——tailscale serve 自带证书（推荐）或主机 HTTPS 反代，或改用 Tailscale 地址');
  } else if (form === 'tailscale') {
    causes.push('手机 Tailscale 未在线，或主机不在 tailnet 在线');
    causes.push('主机未开启 tailscale serve，或 ACL 未放行手机访问');
    steps.push('打开手机 Tailscale 确认已连接，主机在 tailnet 中显示在线');
    steps.push('主机执行 tailscale serve 把 127.0.0.1:8765 映射为 https，App 用 *.ts.net 地址');
    steps.push('检查 tailnet ACL 是否允许手机访问主机该端口');
  } else if (form === 'domain') {
    causes.push('DNS 解析、HTTPS 证书过期/链不全、反向代理或云防火墙/安全组未放行 443');
    if (errorDetail === 'tls') causes.push('TLS 握手失败：证书过期、自签或域名不匹配');
    if (errorDetail === 'dns') causes.push('域名解析失败：解析未生效或填错域名');
    steps.push('浏览器打开该域名确认能访问且证书正常');
    steps.push('云服务器安全组/防火墙只放行 443，super-agent 本体不直接暴露公网');
    steps.push('确认强 token 未轮换；轮换后重新配对');
  } else {
    causes.push('主机不可达（离线、休眠或网络变化）');
    steps.push('确认主机开机且 super-agent 在运行，稍后重试；期间 App 独立助理模式照常可用');
  }
  if (errorDetail === 'timeout') steps.push('本次为超时：主机可能休眠/高负载，或网络延迟过高，唤醒主机后重试');
  if (errorDetail === 'refused') steps.push('本次为连接被拒：端口上没有服务在听，优先查主机绑定地址与进程是否在跑');
  return { form: form ?? null, tier, likely_causes: causes, steps };
}
