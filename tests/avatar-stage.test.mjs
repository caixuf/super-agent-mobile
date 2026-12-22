// avatar-stage DOM 钉子（v1.1 线 C）：状态类切换 / destroy 清理 /
// reduced-motion 与 animate=false 静帧 / src 与 statesSrc 换图交叉淡化 /
// 页面 hidden 暂停 / CSS 性能纪律（只动 transform/opacity、零硬编码色）。
// DOM 为 tests/dom-shim.mjs 最小实现；视觉验收走真 Chromium 截图
// （report/avatar-v11/shots/stage-*.png）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountAvatarStage, AVATAR_STATES } =
  await import('../src/components/avatar-stage.js');

function host() {
  document.body.replaceChildren();
  document.hidden = false;
  const el = document.createElement('div');
  document.body.append(el);
  return el;
}
const rootOf = el => el.querySelector('.avatar-stage');
const frontOf = el => el.querySelector('.avatar-stage__img.is-front');
const backOf = el => el.querySelector('.avatar-stage__img.is-hidden');

test('mount 默认 idle：骨架分层齐全、src 落正面图层、aria 名默认', () => {
  const el = host();
  const stage = mountAvatarStage(el, { src: 'a.jpg' });
  const root = rootOf(el);
  assert.ok(root, '舞台根节点已挂载');
  assert.ok(root.classList.contains('avatar-stage--idle'));
  assert.equal(root.dataset.state, 'idle');
  assert.equal(root.dataset.motion, 'animated');
  assert.equal(root.getAttribute('role'), 'img');
  assert.equal(root.getAttribute('aria-label'), '助手形象');
  for (const layer of ['halo', 'waves', 'ring', 'figure', 'breathe',
    'blink', 'blush', 'sheen', 'vignette', 'dots', 'sparkles']) {
    assert.ok(el.querySelector(`.avatar-stage__${layer}`), `缺图层 ${layer}`);
  }
  assert.equal(el.querySelectorAll('.avatar-stage__dots i').length, 3);
  assert.equal(el.querySelectorAll('.avatar-stage__sparkles i').length, 6);
  assert.equal(frontOf(el).src, 'a.jpg');
  assert.equal(backOf(el).getAttribute('src'), null);
  stage.destroy();
});

test('四状态切换：状态类与 data-state 同步，互斥不叠加', () => {
  const el = host();
  const stage = mountAvatarStage(el, { src: 'a.jpg' });
  for (const state of AVATAR_STATES) {
    stage.update({ state });
    const root = rootOf(el);
    assert.ok(root.classList.contains(`avatar-stage--${state}`), state);
    assert.equal(root.dataset.state, state);
    const on = AVATAR_STATES.filter(s => root.classList.contains(`avatar-stage--${s}`));
    assert.deepEqual(on, [state], '同时只能有一个状态类');
  }
  stage.destroy();
});

test('非法 state 明说抛错（mount 与 update），不静默猜', () => {
  const el = host();
  assert.throws(() => mountAvatarStage(el, { src: 'a.jpg', state: 'listening' }),
    RangeError);
  const stage = mountAvatarStage(el, { src: 'a.jpg' });
  assert.throws(() => stage.update({ state: '' }), RangeError);
  assert.equal(rootOf(el).dataset.state, 'idle', '抛错后旧状态不被污染');
  stage.destroy();
});

test('size：数字按 px、字符串原样、不传不写变量', () => {
  const el = host();
  const stage = mountAvatarStage(el, { src: 'a.jpg', size: 180 });
  assert.equal(rootOf(el).style.getPropertyValue('--avatar-size'), '180px');
  stage.update({ size: 'min(72vw, 320px)' });
  assert.equal(rootOf(el).style.getPropertyValue('--avatar-size'), 'min(72vw, 320px)');
  stage.update({ size: null });
  assert.equal(rootOf(el).style.getPropertyValue('--avatar-size'), '');
  stage.destroy();
});

test('animate=false 全关：is-static + 换图瞬时切换无交叉淡化', () => {
  const el = host();
  const stage = mountAvatarStage(el, { src: 'a.jpg', animate: false });
  assert.ok(rootOf(el).classList.contains('is-static'));
  assert.equal(rootOf(el).dataset.motion, 'static');
  stage.update({ src: 'b.jpg' });
  assert.equal(frontOf(el).src, 'b.jpg', '静帧直接换正面图');
  assert.equal(backOf(el).getAttribute('src'), null);
  assert.ok(!rootOf(el).classList.contains('is-crossfading'));
  stage.update({ animate: true });
  assert.ok(!rootOf(el).classList.contains('is-static'));
  stage.destroy();
});

