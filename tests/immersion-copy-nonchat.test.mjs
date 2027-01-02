// 沉浸感文案钉子（任务C）：非聊天功能面不说技术账话，
// 费用金额小字保留、确认闸不变。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const FILES = [
  'src/components/moments.js',
  'src/components/touch-interact.js',
  'src/components/avatar-picker.js',
];
const src = Object.fromEntries(FILES.map(f =>
  [f, readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')]));

test('非聊天面无账单/计费/供应商/锁脸字样', () => {
  for (const f of FILES) {
    assert.doesNotMatch(src[f], /账单|计费|供应商|锁脸/, f);
  }
});

test('费用透明保留：金额小字与确认话术还在', () => {
  assert.match(src['src/components/touch-interact.js'], /约 ¥1\.29/);
  assert.match(src['src/components/touch-interact.js'], /约 ¥0\.143/);
  assert.match(src['src/components/avatar-picker.js'], /约 ¥\$\{cost\}/);
  assert.match(src['src/components/avatar-picker.js'], /确认后就开始生成/);
  assert.match(src['src/components/moments.js'], /用的是你配的模型/);
});

test('avatar-picker 成功回执不带金额', () => {
  const picker = src['src/components/avatar-picker.js'];
  assert.doesNotMatch(picker, /已生成并换好[^']*¥/);
  assert.doesNotMatch(picker, /已存进图集，点一张启用[^']*¥/);
  assert.doesNotMatch(picker, /活形象动效已开）`[^;]*¥/);
});
