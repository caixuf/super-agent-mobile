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
const openProfile = (root) => root.querySelector('.avatar-picker__friend-row[data-preset]').click();
const byText = (root, sel, text) =>
  [...root.querySelectorAll(sel)].find(n => n.textContent.includes(text));

test('好友通讯录：八预设行无亲密度/当前标记，点行进资料，相处模式在资料页', () => {
  const store = freshStore({ sa_theme: 'nova' });
  const root = freshRoot();
  const handle = mountAvatarPicker(root, { mode: 'assistant', theme: 'nova', store });
  const rows = root.querySelectorAll('.avatar-picker__friend-row[data-preset]');
  assert.equal(rows.length, 8);
  assert.match(root.textContent, /澜姐/);
  const list = root.querySelector('.avatar-picker__friend-list');
  assert.doesNotMatch(list.textContent, /亲密度|心动|专属|当前陪伴|使用中/,
    '好友列表表面不放亲密度/当前标记');
  root.querySelector('[data-preset="shuangxu"]').click();
  const profile = root.querySelector('.avatar-picker__profile-view');
  assert.equal(profile.hidden, false);
  assert.match(profile.textContent, /霜序/);
  assert.match(profile.textContent, /亲密度/, '亲密度只在资料页深处');
  assert.equal(store.getIntimacy('shuangxu'), 'assistant');
  profile.querySelector('[data-intimacy="companion"]').click();
  assert.equal(store.getIntimacy('shuangxu'), 'companion');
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
  openProfile(root); // 生图/照片工具在资料页深处
  byText(root, '.avatar-picker__row', 'AI 生成').click();
  assert.match(root.querySelector('.avatar-picker__fee').textContent, /约 ¥0\.286/);
  root.querySelector('.avatar-picker__gen-btn').click();
  assert.equal(calls, 0, '未确认费用绝不调用生成');
  assert.equal(root.querySelector('.avatar-picker__confirm').hidden, false);
  assert.match(root.querySelector('.avatar-picker__confirm-tx').textContent, /确认后就开始生成/);
  assert.doesNotMatch(root.querySelector('.avatar-picker__confirm-tx').textContent,
    /账单|计费|供应商/, '确认条不说技术账话');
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
  openProfile(root); // 生图/照片工具在资料页深处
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
  openProfile(root); // 生图/照片工具在资料页深处
  byText(root, '.avatar-picker__row', '恢复默认').click();
  assert.equal(store.currentAssistant().presetId, 'lanjie');
  handle.destroy();
});

