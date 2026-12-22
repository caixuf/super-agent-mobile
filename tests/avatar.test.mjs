// avatar 形象单源模块（v1.1 线 A）：预设/上传/生成图集/用户头像
// 昵称/亲密程度，持久化上限与事务回滚钉子。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createAvatarStore, ASSISTANT_PRESETS, USER_AVATAR_PRESETS,
  userPresetSrc, squareCropRect, isImageDataUrl,
  AVATAR_STORAGE_KEY, INTIMACY_STORAGE_KEY,
  MAX_IMAGE_DATA_URL, MAX_GENERATED,
} from '../src/modules/avatar.js';

function fakeStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
    _map: m,
  };
}
const IMG = 'data:image/jpeg;base64,' + 'A'.repeat(400);

test('预设八形象齐全且无未成年表述，澜姐绑暗色槽位', () => {
  assert.deepEqual(ASSISTANT_PRESETS.map(p => p.id),
    ['xiaotao', 'lanjie', 'tu-er', 'xiao-emo', 'qingchun', 'tangtang', 'shuangxu', 'nuanjie']);
  for (const p of ASSISTANT_PRESETS) {
    assert.ok(p.name && p.tag && p.persona && p.avatarSrc && p.heroSrc, p.id);
    assert.doesNotMatch(`${p.name}${p.tag}${p.persona}`, /萝莉|幼|未成年|少女/);
  }
  assert.equal(ASSISTANT_PRESETS[1].theme, 'nova');
  assert.equal(ASSISTANT_PRESETS[0].theme, 'xiaotao');
});

test('默认形象随已存主题：nova->澜姐，小桃->小桃', () => {
  const dark = createAvatarStore({ storage: fakeStorage({ sa_theme: 'nova' }) });
  assert.equal(dark.currentAssistant().name, '澜姐');
  const light = createAvatarStore({ storage: fakeStorage({}) });
  assert.equal(light.currentAssistant().name, '小桃');
});

test('setPreset 持久化 + subscribe 通知 + 人设随形象', () => {
  const storage = fakeStorage({});
  const store = createAvatarStore({ storage });
  const seen = [];
  const unsub = store.subscribe(s => seen.push(s.presetId));
  store.setPreset('lanjie');
  assert.equal(store.currentAssistant().name, '澜姐');
  assert.match(store.personaPrompt(), /澜姐.*御姐/);
  assert.deepEqual(seen, ['lanjie']);
  const reloaded = createAvatarStore({ storage });
  assert.equal(reloaded.currentAssistant().presetId, 'lanjie');
  assert.ok(storage._map.has(AVATAR_STORAGE_KEY));
  unsub();
  store.setPreset('xiaotao');
  assert.deepEqual(seen, ['lanjie'], '退订后不再通知');
  assert.throws(() => store.setPreset('nope'), /没有这个预设/);
});

test('custom 上传：校验图片与上限，名字人设跟随预设', () => {
  const store = createAvatarStore({ storage: fakeStorage({ sa_theme: 'nova' }) });
  store.setCustom(IMG);
  const a = store.currentAssistant();
  assert.equal(a.kind, 'custom');
  assert.equal(a.src, IMG);
  assert.equal(a.name, '澜姐');
  assert.throws(() => store.setCustom('https://x/y.jpg'), /不是可用的图片/);
  assert.throws(
    () => store.setCustom('data:image/jpeg;base64,' + 'A'.repeat(MAX_IMAGE_DATA_URL)),
    /太大了/);
});

test('生成图集：入账/点选/删除/上限淘汰最旧非在用', () => {
  const store = createAvatarStore({ storage: fakeStorage({}) });
  const ids = store.addGenerated([IMG, IMG], { prompt: '御姐' });
  assert.equal(ids.length, 2);
  assert.equal(store.currentAssistant().kind, 'preset', '未点选不擅自启用');
  store.selectGenerated(ids[1]);
  assert.equal(store.currentAssistant().kind, 'generated');
  store.removeGenerated(ids[1]);
  assert.equal(store.currentAssistant().kind, 'preset', '删在用图回落预设不破图');
  for (let i = 0; i < MAX_GENERATED + 3; i++) store.addGenerated([IMG]);
  assert.ok(store.getState().generated.length <= MAX_GENERATED);
});

