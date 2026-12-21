// 门面（集成收口）：M10 secretary 组装。
// 注入（任务清单）：kv ← M1 storage（原生 SQLite+AES-GCM / 浏览器明说明文，
// 与记忆库同一后端）；memorySink ← memory.add（拍照/捕获入记忆，私密模式
// 下 memory.add 返回 null 自动不落，秘书收件箱照存）。
// 原生桥由模块运行时探测 Capacitor.Plugins.Secretary（MainActivity 注册）。
import { storage } from './modules/storage.js';
import { createSecretary } from './modules/secretary.js';
import { memory } from './memory.js';

const kv = {
  get backend() { return storage.backend; },
  get: (k) => storage.get(k),
  set: (k, v) => storage.set(k, v),
  remove: (k) => storage.remove(k),
};

export const secretary = createSecretary({
  kv,
  memorySink: async ({ text, source }) => {
    // 信任分级：用户相机/自选图+自写 note（secretary-photo）才 manual；
    // 分享进来的图片 note 是第三方文本（secretary-share-photo）一律 import
    // 候选，绝不直达 verified active（评审 P0-4）。
    const item = await memory.add(text, {
      source: source === 'secretary-photo' ? 'manual' : 'import',
    });
    return item; // null = 私密模式暂停写入，调用方据此明说未入记忆
  },
});

// 水合：等 M1 原生缓存就绪再 load，损坏显式抛错进 lastError 不静默空库
export const secretaryReady = storage.ready
  .then(() => secretary.load())
  .then(() => secretary.tick())
  .catch((e) => {
    console.error('[secretary] load 失败', e);
    return null;
  });

export async function flushSecretary() {
  await secretary.flush();
  await storage.flush();
}
