// AI 画图适配器（v1.1 线 B，2026-12-21）：给头像/形象多状态生成用。
// 已核通路只有 MiniMax 国内 H3-Image：
//   POST https://api.minimax.cn/v1/images/generations（文画图）
//   POST https://api.minimax.cn/v1/images/edits（1~16 张参考图，
//     JSON images[].image_url，data URI/公网 URL 均可；角色一致性
//     多状态走这条：先生成主形象，再拿它当参考图出其它状态）
// OpenAI Images 兼容形态，同一把 MiniMax key Bearer 鉴权。
// 官方口径（platform.minimax.cn 图片生成/编辑文档，2026-12-21 查证）：
//   model=MiniMax-H3-Image（另有 -Highspeed，参数相同）；n 1~10；
//   area 1K/2K/4K 默认 4K——本模块钉死 1K 控费（约 ¥0.143/张）；
//   response_format=url 默认，链接 24 小时过期，故返回后立即下载
//   转 dataURL 落本地，绝不把 URL 当资产存；无透明背景
//   （output_format jpeg/png/webp 都不带 alpha，形象图靠圆形裁切/
//   背景融合，UI 别承诺抠图）；服务端最长等 600 秒，客户端超时
//   默认同档 600 秒；端点非幂等：超时/断开后服务端仍可能完成并
//   计费，重试=重新生成再扣一份——本模块零自动重试，超时文案明说
//   「可能已扣费」，重试与否由用户当场决定。
// 探活实证（2026-12-21，家里 WSL CCP Plan key）：generations
// 1K 1:1 真调用 200、8.3 秒、1024×1024 jpeg，URL 立即下载成功
// （report/avatar-v11/probe/）。edits 真探 2027-01-02：Plan key
// 1:1/3:4 均 200（8~12 秒，data[].url/size/revised_prompt），
// 请求形态（images[].image_url+area/aspect_ratio/output_format）
// 官方现行口径无误；标准 key 两端点均 402 insufficient_balance
// (1008)——聊天能聊≠生图有余额，402 回执须明说换 Plan key/充值。
// DeepSeek/Kimi 无画图接口；其余家未适配/未实测，目录 imageGen
// 标记明说（providers.js），能力判定单源走 imageGenCapability。
//
// 出站走 native-http 原生桥（绕 CORS），与 llm/providers 同通道
// 口径：注入 fetchImpl 明说 transport='injected'，缺省
// resolveOutboundFetch（桥优先/Web 回落/none）。key 只进
// Authorization 头：不进 URL/日志/错误（detail 过 scrub）；下载
// 图片 URL 时不带 key（签名链接去 CDN 域，带 key=泄漏）。
// cfg 形态与 llm.cfg/effectiveCfg 对齐（base/key/providerId/
// presetId/protocol/privateMode），同时认 baseUrl/apiKey 别名，
// A 线集成传哪种都不炸。私密模式 fail-closed：画图是远程出站，
// privateMode 开着直接拒绝，不偷走远程。

import { providerById, providerByBase, readBodyCapped, cancelResponseBody } from './providers.js';
import { resolveOutboundFetch } from './native-http.js';
import { validateEndpoint } from './security.js';

// 1K 单张价（人民币，2026-12-21 已核口径；探活后如有出入改这里
// 单源，estimate/capability/costCny 全走它）。
export const IMAGE_GEN_COST_PER_IMAGE_CNY = 0.143;
export const IMAGE_GEN_MODEL = 'MiniMax-H3-Image';
export const IMAGE_GEN_MAX_COUNT = 10; // 官方 n 上限
export const IMAGE_GEN_MAX_REFERENCES = 16; // 官方参考图上限
// 响应 JSON 上限：只含 URL/revised_prompt，1MiB 足够（与发现同档）。
const RESPONSE_MAX_BYTES = 1024 * 1024;
// 单图下载上限：1K jpeg 远小于此；超限明说拒绝，不灌爆内存。
const IMAGE_MAX_BYTES = 20 * 1024 * 1024;
// 参考图 data URI 总长上限（官方请求体 ≤64MiB，本地先拦明显超限）。
const REFERENCE_TOTAL_MAX_CHARS = 48 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 600_000; // 官方建议客户端超时不低于 600 秒