test('prefers-reduced-motion：mount 即静帧，媒体变化实时跟随', () => {
  const el = host();
  const listeners = new Set();
  const mql = {
    matches: true,
    addEventListener: (_, fn) => listeners.add(fn),
    removeEventListener: (_, fn) => listeners.delete(fn),
  };
  const original = globalThis.matchMedia;
  globalThis.matchMedia = () => mql;
  try {
    const stage = mountAvatarStage(el, { src: 'a.jpg', animate: true });
    assert.ok(rootOf(el).classList.contains('is-static'),
      'reduced-motion 压过 animate=true');
    assert.equal(listeners.size, 1);
    mql.matches = false;
    for (const fn of listeners) fn();
    assert.ok(!rootOf(el).classList.contains('is-static'));
    stage.destroy();
    assert.equal(listeners.size, 0, 'destroy 摘媒体监听');
  } finally {
    globalThis.matchMedia = original;
  }
});

test('src 换图交叉淡化：back 层 load 后淡入，transitionend 落定正面', () => {
  const el = host();
  const stage = mountAvatarStage(el, { src: 'a.jpg' });
  stage.update({ src: 'b.jpg' });
  assert.equal(frontOf(el).src, 'a.jpg', '淡化前旧图仍在正面');
  assert.equal(backOf(el).src, 'b.jpg');
  assert.ok(!backOf(el).classList.contains('is-crossfading'), 'load 前不淡');
  dom.fire(backOf(el), 'load');
  dom.flushRaf();
  assert.ok(backOf(el).classList.contains('is-crossfading'));
  assert.ok(rootOf(el).classList.contains('is-crossfading'));
  dom.fire(backOf(el), 'transitionend');
  assert.equal(frontOf(el).src, 'b.jpg', '落定后新图转正面');
  assert.equal(backOf(el).getAttribute('src'), null, 'back 层清空待下次');
  assert.ok(!rootOf(el).classList.contains('is-crossfading'));
  stage.destroy();
});

test('换图加载失败：保留旧图 + data-img-error 明说，不闪白', () => {
  const el = host();
  const stage = mountAvatarStage(el, { src: 'a.jpg' });
  stage.update({ src: 'broken.jpg' });
  dom.fire(backOf(el), 'error');
  assert.equal(frontOf(el).src, 'a.jpg');
  assert.equal(rootOf(el).dataset.imgError, 'true');
  assert.equal(backOf(el).getAttribute('src'), null);
  stage.update({ src: 'c.jpg' });
  dom.fire(backOf(el), 'load');
  dom.flushRaf();
  dom.fire(backOf(el), 'transitionend');
  assert.equal(frontOf(el).src, 'c.jpg');
  assert.equal(rootOf(el).dataset.imgError, undefined, '换好后清错误标记');
  stage.destroy();
});

test('statesSrc 图集：按状态换图，缺图状态回落 src', () => {
  const el = host();
  const stage = mountAvatarStage(el, {
    src: 'base.jpg',
    animate: false, // 静帧瞬时切换，钉图集选择逻辑本身
    statesSrc: { thinking: 'think.jpg', happy: 'happy.jpg' },
  });
  assert.equal(frontOf(el).src, 'base.jpg', 'idle 无图集回落 src');
  stage.update({ state: 'thinking' });
  assert.equal(frontOf(el).src, 'think.jpg');
  stage.update({ state: 'speaking' });
  assert.equal(frontOf(el).src, 'base.jpg', 'speaking 缺图回落');
  stage.update({ state: 'happy' });
  assert.equal(frontOf(el).src, 'happy.jpg');
  stage.update({ statesSrc: null, state: 'thinking' });
  assert.equal(frontOf(el).src, 'base.jpg', '撤图集后回落 src');
  stage.destroy();
});

test('无 src 占位与 alt="" 纯装饰语义', () => {
  const el = host();
  const stage = mountAvatarStage(el, { alt: '' });
  assert.ok(frontOf(el).classList.contains('is-empty'));
  assert.equal(frontOf(el).getAttribute('src'), null);
  assert.equal(rootOf(el).getAttribute('aria-hidden'), 'true');
  assert.equal(rootOf(el).getAttribute('role'), null);
  stage.update({ src: 'a.jpg', alt: '澜姐' });
  assert.equal(frontOf(el).src, 'a.jpg');
  assert.equal(rootOf(el).getAttribute('aria-label'), '澜姐');
  assert.equal(rootOf(el).getAttribute('aria-hidden'), null);
  stage.destroy();
});

test('页面 hidden 暂停、可见恢复', () => {
  const el = host();
  const stage = mountAvatarStage(el, { src: 'a.jpg' });
  document.hidden = true;
  dom.fire(document, 'visibilitychange');
  assert.ok(rootOf(el).classList.contains('is-paused'));
  document.hidden = false;
  dom.fire(document, 'visibilitychange');
  assert.ok(!rootOf(el).classList.contains('is-paused'));
  stage.destroy();
});

