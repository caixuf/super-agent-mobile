// 多模态识图（P0-②，2026-12-22）：聊天发图/拍照/截图，BYOK 视觉模型直达。
// 图片只存手机本地（localStorage，压缩后 jpeg），可删；发送时经 llm.js
// 双协议图片块发给用户自己配置的模型供应商——App 不经手任何中转。
// 识图结果进记忆候选（不直接生效）：图片内容是模型转述，可能看错，
// 用户在记忆面板确认后才算数（治理口径：未验真不进召回）。
import { visionSupport } from './providers.js';

export const VISION_STORE_KEY = 'sa_vision_images_v1';
export const VISION_MAX_IMAGES_PER_MESSAGE = 4;
export const VISION_MAX_STORED = 60;
export const VISION_MAX_TOTAL_CHARS = 3_500_000; // dataURL 总字符帽（与聊天/记忆共用配额，按真实可用量定）
export const VISION_MAX_EDGE = 1568; // 视觉模型常用上限，再大只费流量不增识图率
// accept 只写 image/*：逐个列 MIME（含 heic/heif）在部分 OEM 相册
// 选择器上映射不出来会弹空相册/无可用应用，像不支持发图；具体格式
// 由 fileToVisionDataUrl 校验并人话拒绝，不靠 accept 拦。
export const VISION_ACCEPT = 'image/*';

const DATA_URL_RE = /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/;

export function isVisionDataUrl(s) {
  return typeof s === 'string' && DATA_URL_RE.test(s);
}

export function parseDataUrl(s) {
  const m = /^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(String(s || ''));
  if (!m) return null;
  return { mediaType: m[1] === 'image/jpg' ? 'image/jpeg' : m[1], data: m[2] };
}

// 当前配置能不能识图（人话明说）：supported=true 可发；false 明说换模型；
// 'unknown' 允许试发并明说未实测，失败由聊天错误回执兜底，不假装支持。
export function currentVisionSupport({ providerId = '', model = '' } = {}) {
  return visionSupport(providerId, model);
}

function defaultStore() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

export function createVisionStore(store = defaultStore()) {
  let cache = null; // 内存缓存：气泡渲染逐图 get 不再全量 JSON.parse
  const load = () => {
    if (cache) return cache;
    try {
      const raw = JSON.parse(store?.getItem(VISION_STORE_KEY));
      cache = Array.isArray(raw?.images) ? raw.images.filter((i) => i && i.id && isVisionDataUrl(i.dataUrl)) : [];
    } catch { cache = []; }
    return cache;
  };
  const save = (images) => {
    try {
      store?.setItem(VISION_STORE_KEY, JSON.stringify({ v: 1, images }));
      cache = images;
      return true;
    } catch { return false; }
  };
  return {
    list: () => load().map(({ id, at, bytes }) => ({ id, at, bytes })),
    get(id) { return load().find((i) => i.id === id) || null; },
    // 存图：超帽先淘汰最旧（聊天引用随之失效，气泡显「图片已删除」明说）。
    // 返回 {id} 或抛错明说，不假装存上。
    put(dataUrl, now = Date.now()) {
      if (!isVisionDataUrl(dataUrl)) throw new TypeError('只支持 jpeg/png/webp/gif 图片');
      if (dataUrl.length > VISION_MAX_TOTAL_CHARS) throw new Error('这张图太大了，换张小点的');
      const images = [...load()];
      const id = 'v' + now.toString(36) + Math.random().toString(36).slice(2, 8);
      images.push({ id, at: now, bytes: Math.round(dataUrl.length * 3 / 4), dataUrl });
      let total = images.reduce((n, i) => n + i.dataUrl.length, 0);
      while (images.length > VISION_MAX_STORED || total > VISION_MAX_TOTAL_CHARS) {
        if (images.length <= 1) break;
        total -= images.shift().dataUrl.length;
      }
      // 配额不足时逐张淘汰最旧重试，不直接失败（架构评审 P1）
      while (!save(images)) {
        if (images.length <= 1) throw new Error('图片存不进手机本地存储（空间不足），删掉旧图再试');
        images.shift();
      }
      return { id };
    },
    remove(id) {
      const images = load();
      const next = images.filter((i) => i.id !== id);
      if (next.length === images.length) return false;
      return save(next);
    },
    clear() { cache = null; try { store?.removeItem(VISION_STORE_KEY); return true; } catch { return false; } },
  };
}

export const visionStore = createVisionStore();

// 文件 → 压缩 dataURL（长边 ≤1568、jpeg q0.85；gif 保留原样防丢动画，
// 超 2MB 的 gif 明说拒绝）。无 canvas 环境（测试）回落原图校验。
export async function fileToVisionDataUrl(file, { maxEdge = VISION_MAX_EDGE } = {}) {
  if (!file || !String(file.type || '').startsWith('image/')) {
    throw new TypeError('选的不是图片文件');
  }
  const raw = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(new Error('图片读取失败'));
    r.readAsDataURL(file);
  });
  if (file.type === 'image/gif') {
    if (raw.length > 2_800_000) throw new Error('这张动图太大了（超过约 2MB），换张小点的');
    return raw;
  }
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
    if (/heic|heif/i.test(file.type)) throw new Error('这张是 HEIC 格式，这台设备解不了；转成 JPG 再发，或用截图发我');
    return raw;
  }
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
    // 一律 canvas 重编码：剥 EXIF GPS/设备信息，不原样外发（评审安全项）
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close?.();
    return canvas.toDataURL('image/jpeg', 0.85);
  } catch (e) {
    // 解码失败（HEIC 等）明说拒绝，不静默丢图让模型对空气回答（P0）
    if (/heic|heif/i.test(file.type) || !isVisionDataUrl(raw)) {
      throw new Error('这张图这台设备解不了（可能是 HEIC 格式）；转成 JPG 或截图再发我');
    }
    throw new Error('图片处理失败，换一张试试');
  }
}

// 识图回复 → 记忆候选文本：取回复首段压缩成一条「图片里…」候选，
// 太短/纯寒暄不产候选。候选由调用方以 status:'candidate' 落盘。
export function visionCandidateText(replyText, imageCount = 1) {
  const t = String(replyText || '').replace(/\s+/g, ' ').trim();
  if (t.length < 12) return null;
  if (/抱歉|看不清|没看到|无法识别|太糊|没有图片/.test(t.slice(0, 40))) return null;
  // 只产结构化耐久事实（金额/日期/地点/店名/偏好），感叹句/梗图/报错
  // 一次性图片不产候选，不淹没确认面板（可玩性评审）。
  const durable = /(\d+(\.\d+)?\s*(元|块|¥|￥)|\d{4}[-/年]\d{1,2}|\d{1,2}月\d{1,2}日|店|餐厅|地址|位于|喜欢|常去|生日|到期|截止)/.test(t);
  if (!durable) return null;
  const sentences = t.split(/(?<=[。！？!?])\s*/).filter((x) => x.length >= 8);
  const pick = sentences.find((x) => /\d|店|地址|位于|喜欢|常去/.test(x)) || sentences[0] || t;
  const clipped = pick.length > 120 ? pick.slice(0, 120) + '…' : pick;
  return `用户发过${imageCount > 1 ? imageCount + ' 张' : '一张'}图片，图中内容：${clipped}`;
}
