// 逐句情绪段 + 时间场景钉子（吸收 muse-talk 机制，Apache-2.0 重写）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-shim.mjs';

installDom();
const {
  EMOTIONS, avatarStateForEmotion, classifySentenceEmotion,
  splitEmotionSegments, latestEmotion,
  sceneForHour, resolveScene, nextSceneOverride,
  readSceneOverride, writeSceneOverride, SCENE_OVERRIDE_KEY,
} = await import('../src/modules/expression.js');
const { deriveAvatarState, expressionEvent, AVATAR_STATES } =
  await import('../src/modules/avatar-state.js');
const { mountAvatarStage } = await import('../src/components/avatar-stage.js');

test('十情绪齐全，neutral->idle 其余同名状态，非法抛错', () => {
  assert.deepEqual([...EMOTIONS], [
    'neutral', 'happy', 'laugh', 'shy', 'surprised',
    'sad', 'angry', 'thinking', 'troubled', 'sleepy',
  ]);
  assert.equal(avatarStateForEmotion('neutral'), 'idle');
  for (const e of EMOTIONS.slice(1)) {
    assert.equal(avatarStateForEmotion(e), e);
    assert.ok(AVATAR_STATES.includes(e), e);
  }
  assert.throws(() => avatarStateForEmotion('ecstatic'), RangeError);
});

test('逐句分类：强线索才切，普通句克制回 neutral', () => {
  assert.equal(classifySentenceEmotion('哈哈哈笑死我了'), 'laugh');
  assert.equal(classifySentenceEmotion('别逗我，人家害羞了'), 'shy');
  assert.equal(classifySentenceEmotion('哇，真的吗？'), 'surprised');
  assert.equal(classifySentenceEmotion('对不起，让你难过了'), 'sad');
  assert.equal(classifySentenceEmotion('哼！不许你这样'), 'angry');
  assert.equal(classifySentenceEmotion('这个有点难办，头大'), 'troubled');
  assert.equal(classifySentenceEmotion('让我想想，查一下'), 'thinking');
  assert.equal(classifySentenceEmotion('好困，想睡了'), 'sleepy');
  assert.equal(classifySentenceEmotion('太好啦，我好开心'), 'happy');
  assert.equal(classifySentenceEmotion('好的，文件已经生成。'), 'neutral');
  assert.equal(classifySentenceEmotion('收到！马上处理！'), 'neutral'); // 感叹号不算开心
  assert.equal(classifySentenceEmotion(''), 'neutral');
});

test('逐句情绪段：切句/合并同情绪/段数钳制不丢字', () => {
  const segs = splitEmotionSegments('哈哈哈。太好啦，我好开心！文件生成好了。');
  assert.deepEqual(segs.map(s => s.emotion), ['laugh', 'happy', 'neutral']);
  assert.equal(segs.map(s => s.text).join(''), '哈哈哈。太好啦，我好开心！文件生成好了。');
  const merged = splitEmotionSegments('好开心。太好啦。');
  assert.equal(merged.length, 1);
  assert.equal(merged[0].state, 'happy');
  const many = splitEmotionSegments('一。哈哈。二。哇！三。好困。四。', { maxSegments: 3 });
  assert.equal(many.length, 3);
  assert.equal(many.map(s => s.text).join(''), '一。哈哈。二。哇！三。好困。四。');
  assert.deepEqual(splitEmotionSegments(''), []);
});

test('流式尾巴情绪取最后一句', () => {
  assert.equal(latestEmotion('文件好了。哈哈哈'), 'laugh');
  assert.equal(latestEmotion('哈哈哈。文件好了。'), 'neutral');
  assert.equal(latestEmotion(''), 'neutral');
});

test('derive：逐句表情盖过 speaking，过期回落 speaking', () => {
  const now = 1_000_000;
  const ev = expressionEvent('laugh', 2600, now);
  assert.equal(deriveAvatarState({ speaking: true, busy: true, expression: ev }, now), 'laugh');
  assert.equal(deriveAvatarState({ speaking: true, expression: ev }, now + 2601), 'speaking');
  assert.equal(deriveAvatarState({ busy: true, expression: ev }, now + 2601), 'thinking');
  assert.throws(() => expressionEvent('speaking'), RangeError);
  assert.throws(() => expressionEvent('nope'), RangeError);
  // ttl 钳制 0.8–6s
  assert.equal(expressionEvent('shy', 99999, now).until - now, 6000);
  assert.equal(expressionEvent('shy', 1, now).until - now, 800);
});

test('舞台：新表情状态可挂载，speaking 叠加层与 state 正交，图集预加载计数', () => {
  const el = document.createElement('div');
  document.body.append(el);
  const stage = mountAvatarStage(el, {
    src: 'a.jpg', state: 'laugh', speaking: true,
    statesSrc: { laugh: 'laugh.jpg', shy: 'shy.jpg', happy: 'laugh.jpg' },
  });
  const root = el.querySelector('.avatar-stage');
  assert.ok(root.classList.contains('avatar-stage--laugh'));
  assert.ok(root.classList.contains('is-speaking'));
  assert.equal(root.dataset.speaking, 'true');
  assert.equal(root.dataset.preloaded, '2'); // 去重后两张
  stage.update({ state: 'sleepy', speaking: false });
  assert.ok(root.classList.contains('avatar-stage--sleepy'));
  assert.ok(!root.classList.contains('is-speaking'));
  stage.destroy();
});

test('时间场景：6-16 昼 / 16-19 黄昏 / 其余夜，手动覆盖优先', () => {
  assert.equal(sceneForHour(6), 'day');
  assert.equal(sceneForHour(15), 'day');
  assert.equal(sceneForHour(16), 'dusk');
  assert.equal(sceneForHour(18), 'dusk');
  assert.equal(sceneForHour(19), 'night');
  assert.equal(sceneForHour(0), 'night');
  assert.equal(sceneForHour(25), 'night'); // 归一化 1 点
  assert.equal(resolveScene({ hour: 10, override: 'night' }), 'night');
  assert.equal(resolveScene({ hour: 10, override: 'auto' }), 'day');
  assert.equal(resolveScene({ hour: 10, override: 'bogus' }), 'day');
  assert.equal(nextSceneOverride('auto'), 'day');
  assert.equal(nextSceneOverride('day'), 'dusk');
  assert.equal(nextSceneOverride('dusk'), 'night');
  assert.equal(nextSceneOverride('night'), 'auto');
});

test('场景覆盖存本地：读写/坏值回 auto', () => {
  const m = new Map();
  const storage = {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, v),
  };
  assert.equal(readSceneOverride(storage), 'auto');
  assert.equal(writeSceneOverride(storage, 'dusk'), true);
  assert.equal(m.get(SCENE_OVERRIDE_KEY), 'dusk');
  assert.equal(readSceneOverride(storage), 'dusk');
  writeSceneOverride(storage, 'bogus');
  assert.equal(readSceneOverride(storage), 'auto');
  assert.equal(readSceneOverride(null), 'auto');
});