test('destroy 清理：摘节点、摘监听、update 变 no-op、重复 destroy 安全', () => {
  const el = host();
  const stage = mountAvatarStage(el, { src: 'a.jpg' });
  const root = rootOf(el);
  stage.destroy();
  assert.equal(rootOf(el), null, '根节点已摘除');
  assert.equal(el.children.length, 0);
  document.hidden = true;
  dom.fire(document, 'visibilitychange'); // 不抛错、不复活
  assert.ok(!root.classList.contains('is-paused'), 'destroy 后不再响应 visibility');
  stage.update({ state: 'happy', src: 'b.jpg' });
  assert.equal(el.children.length, 0, 'destroy 后 update 不重挂');
  stage.destroy();
  document.hidden = false;
});

test('CSS 纪律：零硬编码色、关键帧只动 transform/opacity、无 blur/filter', () => {
  const css = readFileSync(
    new URL('../src/components/avatar-stage.css', import.meta.url), 'utf8');
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.deepEqual(bare.match(/#[0-9a-f]{3,8}\b/gi) ?? [], [],
    '组件 CSS 禁硬编码 hex，颜色走 token');
  assert.ok(!/filter\s*:/.test(bare), '无 filter（大 blur 动画禁入）');
  assert.ok(!/box-shadow[^;]*;/.test(bare.replace(/box-shadow:\s*(var\(--shadow-m\)|none);/g, '')),
    '阴影只许静态 token 或 none（arch 去贴纸感）');
  // keyframes 收敛 motion.css 单份（R3 口径），组件 CSS 零私有
  assert.ok(!/@keyframes/.test(bare), '组件 CSS 零私有 keyframes');
  const motion = readFileSync(new URL('../src/styles/motion.css', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const keyframes = [...motion.matchAll(/@keyframes\s+(avatar-[\w-]+)\s*\{([\s\S]*?)\n\}/g)];
  assert.ok(keyframes.length >= 8, `关键帧数量 ${keyframes.length}`);
  for (const [, name, body] of keyframes) {
    const props = [...body.matchAll(/([a-z-]+)\s*:/g)].map(m => m[1]);
    for (const prop of props) {
      assert.ok(['transform', 'opacity'].includes(prop),
        `@keyframes ${name} 动了 ${prop}，只许 transform/opacity`);
    }
  }
  assert.match(bare, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(bare, /\.avatar-stage\.is-static/);
  assert.match(bare, /\.avatar-stage\.is-paused/);
  assert.match(bare, /overflow:\s*hidden/, '舞台裁切装饰层，不引入滚动条');
  for (const state of AVATAR_STATES) {
    if (state !== 'idle') assert.match(bare, new RegExp(`avatar-stage--${state}`));
  }
});

test('活形象视频：videoSrc 静音 loop poster=静帧，canplay 后淡入，hidden 暂停', () => {
  const el = host();
  const stage = mountAvatarStage(el, {
    src: 'assets/presets/tu-er-hero.jpg',
    videoSrc: 'assets/presets/tu-er-live.mp4',
  });
  const video = el.querySelector('.avatar-stage__video');
  assert.ok(video, '视频层已挂载');
  assert.equal(video.src, 'assets/presets/tu-er-live.mp4');
  assert.equal(video.muted, true);
  assert.equal(video.loop, true);
  assert.equal(video.poster, 'assets/presets/tu-er-hero.jpg');
  assert.ok(video.classList.contains('is-hidden'), 'canplay 前静帧先行');
  let plays = 0; let pauses = 0;
  video.play = () => { plays++; return Promise.resolve(); };
  video.pause = () => { pauses++; };
  video.dispatchEvent({ type: 'canplay' });
  assert.ok(!video.classList.contains('is-hidden'), 'canplay 后视频淡入');
  assert.ok(rootOf(el).classList.contains('is-live'));
  assert.ok(plays >= 1, 'canplay 后播放');
  document.hidden = true;
  document.dispatchEvent({ type: 'visibilitychange' });
  assert.ok(pauses >= 1, 'hidden 暂停视频');
  document.hidden = false;
  document.dispatchEvent({ type: 'visibilitychange' });
  stage.destroy();
  assert.equal(video.getAttribute('src'), null, 'destroy 释放视频源');
});

test('活形象视频：animate=false 不播只留静帧，error 回落静帧明说', () => {
  const el = host();
  const stage = mountAvatarStage(el, {
    src: 'a.jpg', videoSrc: 'v.mp4', animate: false,
  });
  const video = el.querySelector('.avatar-stage__video');
  assert.ok(video.classList.contains('is-hidden'));
  assert.ok(!rootOf(el).classList.contains('is-live'));
  stage.update({ animate: true });
  video.dispatchEvent({ type: 'error' });
  assert.ok(video.classList.contains('is-hidden'), '加载错回落静帧');
  assert.equal(rootOf(el).dataset.videoError, 'true');
  stage.destroy();
});