test('照片生成：同意硬闸未勾选禁用、勾选后上传生成标注AI、一键彻底删除', async () => {
  const store = freshStore({});
  const root = freshRoot();
  let calls = 0; const allArgs = [];
  const handle = mountAvatarPicker(root, {
    mode: 'assistant', theme: 'xiaotao', store,
    llm: { cfg: { providerId: 'minimax-cn' }, privateMode: false },
    deps: {
      generateAvatarImages: async (args) => {
        calls++; allArgs.push(args);
        return {
          images: Array.from({ length: args.count }, () => ({ dataUrl: IMG })),
          costCny: 0.143, // 按张计费：单次 n=1 的价
        };
      },
      estimateAvatarSetCost: n => Math.round(n * 0.143 * 1000) / 1000,
      imageGenCapability: () => ({ supported: true, reason: '可生图' }),
      fileToSquareDataUrl: async () => IMG,
      imageToSquareDataUrl: async src => src,
    },
  });
  openProfile(root); // 生图/照片工具在资料页深处
  byText(root, '.avatar-picker__row', '照片生成').click();
  const section = root.querySelector('.avatar-picker__photo');
  assert.equal(section.hidden, false);
  assert.match(section.textContent, /本人|肖像本人/);
  assert.match(section.textContent, /只存手机本地/);
  const consent = section.querySelector('.avatar-picker__consent input');
  const uploadBtn = section.querySelector('.avatar-picker__photo-btn');
  const genBtn = section.querySelector('.avatar-picker__gen-btn');
  // 未勾选：上传与生成双禁用，强行点生成也不调用
  assert.equal(consent.checked, false);
  assert.equal(uploadBtn.disabled, true);
  assert.equal(genBtn.disabled, true);
  genBtn.click();
  assert.equal(calls, 0);
  // 勾选后上传可用；上传入账原图
  consent.checked = true;
  consent.dispatchEvent({ type: 'change' });
  assert.equal(uploadBtn.disabled, false);
  assert.equal(genBtn.disabled, true, '未上传照片生成仍禁用');
  const file = [...section.querySelectorAll('input')].find(n => n.type === 'file');
  file.files = [{ name: 'photo.jpg' }];
  file.dispatchEvent({ type: 'change' });
  await tick(); await tick();
  assert.equal(store.photoSource()?.src, IMG);
  assert.equal(genBtn.disabled, false);
  // 费用确认后才生成：edits 参考图=原图，4 张多状态。
  // 拼图回归钉：逐状态单独调用、每状态 n=1（旧法一次 n=4 +
  // 「四种状态各一张」实测每张双人拼图）；总价仍 4×0.143 不变。
  genBtn.click();
  assert.equal(calls, 0, '未确认费用绝不调用');
  assert.match(section.querySelector('.avatar-picker__confirm-tx').textContent,
    /逐张生成/);
  assert.match(section.querySelector('.avatar-picker__confirm-tx').textContent,
    /约 ¥0\.572/);
  assert.match(section.querySelector('.avatar-picker__confirm-tx').textContent,
    /和一次生成 4 张一样，不多花钱/);
  section.querySelector('.avatar-picker__confirm-yes').click();
  for (let i = 0; i < 16; i++) await tick();
  assert.equal(calls, 4, '四种状态四次单独调用');
  const stateWords = ['待机', '思考', '说话', '开心'];
  allArgs.forEach((args, i) => {
    assert.deepEqual(args.referenceImages, [IMG]);
    assert.equal(args.count, 1, `第 ${i + 1} 次调用 n=1`);
    assert.match(args.prompt, /画面中只有一个人，不要拼图\/分屏\/多格/);
    assert.doesNotMatch(args.prompt, /四种状态各一张/);
    assert.ok(args.prompt.includes(stateWords[i]),
      `第 ${i + 1} 条提示词只讲「${stateWords[i]}」`);
    for (const other of stateWords.filter(w => w !== stateWords[i])) {
      assert.ok(!args.prompt.includes(other),
        `第 ${i + 1} 条提示词不混入「${other}」状态`);
    }
  });
  assert.equal(store.getState().generated.filter(g => g.origin === 'photo').length, 4);
  assert.match(root.querySelector('.avatar-picker__status').textContent,
    /已生成 4 张/);
  assert.doesNotMatch(root.querySelector('.avatar-picker__status').textContent,
    /¥/, '成功回执不带金额');
  assert.equal(store.currentAssistant().kind, 'generated');
  assert.equal(store.currentAssistant().photoGenerated, true);
  assert.match(root.querySelector('.avatar-picker__status').textContent, /已生成 4 张/);
  // 一键彻底删除：两段确认后原图+生成图全清、回落预设、同意复位
  const delBtn = section.querySelector('.avatar-picker__photo-del');
  assert.equal(delBtn.hidden, false);
  delBtn.click();
  assert.ok(store.photoSource(), '第一下只武装确认，不删');
  delBtn.click();
  assert.equal(store.photoSource(), null);
  assert.equal(store.getState().generated.filter(g => g.origin === 'photo').length, 0);
  assert.equal(store.currentAssistant().kind, 'preset');
  assert.equal(consent.checked, false);
  handle.destroy();
});

test('照片生成：中途状态失败停调用、已付费的图保存不丢', async () => {
  const store = freshStore({});
  store.setPhotoSource(IMG, { consent: true });
  const root = freshRoot();
  let calls = 0;
  const handle = mountAvatarPicker(root, {
    mode: 'assistant', theme: 'xiaotao', store,
    llm: { cfg: { providerId: 'minimax-cn' }, privateMode: false },
    deps: {
      generateAvatarImages: async (args) => {
        calls++;
        assert.equal(args.count, 1);
        if (calls === 2) throw new Error('被限流了（429）');
        return { images: [{ dataUrl: IMG }], costCny: 0.143 };
      },
      estimateAvatarSetCost: n => Math.round(n * 0.143 * 1000) / 1000,
      imageGenCapability: () => ({ supported: true, reason: '可生图' }),
      fileToSquareDataUrl: async () => IMG,
      imageToSquareDataUrl: async src => src,
    },
  });
  openProfile(root); // 生图/照片工具在资料页深处
  byText(root, '.avatar-picker__row', '照片生成').click();
  const section = root.querySelector('.avatar-picker__photo');
  const consent = section.querySelector('.avatar-picker__consent input');
  consent.checked = true;
  consent.dispatchEvent({ type: 'change' });
  section.querySelector('.avatar-picker__gen-btn').click();
  section.querySelector('.avatar-picker__confirm-yes').click();
  for (let i = 0; i < 16; i++) await tick();
  assert.equal(calls, 2, '第二个状态失败后不再继续调用计费');
  assert.equal(store.getState().generated.filter(g => g.origin === 'photo').length, 1,
    '已生成的那张已保存');
  assert.match(root.querySelector('.avatar-picker__status').textContent,
    /已生成 1\/4 张并保存.*思考.*没生成成/);
  handle.destroy();
});

test('照片生成 store 硬闸：无 consent 原图拒绝入账', () => {
  const store = freshStore({});
  assert.throws(() => store.setPhotoSource(IMG), /肖像本人同意/);
  assert.throws(() => store.setPhotoSource(IMG, { consent: false }), /肖像本人同意/);
  assert.equal(store.photoSource(), null);
  store.setPhotoSource(IMG, { consent: true });
  assert.equal(store.photoSource().src, IMG);
  const r = store.clearPhotoGen();
  assert.equal(r.removedPhoto, true);
  assert.equal(store.photoSource(), null);
});
