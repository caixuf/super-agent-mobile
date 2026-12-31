// 子界面精致化 v2 波2 P1 回归（2026-12-31 设计稿 06-12）：
// 日程/记忆/加好友/生成新朋友/搜索/朋友圈/发现。
// 静态闸：波2段只扩 subpage-polish.css；主界面消息列表零覆盖
// （搜索只限 .is-searching）；表面零亲密度；颜色全 token
// （深/浅同规则）；单顶栏（通讯录内头隐藏，壳返回钮 44）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const css = readFileSync(join(rootDir, 'src/components/subpage-polish.css'), 'utf8');
const wave2raw = css.slice(css.lastIndexOf('/*', css.indexOf('子界面精致化 v2 波2')));
const wave2 = wave2raw.replace(/\/\*[\s\S]*?\*\//g, ''); // 注释不算规则

test('波2段存在且覆盖 P1 七屏', () => {
  assert.ok(wave2.length > 4000, '波2段已落地');
  for (const sel of [
    '.discover-group', '.tasks__progress', '.mem-health',
    '.avatar-picker__add-list', '.avatar-picker__create-desc',
    '.home-msg.is-searching .home-msg__results', '.moments-post',
  ]) assert.ok(wave2.includes(sel), `缺 ${sel}`);
});

test('主界面消息列表零覆盖：波2不写会话行，搜索只限搜索面', () => {
  assert.doesNotMatch(wave2, /\.home-row(?![\w-])/, '不碰消息行');
  assert.doesNotMatch(wave2, /\.home-msg__list/, '不碰消息列表容器');
  assert.doesNotMatch(wave2, /#screen-home/, '不碰消息屏');
  // 搜索面每条规则都必须带 .is-searching 作用域
  for (const line of wave2.split('\n')) {
    if (/\.home-(msg|hit|search)/.test(line) && line.includes('{')) {
      assert.match(line, /\.is-searching/, `搜索规则未限作用域: ${line}`);
    }
  }
});

test('表面零亲密度：封面心动/标签、记忆分数隐藏', () => {
  assert.match(wave2, /\.moments-cover__beat,\.moments-cover__tag,\.mem-item__score\{display:none!important\}/);
  assert.match(css, /\.avatar-picker__friend-tag,\.avatar-picker__intimacy-bar\{display:none!important\}/,
    '波1好友表面隐藏仍在');
});

test('单顶栏 + 44 返回钮：通讯录内头隐藏，入口不丢', () => {
  assert.match(wave2, /#screen-avatar \.avatar-picker__head\{display:none\}/);
  assert.match(wave2, /\.app-shell__backbtn[^{]*\{[^}]*width:44px;height:44px/);
  // 搜索行/加好友入口仍在组件与壳里（隐藏的只是重复标题头）
  const picker = readFileSync(join(rootDir, 'src/components/avatar-picker.js'), 'utf8');
  assert.match(picker, /avatar-picker__search-row/);
  const shell = readFileSync(join(rootDir, 'src/components/app-shell.js'), 'utf8');
  assert.match(shell, /app-shell__addfriendbtn/);
  assert.match(shell, /aria-label', '返回'/);
});

test('深浅同规则：波2颜色全 token，无硬编码色值与主题分支', () => {
  assert.doesNotMatch(wave2, /#[0-9a-fA-F]{3,8}\b/, '无 hex 硬编码');
  assert.doesNotMatch(wave2, /data-theme/, '无主题分支，深色靠 token');
  assert.doesNotMatch(wave2, /rgba?\(/, '无 rgb/rgba 硬编码');
  for (const tok of ['var(--surface)', 'var(--bg)', 'var(--hairline)',
    'var(--press-bg)', 'var(--accent)', 'var(--placeholder)']) {
    assert.ok(wave2.includes(tok), `缺 token ${tok}`);
  }
});

test('微信密度与桃白卡：内嵌卡 18 圆角、行高与热区', () => {
  assert.match(wave2, /\.discover-group\{[^}]*border-radius:18px/);
  assert.match(wave2, /\.discover-row\{min-height:58px/);
  assert.match(wave2, /\.tasks__item\{min-height:58px/);
  assert.match(wave2, /\.mem-item\{[^}]*border-radius:18px/);
  assert.match(wave2, /\.avatar-picker__add-list\{[^}]*border-radius:18px/);
  assert.match(wave2, /\.avatar-picker__gen-btn\{min-height:52px/);
  assert.match(wave2, /\.home-msg\.is-searching \.home-hit\{min-height:62px/);
  assert.match(wave2, /\.moments-act\{min-height:44px/);
});

test('搜索面借壳顶栏：标题搜索+返回关面，取消恢复未读标题', () => {
  const home = readFileSync(join(rootDir, 'src/components/home.js'), 'utf8');
  assert.match(home, /title: searchOpen \? '搜索' : null/);
  assert.match(home, /document\.addEventListener\('sa:subview-back', onSubviewBack\)/);
  assert.match(home, /cancel\.addEventListener\('click', closeSearch\)/);
  assert.match(home, /openSearch\(\) \{ searchOpen = true; announceSearch\(\); render\(\); \}/);
  const shell = readFileSync(join(rootDir, 'src/components/app-shell.js'), 'utf8');
  assert.match(shell, /route === 'home' && unread > 0/,
    '子页返回后消息标题恢复未读数');
});