test('配额爆：先淘汰旧生成图重试，仍爆事务回滚抛错', () => {
  const inner = fakeStorage({});
  let budget = Infinity;
  const storage = {
    getItem: k => inner.getItem(k),
    removeItem: k => inner.removeItem(k),
    setItem: (k, v) => {
      if (String(v).length > budget) throw new Error('QuotaExceeded');
      inner.setItem(k, v);
    },
  };
  const store = createAvatarStore({ storage });
  store.addGenerated([IMG, IMG, IMG]);
  budget = 900; // 只够存下约一张图的状态
  store.setPreset('lanjie'); // 靠淘汰旧图落盘成功
  assert.equal(store.currentAssistant().presetId, 'lanjie');
  assert.ok(store.getState().generated.length < 3);
  budget = 10; // 怎么淘汰都存不下
  assert.throws(() => store.setPreset('xiaotao'), /空间不够/);
  assert.equal(store.currentAssistant().presetId, 'lanjie', '回滚：内存态不变');
});

test('用户头像昵称：预设渐变字/上传/生成/恢复默认', () => {
  const store = createAvatarStore({ storage: fakeStorage({}) });
  assert.equal(store.currentUser().name, '我');
  store.setUserName('老李');
  assert.equal(store.currentUser().name, '老李');
  assert.match(store.personaPrompt(), /老李/);
  const src = store.currentUser().src;
  assert.match(decodeURIComponent(src), /老/);
  store.setUserPreset(USER_AVATAR_PRESETS[2].id);
  assert.equal(store.currentUser().presetId, USER_AVATAR_PRESETS[2].id);
  store.setUserCustom(IMG);
  assert.equal(store.currentUser().src, IMG);
  store.setUserGenerated(IMG);
  assert.equal(store.currentUser().kind, 'generated');
  store.resetUser();
  assert.equal(store.currentUser().name, '我');
  assert.equal(store.currentUser().kind, 'preset');
  assert.throws(() => store.setUserPreset('nope'), /没有这个预设头像/);
});

test('亲密程度：默认 assistant，companion 落 sa_intimacy_mode 并进人设', () => {
  const storage = fakeStorage({});
  const store = createAvatarStore({ storage });
  assert.equal(store.getIntimacy(), 'assistant');
  assert.doesNotMatch(store.personaPrompt(), /暧昧陪伴/);
  store.setIntimacy('companion');
  assert.deepEqual(JSON.parse(storage._map.get(INTIMACY_STORAGE_KEY)),
    { v: 2, modes: { xiaotao: 'companion' } }); // 模式归当前 bot
  assert.match(store.personaPrompt(), /暧昧陪伴/);
  const reloaded = createAvatarStore({ storage });
  assert.equal(reloaded.getIntimacy(), 'companion');
  assert.throws(() => store.setIntimacy('wild'), /亲密程度只能是/);
});

test('存坏数据回默认不炸；指向不存在的图回落预设', () => {
  const bad = createAvatarStore({ storage: fakeStorage({ [AVATAR_STORAGE_KEY]: '{oops' }) });
  assert.equal(bad.currentAssistant().name, '小桃');
  const ghost = createAvatarStore({
    storage: fakeStorage({
      [AVATAR_STORAGE_KEY]: JSON.stringify({
        assistantKind: 'generated', generatedId: 'ghost', generated: [],
        presetId: 'lanjie', userKind: 'custom', userCustomSrc: '',
      }),
    }),
  });
  assert.equal(ghost.currentAssistant().kind, 'preset');
  assert.equal(ghost.currentAssistant().name, '澜姐');
  assert.equal(ghost.currentUser().kind, 'preset');
});

test('squareCropRect / isImageDataUrl / userPresetSrc 纯函数', () => {
  assert.deepEqual(squareCropRect(1000, 1000), { x: 0, y: 0, side: 1000 });
  const r = squareCropRect(800, 1600);
  assert.equal(r.side, 800);
  assert.ok(r.y >= 0 && r.y + r.side <= 1600);
  assert.ok(isImageDataUrl(IMG));
  assert.ok(!isImageDataUrl('data:text/html;base64,AAAA'));
  assert.match(userPresetSrc('wine-gold', '飞'), /^data:image\/svg\+xml/);
});