export class ImageGenError extends Error {
  constructor(kind, message, { status, detail, transport } = {}) {
    super(message);
    this.name = 'ImageGenError';
    // kind: auth|balance|rate-limit|timeout|not-supported|private|content|
    // no-key|bad-input|insecure|network|server|http|bad-shape|
    // download|too-large|aborted
    this.kind = kind;
    if (status !== undefined) this.status = status;
    // 上游原文只进 detail（已 scrub 抹 key），不拼进 message 上屏。
    if (detail) this.detail = String(detail).slice(0, 160);
    if (transport !== undefined) this.transport = transport;
  }
}

// 一套形象图费用估算（人民币）：count 张 × 1K 单价，四舍五入到分
// 以下三位（0.143 本身三位小数，乘整数不产生浮点长尾）。
export function estimateAvatarSetCost(count, providerOrCfg) {
  const n = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  const per = providerOrCfg
    ? (imageGenCapability(providerOrCfg).costPerImageCny
      || IMAGE_GEN_COST_PER_IMAGE_CNY)
    : IMAGE_GEN_COST_PER_IMAGE_CNY;
  return Math.round(n * per * 1000) / 1000;
}

function cfgBase(cfg) {
  return String(cfg?.base || cfg?.baseUrl || '').trim();
}
function cfgKey(cfg) {
  return String(cfg?.key || cfg?.apiKey || '').trim();
}

// 从 provider 对象 / provider id / cfg 三种入参认出目录条目。
// cfg 认法：providerId/presetId（含旧预设别名）优先，其次按
// base+protocol 反查目录，再按 host 兜底（用户手填
// https://api.minimax.cn 任意路径也认得出是 MiniMax 国内）。
function resolveProvider(providerOrCfg) {
  if (!providerOrCfg) return null;
  if (typeof providerOrCfg === 'string') return providerById(providerOrCfg);
  if (typeof providerOrCfg === 'object') {
    if (providerOrCfg.imageGen && providerOrCfg.id) return providerOrCfg;
    const byId = providerById(providerOrCfg.providerId || providerOrCfg.presetId);
    if (byId) return byId;
    const base = cfgBase(providerOrCfg);
    const byBase = providerByBase(base.replace(/\/+$/, ''), providerOrCfg.protocol);
    if (byBase) return byBase;
    try {
      const host = new URL(base).hostname;
      if (host === 'api.minimax.cn') return providerById('minimax-cn');
      if (host === 'api.minimax.io') return providerById('minimax-intl');
      if (host === 'api.opendesign.cn') return providerById('opendesign-cn');
    } catch { /* 非 URL 形态认不出，返回 null 明说 */ }
  }
  return null;
}

// 画图能力判定（UI 显隐/文案单源）：supported 时 reason 是人话
// 说明（含费用与无透明背景），不支持时 reason 说清为什么+怎么办。
export function imageGenCapability(providerOrCfg) {
  const provider = resolveProvider(providerOrCfg);
  if (providerOrCfg && typeof providerOrCfg === 'object'
    && providerOrCfg.privateMode) {
    return {
      supported: false, providerId: provider?.id || '',
      reason: '私密模式开着：画图要把提示词发给远程服务，已拒绝；关掉私密模式后再生成。',
      costPerImageCny: IMAGE_GEN_COST_PER_IMAGE_CNY,
    };
  }
  if (!provider) {
    return {
      supported: false, providerId: '',
      reason: '还没认出是哪家供应商：先在「我的 → 模型 API」选供应商并填 key。',
      costPerImageCny: IMAGE_GEN_COST_PER_IMAGE_CNY,
    };
  }
  const mark = provider.imageGen || { supported: false, note: '这家画图还没接好。' };
  return {
    supported: !!mark.supported,
    providerId: provider.id,
    providerLabel: provider.label || provider.id,
    model: mark.model || '',
    adapter: mark.adapter || 'minimax',
    reason: mark.note || (mark.supported ? '可以画图。' : '这家画不了图。'),
    costPerImageCny: Number.isFinite(mark.costPerImageCny)
      ? mark.costPerImageCny : IMAGE_GEN_COST_PER_IMAGE_CNY,
  };
}

