// 发图入口回归（2026-12-22 真机「奇怪了，不支持发图吗」）：
// 发图钮曾是全栏唯一透明底+灰图标（看着像禁用）、busy 时 disabled
// 静默吞点击、file input display:none 在部分 Android WebView 程序化
// click 不弹选择器、busy 带图发送先清附件再被装配层拒绝丢图。
// 本测试钉死修复后的行为面；视觉同款由真 Chromium 截图验收。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountComposer } = await import('../src/components/composer.js');
const { VISION_ACCEPT } = await import('../src/modules/vision.js');

globalThis.FileReader = class {
  readAsDataURL() {
    this.result = 'data:image/png;base64,AAAA';
    this.onload?.();
  }
};

function mount(props = {}) {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  const el = document.querySelector('#composerMount');
  const sent = [];
  const errors = [];
  const handle = mountComposer(el, {
    theme: 'xiaotao', busy: false,
    onSend: (text, images) => sent.push({ text, images }),
    onAttachError: (m) => errors.push(m),
    ...props,
  });
  return { el, handle, sent, errors };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('加号八宫格：相册/拍摄在首行，busy 也能开面板选图', () => {
  const { el, handle } = mount({ busy: true });
  const plus = el.querySelector('.composer__plus');
  const pop = el.querySelector('.composer__grid');
  assert.ok(plus, '加号钮在场');
  assert.equal(pop.hidden, true);
  plus.click();
  assert.equal(pop.hidden, false, 'busy 点击面板打开');
  const items = el.querySelectorAll('.composer__grid-item');
  assert.equal(items.length, 8, '八宫格');
  assert.match(items[0].textContent, /相册/);
  assert.match(items[1].textContent, /拍摄/);
  assert.match(items[2].textContent, /让她生图/);
  assert.match(items[7].textContent, /让她记住/);
  plus.click();
  assert.equal(pop.hidden, true, '再点收起');
  handle.destroy();
});

test('file input：sr-only 视觉隐藏而非 display:none，accept=image/*', () => {
  const { el, handle } = mount();
  const inputs = el.querySelectorAll('input').filter((i) => i.type === 'file');
  assert.equal(inputs.length, 2, '相册+拍照两个 input');
  for (const input of inputs) {
    assert.equal(input.hidden, false, '不用 hidden（WebView 程序化 click 不弹选择器）');
    assert.ok(input.classList.contains('composer__sr'), 'sr-only 隐藏仍在渲染树');
    assert.equal(input.accept, 'image/*');
  }
  assert.equal(VISION_ACCEPT, 'image/*', '不逐个列 MIME（含 heic 的清单会弹空相册）');
  assert.ok(inputs.some((i) => i.getAttribute('capture') === 'environment'), '拍照走后置相机');
  assert.ok(inputs.some((i) => i.multiple), '相册可多选');
  handle.destroy();
});

test('点「相册」直达 file input（保手势链），点「拍摄」走相机 input', () => {
  const { el, handle } = mount();
  const fileInput = el.querySelectorAll('input').find((i) => i.type === 'file' && i.multiple);
  const camInput = el.querySelectorAll('input').find((i) => i.getAttribute('capture') === 'environment');
  let albumClicked = 0; let camClicked = 0;
  fileInput.click = () => { albumClicked += 1; };
  camInput.click = () => { camClicked += 1; };
  el.querySelector('.composer__plus').click();
  const items = el.querySelectorAll('.composer__grid-item');
  items[0].click();
  assert.equal(albumClicked, 1, '相册触发 file input');
  assert.equal(el.querySelector('.composer__grid').hidden, true, '点完面板收起');
  el.querySelector('.composer__plus').click();
  el.querySelectorAll('.composer__grid-item')[1].click();
  assert.equal(camClicked, 1, '拍摄触发相机 input');
  handle.destroy();
});

test('输入栏对稿：无字显加号、有字换发送，麦钮切按住说话，表情真插入', () => {
  const { el, handle } = mount();
  const plus = el.querySelector('.composer__plus');
  const send = el.querySelector('.composer__send');
  assert.equal(plus.hidden, false);
  assert.equal(send.hidden, true, '无字不显发送');
  const textarea = el.querySelector('textarea');
  textarea.value = '你好';
  dom.fire(textarea, 'input');
  assert.equal(send.hidden, false, '有字显发送');
  assert.match(send.textContent, /发送/);
  assert.equal(plus.hidden, true);
  textarea.value = '';
  dom.fire(textarea, 'input');
  el.querySelector('.composer__mic').click();
  assert.equal(el.querySelector('.composer__hold').hidden, false, '按住说话栏');
  assert.match(el.querySelector('.composer__hold').textContent, /按住 说话/);
  el.querySelector('.composer__mic').click();
  el.querySelector('.composer__emoji').click();
  assert.equal(el.querySelector('.composer__emoji-pop').hidden, false);
  el.querySelectorAll('.composer__emoji-item')[0].click();
  assert.ok(textarea.value.length > 0, '表情插入输入框');
  handle.destroy();
});

test('busy 带图发送：不丢图不明说假发，回完再发图还在', async () => {
  const { el, handle, sent, errors } = mount({ busy: true });
  const fileInput = el.querySelectorAll('input').find((i) => i.type === 'file' && i.multiple);
  fileInput.files = [{ type: 'image/png' }];
  dom.fire(fileInput, 'change');
  await tick(); await tick();
  assert.equal(el.querySelectorAll('.composer__preview-chip').length, 1, 'busy 选图进预览');
  const textarea = el.querySelector('textarea');
  textarea.value = '看看这张';
  dom.fire(textarea, 'input');
  dom.fire(el.querySelector('.composer__form'), 'submit');
  assert.equal(sent.length, 0, 'busy 带图不上送');
  assert.match(errors.at(-1), /等她回完/, '明说等回完再发');
  assert.equal(el.querySelectorAll('.composer__preview-chip').length, 1, '图不丢，留预览');
  assert.equal(textarea.value, '看看这张', '文字也不清');
  handle.update({ busy: false });
  dom.fire(el.querySelector('.composer__form'), 'submit');
  assert.equal(sent.length, 1, '回完再发成功');
  assert.equal(sent[0].text, '看看这张');
  assert.deepEqual(sent[0].images, ['data:image/png;base64,AAAA']);
  assert.equal(el.querySelectorAll('.composer__preview-chip').length, 0, '发出后预览清空');
  handle.destroy();
});

test('加号宫格样式：白 tile + 克制色，不用未定义 token', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const css = readFileSync(join(root, 'src/components/composer.css'), 'utf8');
  assert.match(css, /\.composer__grid-tile\{[^}]*background:var\(--surface\)/);
  assert.doesNotMatch(css, /--text-2/, '未定义 token --text-2 不再用（nova 深底低对比）');
});
