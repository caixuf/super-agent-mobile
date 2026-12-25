import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/components/touch-interact.css', import.meta.url), 'utf8');
const js = readFileSync(new URL('../src/components/touch-interact.js', import.meta.url), 'utf8');
const shell = readFileSync(new URL('../src/components/app-shell.js', import.meta.url), 'utf8');

test('互动页人物全屏：壳顶栏底栏收起，舞台铺满', () => {
  assert.match(shell, /is-touch-immersive.*s\.route === 'touch'/);
  assert.match(css, /is-touch-immersive #topbarMount/);
  assert.match(css, /is-touch-immersive #footerMount\{display:none!important\}/);
  assert.match(css, /\.touch__stage\{position:absolute;inset:0/);
  assert.match(css, /object-position:50% 18%/);
  assert.match(js, /coverRect\(r\.width, r\.height, iw, ih\)/); // 热区坐标跟裁切同口径
  assert.match(js, /AVATAR25D_ASSET_SIZE/); // 多视角用资产尺寸不用 hero 探针
});

test('控件默认压缩：换装收起、整组可收起再展开、选完自动收', () => {
  assert.match(js, /wardrobe\.hidden = true/);
  assert.match(js, /collapseBtn.*收起/);
  assert.match(js, /expandBtn.*控件/);
  assert.match(js, /dock\.hidden = true/);
  assert.match(js, /setWardrobeOpen\(false\)/);
  assert.match(css, /\.touch__dock\{position:absolute/);
});

test('男手指针替代动作按钮：跟随触点、滑手换动作', () => {
  assert.match(js, /touch__hand/);
  assert.match(js, /assets\/hand-male-cursor\.webp/);
  assert.doesNotMatch(js, /HAND_SVG/);
  assert.match(css, /\.touch__hand\{[^}]*width:40px/);
  assert.match(css, /transform-origin:36\.2% 4\.9%/);
  assert.match(js, /moveHand\(e, true\)/);
  assert.match(js, /touch__hand-dial/);
  assert.match(js, /cycleAction/);
  assert.doesNotMatch(js, /chips\.set/);
  assert.match(css, /\.touch__hand\.is-pressing/);
  assert.match(css, /cursor:none/);
});