// 画图端点：目录 base 是聊天口径（MiniMax 国内 .../anthropic），
// 画图在同 origin 的 /v1/images/*。剥掉已知聊天后缀再拼，避免
// 用户手填 .../v1 或完整 endpoint 时拼双层。
export function imageGenUrl(base, kind) {
  let raw = String(base || '').trim();
  try {
    const u = new URL(raw);
    u.username = ''; u.password = ''; u.search = ''; u.hash = '';
    raw = u.toString();
  } catch { /* 非 URL 交上层 validateEndpoint 拒绝 */ }
  const norm = raw.replace(/\/+$/, '')
    .replace(/\/images\/(generations|edits)$/, '')
    .replace(/\/chat\/completions$/, '')
    .replace(/\/v1\/messages$/, '')
    .replace(/\/anthropic$/, '')
    .replace(/\/v\d+$/, '')
    .replace(/\/+$/, '');
  if (!norm) return '';
  return `${norm}/v1/images/${kind === 'edits' ? 'edits' : 'generations'}`;
}

function scrub(text, key) {
  let s = String(text ?? '');
  if (key && key.length >= 4) s = s.split(key).join('•••');
  return s.replace(/Bearer\s+[A-Za-z0-9._\-+/=]{8,}/gi, 'Bearer •••');
}

function classifyStatus(status, detail, key, providerLabel = 'MiniMax 国内') {
  const opts = { status, detail: detail ? scrub(detail, key) : undefined };
  if (status === 401 || status === 403) {
    return new ImageGenError('auth',
      `key 被拒绝了（${status}）：检查有没有粘全、是不是 ${providerLabel} 的 key、是否已过期`, opts);
  }
  if (status === 402) {
    return new ImageGenError('balance',
      `账户余额不足（402）：去 ${providerLabel} 后台充值，或换有生图额度的 Plan key 再生成（聊天能聊不代表生图有余额）`, opts);
  }
  if (status === 429) {
    return new ImageGenError('rate-limit',
      '被限流了（429）：等一分钟再生成（不会自动重试，避免重复扣费）', opts);
  }
  if (status === 404 || status === 405 || status === 501) {
    return new ImageGenError('not-supported',
      `这家画不了图（${status}）：换 MiniMax 国内或 OpenDesign 中国站的 key 才能画图`, opts);
  }
  if (status >= 500) {
    return new ImageGenError('server',
      `对方服务出错（${status}）：不是你的配置问题；这次可能已扣费，稍后确认余额再决定要不要重试`, opts);
  }
  // 400 多为内容审查/参数拒绝：把上游原因（已 scrub）带上屏，
  // 不然用户只看到「拒绝了」无从改词（2026-12-24 画图坏了复盘）。
  const why = detail ? `，上游原因：${scrub(detail, key).slice(0, 120)}` : '';
  return new ImageGenError(status === 400 ? 'content' : 'http',
    `对方拒绝了画图请求（${status}）${why}。换个日常穿搭/场景说法再试，这次未生成不扣费`, opts);
}

