// avatar25d 钉子：资产契约路径 / 五层深度 / 八视角吸附 / 手势消歧 /
// 表情映射 / 形变回弹 / fps 钩子 / 3D 入口保持禁用 / 台词禁模板不回退。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import {
  AVATAR25D_VIEWS, AVATAR25D_EXPRESSIONS, AVATAR25D_LAYERS,
  AVATAR25D_CROSSFADE_MS, AVATAR25D_ORBIT_THRESHOLD_PX,
  avatar25dViewPath, avatar25dExprPath, hasAvatar25dAssets,
  AVATAR25D_ORBIT_FRAMES, orbitFrameCount, hasOrbitFrames,
  orbitFramePath, orbitFrameIndex,
  normalizeAzimuth, nearestView, dragToAzimuth, classifyTouchGesture,
  layerOffsets, gazePose, shyDodge, expressionForTouch, blushLevel,
  squashAt, breathAt, createFpsCounter,
} from '../src/modules/avatar25d.js';

const comp = readFileSync(new URL('../src/components/touch-interact.js', import.meta.url), 'utf8');
const engine = readFileSync(new URL('../src/components/avatar25d.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/components/touch-interact.css', import.meta.url), 'utf8')
  + readFileSync(new URL('../src/components/avatar25d.css', import.meta.url), 'utf8');

test('资产契约：八视角+四表情路径与并行线约定一致', () => {
  assert.deepEqual(AVATAR25D_VIEWS.map(v => v.id),
    ['front', 'front-left45', 'left90', 'back-left135', 'back', 'back-right225', 'right90', 'front-right315']);
  assert.deepEqual(AVATAR25D_VIEWS.map(v => v.azimuth), [0, 45, 90, 135, 180, 225, 270, 315]);
  assert.equal(avatar25dViewPath('tangtang', 'left90'), 'assets/avatar25d/tangtang/view-left90.webp');
  assert.deepEqual([...AVATAR25D_EXPRESSIONS], ['calm', 'smile', 'shy', 'love']);
  assert.equal(avatar25dExprPath('tangtang', 'shy'), 'assets/avatar25d/tangtang/expr-shy.webp');
  assert.equal(hasAvatar25dAssets('tangtang'), true);
  assert.equal(hasAvatar25dAssets('xiaotao'), true); // 环绕帧序列在即可多视角
  assert.equal(hasAvatar25dAssets('lanjie'), false); // 澜姐无帧回落单图，不冒充
});

test('五层深度系数与设计稿一致，近层跟指针、背景反向', () => {
  assert.deepEqual(AVATAR25D_LAYERS.map(l => [l.id, l.depth]),
    [['bg', 4], ['body', 8], ['skirt', 14], ['hair', 18], ['face', 22]]);
  const o = Object.fromEntries(layerOffsets(1, 1).map(l => [l.id, l]));
  assert.equal(o.face.x, 22); assert.equal(o.body.x, 8);
  assert.ok(o.bg.x < 0); // 背景反向错出纵深
  assert.ok(Math.abs(o.face.y) < Math.abs(o.face.x)); // y 向克制
  assert.equal(layerOffsets(9, -9)[4].x, 22); // 指针钳制不飞出
});

test('方位角归一/八视角吸附/拖动换算', () => {
  assert.equal(normalizeAzimuth(-45), 315);
  assert.equal(normalizeAzimuth(405), 45);
  assert.equal(nearestView(22).id, 'front');
  assert.equal(nearestView(23).id, 'front-left45');
  assert.equal(nearestView(180).id, 'back');
  assert.equal(nearestView(359).id, 'front');
  assert.ok(dragToAzimuth(0, 216) > 89 && dragToAzimuth(0, 216) < 91); // 216px≈90° 克制灵敏度
  assert.equal(dragToAzimuth(350, 48), 10); // 跨 0° 回绕
});

test('手势消歧：长横拖环绕，点按/按住/短抚过口径不变', () => {
  assert.equal(AVATAR25D_ORBIT_THRESHOLD_PX, 56);
  assert.equal(classifyTouchGesture({ dx: 120, dy: 10 }), 'orbit');
  assert.equal(classifyTouchGesture({ dx: -90, dy: 20 }), 'orbit');
  assert.equal(classifyTouchGesture({ dx: 50, dy: 5 }), 'stroke'); // 短抚过不被环绕吃掉
  assert.equal(classifyTouchGesture({ dx: 120, dy: 100 }), 'stroke'); // 非水平主导不环绕
  assert.equal(classifyTouchGesture({ dx: 3, dy: 2, durationMs: 600 }), 'hold');
  assert.equal(classifyTouchGesture({ dx: 3, dy: 2, durationMs: 120 }), 'tap');
});

test('视线跟随/害羞躲闪/表情映射/脸红', () => {
  assert.equal(gazePose(1, 0).tiltDeg, 3);
  assert.equal(gazePose(-1, 0).tiltDeg, -3);
  assert.ok(gazePose(0, 0).leanScale > gazePose(1, 1).leanScale); // 靠中心凑近
  assert.ok(shyDodge(1, 1, 70) < 0 && shyDodge(1, 1, 30) > 0); // 向反方向躲
  assert.equal(shyDodge(0, 5, 70), 0); // 非亲密部位不躲
  assert.equal(expressionForTouch({ action: '摸', zoneTier: 0, combo: 1 }), 'smile');
  assert.equal(expressionForTouch({ action: '摸', zoneTier: 1, combo: 1 }), 'shy');
  assert.equal(expressionForTouch({ action: '亲', zoneTier: 0, combo: 1 }), 'love');
  assert.equal(expressionForTouch({ action: '摸', zoneTier: 0, combo: 3 }), 'love');
  assert.ok(blushLevel('love') > blushLevel('shy') && blushLevel('shy') > blushLevel('smile'));
  assert.equal(blushLevel('calm'), 0);
});

