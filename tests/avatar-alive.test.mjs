// 活化波钉子：七状态 / arch 形状 / 状态推导优先级与事件过期。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountAvatarStage, AVATAR_STATES, AVATAR_SHAPES } =
  await import('../src/components/avatar-stage.js');
const { deriveAvatarState, avatarEvent, contentEventState } =
  await import('../src/modules/avatar-state.js');

function host() {
  document.body.replaceChildren();
  const el = document.createElement('div');
  document.body.append(el);
  return el;
}

test('十三状态齐全：原七态 + 逐句情绪六小表情', () => {
  assert.deepEqual([...AVATAR_STATES],
    ['idle', 'thinking', 'speaking', 'happy', 'shy', 'jealous', 'love',
     'laugh', 'surprised', 'sad', 'angry', 'troubled', 'sleepy']);
  const el = host();
  const stage = mountAvatarStage(el, { src: 'a.jpg' });
  for (const state of AVATAR_STATES) {
    stage.update({ state });
    assert.equal(el.querySelector('.avatar-stage').dataset.state, state);
  }
  stage.destroy();
});

test('shape arch/circle 切换，非法 shape 抛 RangeError 不猜', () => {
  assert.deepEqual([...AVATAR_SHAPES], ['circle', 'arch']);
  const el = host();
  const stage = mountAvatarStage(el, { src: 'a.jpg', shape: 'arch' });
  const root = el.querySelector('.avatar-stage');
  assert.ok(root.classList.contains('avatar-stage--shape-arch'));
  assert.equal(root.dataset.shape, 'arch');
  stage.update({ shape: 'circle' });
  assert.ok(root.classList.contains('avatar-stage--shape-circle'));
  assert.throws(() => stage.update({ shape: 'square' }), RangeError);
  assert.throws(() => mountAvatarStage(host(), { shape: 'blob' }), RangeError);
  stage.destroy();
});

test('derive 优先级：speaking > busy > 事件 > needYou > idle', () => {
  const now = 1_000_000;
  const ev = avatarEvent('shy', 4000, now);
  assert.equal(deriveAvatarState({ speaking: true, busy: true, event: ev }, now), 'speaking');
  assert.equal(deriveAvatarState({ busy: true, event: ev }, now), 'thinking');
  assert.equal(deriveAvatarState({ event: ev, needYou: true }, now), 'shy');
  assert.equal(deriveAvatarState({ needYou: true }, now), 'idle'); // 惦记≠忙碌
  assert.equal(deriveAvatarState({}, now), 'idle');
  assert.equal(deriveAvatarState(null, now), 'idle');
});

test('事件过期回落 idle，ttl 钳制 1–8s，非法事件态抛错', () => {
  const now = 1_000_000;
  const ev = avatarEvent('love', 4000, now);
  assert.equal(deriveAvatarState({ event: ev }, now + 3999), 'love');
  assert.equal(deriveAvatarState({ event: ev }, now + 4001), 'idle');
  assert.equal(avatarEvent('happy', 999_999, now).until, now + 8000);
  assert.equal(avatarEvent('happy', 1, now).until, now + 1000);
  assert.throws(() => avatarEvent('idle'), RangeError);
  assert.throws(() => avatarEvent('speaking'), RangeError); // angry 已是逐句小表情事件态
});

test('内容触发：夸她害羞、提别人吃醋、无关话不触发', () => {
  assert.equal(contentEventState('你真好看'), 'shy');
  assert.equal(contentEventState('抱抱'), 'shy');
  assert.equal(contentEventState('我前女友也这样'), 'jealous');
  assert.equal(contentEventState('豆包比你聪明'), 'jealous');
  assert.equal(contentEventState('今天天气不错'), null);
  assert.equal(contentEventState(''), null);
});
