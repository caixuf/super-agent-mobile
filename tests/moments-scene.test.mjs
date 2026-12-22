// 朋友圈主动发+场景生图回归（2026-12-22 拍板）：默认她主动发、
// 场景生图自动开（费用明示可关）、事件触发、失败回落预设图。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createMoments, sceneForMoment, scenePrompt, MOMENT_SCENES,
} from '../src/modules/moments.js';

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}
const T0 = new Date(2026, 11, 22, 10, 0, 0).getTime();
const H = 3600_000;

test('默认主动发+场景生图开，开关可关且落盘', () => {
  const st = memStorage();
  const mm = createMoments({ storage: st, now: () => T0 });
  assert.equal(mm.snapshot().auto, true);
  assert.equal(mm.snapshot().sceneImage, true);
  mm.setSceneImage(false);
  const mm2 = createMoments({ storage: st, now: () => T0 });
  assert.equal(mm2.snapshot().sceneImage, false);
});

test('场景按情绪/类型选，prompt 带人设一致性+场景+无文字', () => {
  assert.equal(sceneForMoment({ kind: 'miss', period: 'night' }), 'window');
  assert.ok(['seaside', 'cafe', 'garden'].includes(
    sceneForMoment({ kind: 'mood', mood: 'happy', seed: 1 })));
  assert.equal(sceneForMoment({ kind: 'daily', mood: 'low' }), 'study');
  for (const id of ['cafe', 'seaside', 'study', 'night-market']) {
    assert.ok(MOMENT_SCENES[id], `场景池含 ${id}`);
  }
  const prompt = scenePrompt('lanjietest', 'cafe', { kind: 'celebrate', mode: 'companion' });
  assert.match(prompt, /咖啡馆/);
  assert.match(prompt, /无文字无水印/);
  assert.match(scenePrompt('lanjie', 'seaside', {}), /澜姐/);
});

test('发帖带场景，生成回填贴图，失败回落预设明说', () => {
  const mm = createMoments({ storage: memStorage(), now: () => T0 });
  const r = mm.maybeAuto({ personaId: 'xiaotao', mode: 'companion', image: 'assets/x.jpg', mood: 'happy' });
  assert.equal(r.ok, true);
  assert.ok(MOMENT_SCENES[r.post.scene]);
  assert.equal(r.post.imageStatus, 'preset');
  mm.markGenerating(r.post.id);
  assert.equal(mm.list()[0].imageStatus, 'generating');
  const ok = mm.attachSceneImage(r.post.id, 'data:image/jpeg;base64,AAAA', 'generated');
  assert.equal(ok.ok, true);
  assert.equal(mm.list()[0].imageStatus, 'generated');
  assert.match(mm.list()[0].imageData, /^data:image\//);
  const bad = mm.attachSceneImage(r.post.id, '', 'fallback');
  assert.equal(bad.ok, true);
  assert.equal(mm.list()[0].imageStatus, 'fallback');
});

test('事件触发：任务完成当天发庆祝、同日同类去重、闸内入队顺延', () => {
  let now = T0;
  const mm = createMoments({ storage: memStorage(), now: () => now });
  assert.equal(mm.maybeAuto({ personaId: 'xiaotao' }).ok, true); // 日常自动已发
  now += 3 * H;
  const ev = mm.maybeAuto({
    personaId: 'xiaotao', mode: 'companion',
    event: { type: 'task-done', title: '「报表」办完啦' },
  });
  assert.equal(ev.ok, true, '重要事件绕每日自动一条');
  assert.equal(ev.post.kind, 'celebrate');
  assert.equal(ev.post.trigger, 'task-done');
  assert.match(ev.post.text, /报表/);
  now += 3 * H;
  const dup = mm.maybeAuto({
    personaId: 'xiaotao', event: { type: 'task-done', title: '又一件' },
  });
  assert.equal(dup.ok, false);
  assert.equal(dup.reason, 'event-deduped');
  // 情绪高点事件
  const emo = mm.maybeAuto({
    personaId: 'xiaotao', mode: 'companion',
    event: { type: 'emotion-high', mood: 'happy' },
  });
  assert.equal(emo.ok, true);
  assert.equal(emo.post.kind, 'mood');
});

test('事件入队：queueEvent 后 maybeAuto 补发，自动关时不发', () => {
  const mm = createMoments({ storage: memStorage(), now: () => T0 });
  mm.queueEvent('qingchun', 'anniversary', '今天是个值得纪念的日子');
  const r = mm.maybeAuto({ personaId: 'qingchun', mode: 'companion' });
  assert.equal(r.ok, true);
  assert.equal(r.post.trigger, 'anniversary');
  mm.setAuto(false);
  mm.queueEvent('qingchun', 'schedule', '「晨会」快开始啦');
  assert.equal(mm.maybeAuto({ personaId: 'qingchun' }).reason, 'auto-off');
});