test('形变回弹与呼吸：衰减回稳、周期稳定', () => {
  assert.equal(squashAt(0), 0);
  assert.ok(Math.abs(squashAt(0.09)) > 0.3); // 立刻有形变（即时反馈）
  assert.equal(squashAt(1), 0); // 回稳不残留
  assert.ok(Math.abs(breathAt(0) - 1) < 1e-9);
  assert.ok(breathAt(1.15) > 1 && breathAt(3.45) < 1);
});

test('fps 计数钩子：500ms 窗口出帧率与最差值', () => {
  const c = createFpsCounter(500);
  let out = null;
  for (let t = 0; t <= 510; t += 16.7) out = c.tick(t) ?? out;
  assert.ok(out >= 55 && out <= 65, `60fps 附近，实际 ${out}`);
  assert.equal(c.fps, out);
  assert.ok(c.worstFps > 0 && c.worstFps <= out);
  assert.match(engine, /__saAvatar25dFps/); // 真机实测钩子
  assert.match(comp, /sa_touch_fps/); // fps 胶囊开关
});

test('交叉淡化 160ms / reduced-motion 静帧 / 缺资产明说回落', () => {
  assert.equal(AVATAR25D_CROSSFADE_MS, 160);
  assert.match(css, /\.touch__a25-view\{[^}]*transition:opacity 160ms/);
  assert.match(css, /\.touch__a25-expr\{[^}]*transition:opacity 160ms/);
  assert.match(css, /prefers-reduced-motion:reduce\)\{\s*\.touch__a25-view/);
  assert.match(engine, /is-reduced/);
  assert.match(engine, /多视角资产未到/);
  assert.match(engine, /无多视角资产/);
  assert.match(engine, /资产未到，单图模拟/); // 环绕模拟不冒充真转身
  assert.match(engine, /表情模拟/);
});

test('衔接不破坏：3D 入口禁用、台词走大模型禁模板、热区/男手保留', () => {
  assert.match(comp, /const AVATAR3D_ENABLED = false;/);
  assert.match(comp, /generateLine/);
  assert.match(comp, /scene: 'touch-react'/);
  assert.match(comp, /fallback: ''/); // 模板不冒充
  assert.match(comp, /evaluateTouch/);
  assert.match(comp, /assets\/hand-male-cursor\.webp/);
  assert.match(css, /\.touch__hand\{[^}]*width:40px/);
  assert.match(comp, /engine25d\.poke\(/); // 点按即时形变同帧
  assert.match(comp, /engine25d\.orbitDrag\(dx\)/);
  assert.match(comp, /classifyTouchGesture/);
});

test('360°环绕帧序列：登记表/路径/5°帧序号/资产齐全包体可控', () => {
  assert.equal(AVATAR25D_ORBIT_FRAMES.tangtang, 72);
  assert.equal(orbitFrameCount('tangtang'), 72);
  assert.equal(hasOrbitFrames('tangtang'), true);
  assert.equal(hasOrbitFrames('lanjie'), false); // 澜姐视频未出，不冒充帧序列
  for (const id of ['xiaotao', 'shuangxu', 'nuanjie', 'tu-er', 'xiao-emo', 'qingchun']) {
    assert.equal(orbitFrameCount(id), 72, `${id} 应登记 72 帧`);
  }
  assert.equal(orbitFramePath('tangtang', 0), 'assets/avatar25d/tangtang/orbit/frame-000.webp');
  assert.equal(orbitFramePath('tangtang', 71), 'assets/avatar25d/tangtang/orbit/frame-071.webp');
  assert.equal(orbitFrameIndex(0, 72), 0);
  assert.equal(orbitFrameIndex(90, 72), 18); // 左侧面
  assert.equal(orbitFrameIndex(180, 72), 36); // 背面
  assert.equal(orbitFrameIndex(270, 72), 54); // 右侧面
  assert.equal(orbitFrameIndex(357, 72), 71);
  assert.equal(orbitFrameIndex(358, 72), 0); // 跨 0° 回绕
  assert.equal(orbitFrameIndex(-45, 72), 63);
  let grand = 0;
  for (const id of Object.keys(AVATAR25D_ORBIT_FRAMES)) {
    let total = 0;
    for (let i = 0; i < 72; i++) {
      const f = new URL(`../assets/avatar25d/${id}/orbit/frame-${String(i).padStart(3, '0')}.webp`, import.meta.url);
      assert.ok(existsSync(f), `${id} frame-${i} 缺失`);
      total += statSync(f).size;
    }
    assert.ok(total < 2_500_000, `${id} 72帧包体 ${total}B 超 2.5MB 预算`);
    grand += total;
  }
  assert.ok(grand < 12_000_000, `七形象环绕帧总包体 ${grand}B 超 12MB 预算`);
  // 组件接线：帧序列播放替换交叉淡化、预加载、自由角度停靠、失败回落八视角
  assert.match(engine, /orbitFrameIndex\(azimuth/);
  assert.match(engine, /preloadOrbitFrames/);
  assert.match(engine, /360°环绕/);
  assert.match(engine, /帧序列未到回落八视角/);
  assert.match(engine, /自由角度停靠/);
  assert.match(engine, /mode: orbitActive\(\) \? 'orbit-frames'/);
});