// 参考图入参归一：字符串（data URI 或 https URL）或
// {dataUrl}|{url}|{image_url} → 官方 {image_url}。形态不对
// 出站前明说拒绝（bad-input），不拿坏图去扣费试错。
function normalizeReferences(referenceImages) {
  if (referenceImages === undefined || referenceImages === null) return [];
  if (!Array.isArray(referenceImages)) {
    throw new ImageGenError('bad-input', '参考图格式不对：需要图片列表');
  }
  if (referenceImages.length > IMAGE_GEN_MAX_REFERENCES) {
    throw new ImageGenError('bad-input',
      `参考图最多 ${IMAGE_GEN_MAX_REFERENCES} 张，这次给了 ${referenceImages.length} 张`);
  }
  let totalChars = 0;
  return referenceImages.map((ref, i) => {
    const raw = typeof ref === 'string' ? ref
      : (ref?.dataUrl || ref?.url || ref?.image_url || '');
    const s = String(raw || '').trim();
    if (!s) throw new ImageGenError('bad-input', `第 ${i + 1} 张参考图是空的`);
    if (!/^data:image\/(jpeg|jpg|png|webp|heic|heif);base64,/i.test(s)
      && !/^https:\/\//i.test(s)) {
      throw new ImageGenError('bad-input',
        `第 ${i + 1} 张参考图格式不对：需要图片 data URI 或 https 链接`);
    }
    totalChars += s.length;
    if (totalChars > REFERENCE_TOTAL_MAX_CHARS) {
      throw new ImageGenError('bad-input', '参考图总大小超限：换小一点的图再试');
    }
    return { image_url: s };
  });
}

function sniffMime(bytes, contentType) {
  const ct = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (/^image\/(jpeg|png|webp|gif)$/.test(ct)) return ct;
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png';
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49
    && bytes[8] === 0x57 && bytes[9] === 0x45) return 'image/webp';
  return ct.startsWith('image/') ? ct : 'image/jpeg';
}

function bytesToBase64(bytes) {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

// 下载一张结果图转 dataURL。原生桥响应无 arrayBuffer，只有
// body.getReader/text——二进制必须走 reader 逐块读（text() 会
// UTF-8 解码毁图）；全局 fetch 有 arrayBuffer 走它；都没有的
// fake 环境才回落 text。超帽 cancel 断流明说。
async function downloadImage(url, { doFetch, signal, raceAbort }) {
  let res;
  try {
    res = await doFetch(url, {
      method: 'GET', headers: { Accept: 'image/*' }, signal,
      redirect: 'error', cache: 'no-store',
      credentials: 'omit', referrerPolicy: 'no-referrer',
      // 不带 Authorization：图片链接是签名 URL，去 CDN 域，
      // key 只许去用户选定的供应商地址。
    });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw new ImageGenError('download',
      '图片生成了但下载失败：链接 24 小时内有效，检查网络后重新生成（重新生成会再扣费）',
      { detail: scrub(e?.message || e, '') });
  }
  if (!res.ok) {
    cancelResponseBody(res);
    throw new ImageGenError('download',
      `图片生成了但下载失败（${res.status}）：链接可能已过期，重新生成会再扣费`,
      { status: res.status });
  }
  const declared = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > IMAGE_MAX_BYTES) {
    cancelResponseBody(res);
    throw new ImageGenError('too-large', '生成的图片过大，已拒绝下载保存');
  }
  let bytes;
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const parts = [];
    let total = 0;
    try {
      for (;;) {
        // eslint-disable-next-line no-await-in-loop
        const { done, value } = await raceAbort(reader.read());
        if (done) break;
        const view = value instanceof Uint8Array ? value
          : new Uint8Array(value?.buffer || value);
        total += view.byteLength;
        if (total > IMAGE_MAX_BYTES) {
          try { reader.cancel()?.catch?.(() => {}); } catch { /* 已断开 */ }
          throw new ImageGenError('too-large', '生成的图片过大，已拒绝下载保存');
        }
        parts.push(view);
      }
    } finally {
      try { reader.releaseLock?.(); } catch { /* 已释放 */ }
    }
    bytes = new Uint8Array(total);
    let off = 0;
    for (const part of parts) { bytes.set(part, off); off += part.byteLength; }
  } else if (typeof res.arrayBuffer === 'function') {
    bytes = new Uint8Array(await raceAbort(res.arrayBuffer()));
    if (bytes.byteLength > IMAGE_MAX_BYTES) {
      throw new ImageGenError('too-large', '生成的图片过大，已拒绝下载保存');
    }
  } else {
    throw new ImageGenError('download', '图片下载通道不支持二进制读取，已拒绝保存坏图');
  }
  if (!bytes.byteLength) {
    throw new ImageGenError('download', '下载到的图片是空的，已拒绝保存');
  }
  const mime = sniffMime(bytes, res.headers?.get?.('content-type'));
  return { dataUrl: `data:${mime};base64,${bytesToBase64(bytes)}`, mime };
}

