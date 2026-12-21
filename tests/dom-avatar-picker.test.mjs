// avatar-picker DOM 钉子（v1.1 线 A）：四预设点选同步、亲密程度、
// AI 生成费用确认后才调用线 B、用户昵称/预设头像、恢复默认。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountAvatarPicker } = await import('../src/components/avatar-picker.js');
const { createAvatarStore } = await import('../src/modules/avatar.js');

const IMG = 'data:image/jpeg;base64,' + 'A'.repeat(400);
const tick = () => new Promise(r => setTimeout(r, 0));

function freshStore(init = {}) {
  const m = new Map(Object.entries(init));
  return createAvatarStore({
    storage: {
      getItem: k => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => m.set(k, String(v)),
      removeItem: k => m.delete(k),
    },
  });
}
function freshRoot() {
  document.body.replaceChildren();
  const root = document.createElement('main');
  document.body.append(root);
  return root;
}
const byText = (root, sel, text) =>
  [...root.querySelectorAll(sel)].find(n => n.textContent.includes(text));

test('助理模式：七预设图墙点选即同步单源 + 亲密程度分段', () => {
  const store = freshStore({ sa_theme: 'nova' });
  const root = freshRoot();
  const handle = mountAvatarPicker(root, { mode: 'assistant', theme: 'nova', store });
  const tiles = root.querySelectorAll('.avatar-picker__tile[data-preset]');
  assert.equal(tiles.length, 7);
  assert.match(root.textContent, /澜姐/);
  root.querySelector('[data-preset="shuangxu"]').click();
  assert.equal(store.currentAssistant().name, '霜序');
  assert.equal(
    root.querySelector('[data-preset="shuangxu"]').getAttribute('aria-checked'), 'true');
  assert.match(root.querySelector('.avatar-picker__preview-name').textContent, /霜序/);
  // 亲密程度默认普通，点暧昧陪伴落单源
  assert.equal(store.getIntimacy(), 'assistant');
  root.querySelector('[data-intimacy="companion"]').click();
  assert.equal(store.getIntimacy(), 'companion');
  assert.equal(
    root.querySelector('[data-intimacy="companion"]').getAttribute('aria-checked'), 'true');
  handle.destroy();
});

test('AI 生成：费用明示确认后才调用，候选入图集点选启用', async () => {
  const store = freshStore({ sa_theme: 'nova' });
  const root = freshRoot();
  let calls = 0;
  const handle = mountAvatarPicker(root, {
    mode: 'assistant', theme: 'nova', store,
    llm: { cfg: { providerId: 'minimax-cn', base: 'https://api.minimax.cn', key: 'k' }, privateMode: false },
    deps: {
      generateAvatarImages: async ({ prompt, count }) => {
        calls++;
        assert.ok(prompt.length > 0);
        return { images: [{ dataUrl: IMG }, { dataUrl: IMG }].slice(0, count), costCny: 0.286 };
      },
      estimateAvatarSetCost: n => Math.round(n * 0.143 * 1000) / 1000,
      imageGenCapability: () => ({ supported: true, reason: '可生图' }),
      imageToSquareDataUrl: async src => src,
    },
  });
  byText(root, '.avatar-picker__row', 'AI 生成').click();
  assert.match(root.querySelector('.avatar-picker__fee').textContent, /约 ¥0\.286/);
  root.querySelector('.avatar-picker__gen-btn').click();
  assert.equal(calls, 0, '未确认费用绝不调用生成');
  assert.equal(root.querySelector('.avatar-picker__confirm').hidden, false);
  assert.match(root.querySelector('.avatar-picker__confirm-tx').textContent, /计费/);
  root.querySelector('.avatar-picker__confirm-yes').click();
  await tick(); await tick();
  assert.equal(calls, 1);
  assert.equal(store.getState().generated.length, 2);
  const genTile = root.querySelector('[data-generated]');
  assert.ok(genTile, '候选图进图集');
  genTile.click();
  assert.equal(store.currentAssistant().kind, 'generated');
  handle.destroy();
});

test('AI 生成：供应商不支持时按钮禁用且明说原因', () => {
  const store = freshStore({});
  const root = freshRoot();
  const handle = mountAvatarPicker(root, {
    mode: 'assistant', theme: 'xiaotao', store,
    llm: { cfg: { providerId: 'deepseek' }, privateMode: false },
    deps: {
      generateAvatarImages: async () => { throw new Error('不该被调用'); },
      estimateAvatarSetCost: () => 0,
      imageGenCapability: () => ({ supported: false, reason: 'DeepSeek 没有生图接口；想生图换 MiniMax 国内的 key。' }),
    },
  });
  byText(root, '.avatar-picker__row', 'AI 生成').click();
  assert.match(root.querySelector('.avatar-picker__fee').textContent, /没有生图接口/);
  assert.equal(root.querySelector('.avatar-picker__gen-btn').disabled, true);
  handle.destroy();
});

test('用户模式：昵称保存 + 预设头像点选 + 恢复默认', () => {
  const store = freshStore({});
  const root = freshRoot();
  const handle = mountAvatarPicker(root, { mode: 'user', theme: 'xiaotao', store });
  const input = root.querySelector('.avatar-picker__name-input');
  input.value = '老李';
  root.querySelector('.avatar-picker__name-save').click();
  assert.equal(store.currentUser().name, '老李');
  assert.match(root.querySelector('.avatar-picker__preview-name').textContent, /老李/);
  const tiles = root.querySelectorAll('[data-user-preset]');
  assert.ok(tiles.length >= 4);
  tiles[1].click();
  assert.equal(store.currentUser().presetId, tiles[1].dataset.userPreset);
  byText(root, '.avatar-picker__row', '恢复默认').click();
  assert.equal(store.currentUser().name, '我');
  handle.destroy();
});

test('上传行触发 file input；恢复默认回主题预设', () => {
  const store = freshStore({ sa_theme: 'nova' });
  store.setPreset('nuanjie');
  const root = freshRoot();
  const handle = mountAvatarPicker(root, { mode: 'assistant', theme: 'nova', store });
  const file = [...root.querySelectorAll('input')].find(n => n.type === 'file');
  assert.ok(file);
  assert.equal(file.accept, 'image/*');
  byText(root, '.avatar-picker__row', '恢复默认').click();
  assert.equal(store.currentAssistant().presetId, 'lanjie');
  handle.destroy();
});