// 生成形象图：referenceImages 非空走 edits（角色一致性），空走
// generations。零自动重试（非幂等、重试=再扣费）。
// 返回 {images:[{dataUrl,mime}], costCny, model, transport}；
// costCny 按实际返回张数 × 1K 单价（服务端按成功图计费）。
export async function generateAvatarImages({
  cfg, prompt, referenceImages = [], count = 1, fetchImpl,
  timeoutMs = DEFAULT_TIMEOUT_MS, signal, aspectRatio = '1:1',
} = {}) {
  const text = String(prompt || '').trim();
  if (!text) throw new ImageGenError('bad-input', '还没写提示词：先描述想要的形象');
  const n = Number.isFinite(count) ? Math.floor(count) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > IMAGE_GEN_MAX_COUNT) {
    throw new ImageGenError('bad-input',
      `一次生成 1~${IMAGE_GEN_MAX_COUNT} 张，这次填的是 ${count}`);
  }
  const references = normalizeReferences(referenceImages);
  if (cfg?.privateMode) {
    throw new ImageGenError('private',
      '私密模式开着：画图要把提示词发给远程服务，已拒绝；关掉私密模式后再生成');
  }
  const capability = imageGenCapability(cfg);
  if (!capability.supported) {
    throw new ImageGenError('not-supported', capability.reason);
  }
  const key = cfgKey(cfg);
  if (!key) {
    throw new ImageGenError('no-key', `还没填 key：填上 ${capability.providerLabel || '供应商'} 的 key 才能画图`);
  }
  const base = cfgBase(cfg) || 'https://api.minimax.cn';
  const url = imageGenUrl(base,
    references.length && capability.adapter !== 'seedream' ? 'edits' : 'generations');
  const check = validateEndpoint(url);
  if (!check.ok || check.scheme !== 'https') {
    throw new ImageGenError('insecure',
      `画图地址不安全，已拒绝带 key 出站：${check.warnings.join('；') || '请使用 https'}`);
  }
  const model = capability.model || IMAGE_GEN_MODEL;
  // Seedream（OpenDesign 中国站，OpenAI Images 形态）：便宜档
  // seedream-5.0-flash 钉死在目录，size 钉 1K 控费；参考图走
  // generations 的 image 数组（Seedream 原生口径，锁脸一致性）。
  // MiniMax 口径不变（area/aspect_ratio/edits images[]）。
  const body = capability.adapter === 'seedream' ? {
    model,
    prompt: text,
    n,
    size: '1K',
    aspect_ratio: aspectRatio,
    response_format: 'url',
    ...(references.length
      ? { image: references.map((r) => r.image_url) } : {}),
  } : {
    model,
    prompt: text,
    n,
    area: '1K', // 钉死 1K 控费（官方默认 4K，价差数倍）
    aspect_ratio: aspectRatio,
    output_format: 'jpeg', // 无透明背景，jpeg 体积最小
    response_format: 'url',
    ...(references.length ? { images: references } : {}),
  };
  const outbound = typeof fetchImpl === 'function'
    ? { fetchImpl, transport: 'injected' } : resolveOutboundFetch();
  const doFetch = outbound.fetchImpl;
  const transport = outbound.transport;

  const ctrl = new AbortController();
  let timedOut = false;
  const budget = Math.min(Math.max(timeoutMs, 1), 2147483647);
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, budget);
  // 不 unref：被 await 的超时/落盘定时器须 ref 住事件循环，
  // 否则 Node 下进程可在 promise pending 时退出（全量测试 cancelled 根因）。
  const onAbort = () => ctrl.abort();
  signal?.addEventListener?.('abort', onAbort, { once: true });
  if (signal?.aborted) ctrl.abort();
  const abortPromise = new Promise((_, reject) => {
    const fail = () => {
      const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
    };
    if (ctrl.signal.aborted) { fail(); return; }
    ctrl.signal.addEventListener('abort', fail, { once: true });
  });
  abortPromise.catch(() => {});
  const raceAbort = (p) => Promise.race([p, abortPromise]);
  const classifyAbort = (e) => {
    if (timedOut) {
      return new ImageGenError('timeout',
        `${Math.round(budget / 1000)} 秒没等到图片（超时）：服务端可能仍在生成并计费，`
        + '先确认余额再决定要不要重试，不要盲目连点');
    }
    if (signal?.aborted || e?.name === 'AbortError') {
      return new ImageGenError('aborted',
        '已取消等待图片：请求已发出，服务端可能仍会生成并计费');
    }
    return null;
  };

  try {
    if (ctrl.signal.aborted) throw classifyAbort(new Error('aborted'));
    let res;
    try {
      // 单次 POST，零重试：非幂等端点重试=重复生成重复扣费。
      res = await doFetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(body),
        signal: ctrl.signal,
        redirect: 'error', cache: 'no-store',
        credentials: 'omit', referrerPolicy: 'no-referrer',
      });
    } catch (e) {
      throw classifyAbort(e) || new ImageGenError('network',
        '连不上画图服务：可能是网络/代理问题；请求可能已到达服务端并计费，确认余额后再重试',
        { detail: scrub(e?.message || e, key) });
    }
    if (!res.ok) {
      let detail = '';
      try {
        const { text: errText } = await readBodyCapped(res, RESPONSE_MAX_BYTES,
          { race: raceAbort });
        try {
          const j = JSON.parse(errText);
          const e = j?.error || {};
          detail = [e.code || e.type || j?.base_resp?.status_code,
            e.message || j?.base_resp?.status_msg || j?.message]
            .filter(Boolean).join(' ');
        }
        catch { detail = String(errText).replace(/\s+/g, ' ').trim(); }
      } catch (e) {
        const abortErr = classifyAbort(e);
        if (abortErr) throw abortErr;
      }
      throw classifyStatus(res.status, detail, key, capability.providerLabel);
    }
    let payload;
    try {
      const { text: okText, truncated } = await readBodyCapped(
        res, RESPONSE_MAX_BYTES, { race: raceAbort });
      if (truncated) {
        throw new ImageGenError('too-large', '画图服务返回过大，已拒绝解析');
      }
      payload = JSON.parse(okText);
    } catch (e) {
      if (e instanceof ImageGenError) throw e;
      const abortErr = classifyAbort(e);
      if (abortErr) throw abortErr;
      throw new ImageGenError('bad-shape', '对方返回 200，但内容不是 JSON，认不出图片结果');
    }
    const data = Array.isArray(payload?.data) ? payload.data : null;
    if (!data || !data.length) {
      throw new ImageGenError('bad-shape',
        '对方返回了，但没有图片（data 为空）：这次可能已扣费，确认余额后再重试');
    }
    const images = [];
    for (const item of data.slice(0, n)) {
      if (item?.b64_json) {
        // 服务端偶发直接回 base64：同样转 dataURL，不依赖 URL 有效期。
        const mime = 'image/jpeg';
        images.push({ dataUrl: `data:${mime};base64,${item.b64_json}`, mime });
      } else if (item?.url && /^https:\/\//i.test(item.url)) {
        // URL 24 小时过期：立即下载转 dataURL 落本地。
        // eslint-disable-next-line no-await-in-loop
        images.push(await downloadImage(item.url,
          { doFetch, signal: ctrl.signal, raceAbort }));
      } else {
        throw new ImageGenError('bad-shape',
          '对方返回的图片没有可用链接：这次可能已扣费，确认余额后再重试');
      }
    }
    return {
      images,
      costCny: estimateAvatarSetCost(images.length, cfg),
      model,
      transport,
    };
  } catch (e) {
    if (e instanceof ImageGenError && e.transport === undefined) {
      e.transport = transport;
    }
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener?.('abort', onAbort);
  }
}
