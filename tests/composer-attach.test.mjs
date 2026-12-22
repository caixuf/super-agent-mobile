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

test('发图钮：空闲/busy 都可点开相册拍照弹层，不再 disabled 静默死点', () => {
  const { el, handle } = mount({ busy: true });
  const attach = el.querySelector('.composer__attach');
  const pop = el.querySelector('.composer__attach-pop');
  assert.ok(attach, '发图钮在场');
  assert.equal(attach.disabled, false, 'busy 时发图钮不禁用（可选图预览）');
  assert.equal(pop.hidden, true);
  attach.click();
  assert.equal(pop.hidden, false, 'busy 点击弹层打开');
  assert.ok(pop.classList.contains('is-open'));
  assert.ok(attach.classList.contains('is-open'));
  assert.equal(attach.getAttribute('aria-expanded'), 'true');
  attach.click();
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

test('点「从相册选图」：先触发 file input click（保手势链）再收弹层', () => {
  const { el, handle } = mount();
  const attach = el.querySelector('.composer__attach');
  const pop = el.querySelector('.composer__attach-pop');
  const fileInput = el.querySelectorAll('input').find((i) => i.type === 'file' && i.multiple);
  let popHiddenAtClick = null;
  fileInput.click = () => { popHiddenAtClick = pop.hidden; };
  attach.click();
  const items = pop.querySelectorAll('.composer__attach-item');
  assert.match(items[0].textContent, /从相册选图/);
  assert.match(items[1].textContent, /拍照/);
  items[0].click();
  assert.equal(popHiddenAtClick, false, 'input.click 在收弹层之前');
  assert.equal(pop.hidden, true, '点完弹层收起');
  handle.destroy();
});

test('＋ 快捷弹层首项是发图片，点开直达相册/拍照弹层', () => {
  const { el, handle } = mount();
  el.querySelector('.composer__plus').click();
  const items = el.querySelectorAll('.composer__pop-item');
  assert.match(items[0].textContent, /发图片/, '微信式点＋找发图也能找到');
  items[0].click();
  assert.equal(el.querySelector('.composer__attach-pop').hidden, false);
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

test('发图钮样式与＋/麦克风同款：accent 圆钮，不再透明灰图标', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const css = readFileSync(join(root, 'src/components/composer.css'), 'utf8');
  const block = css.match(/\.composer__attach \{([^}]*)\}/)?.[1] || '';
  assert.match(block, /background: color-mix\(in srgb, var\(--accent\) 10%, transparent\)/);
  assert.match(block, /color: var\(--accent-text, var\(--accent\)\)/);
  assert.doesNotMatch(css, /--text-2/, '未定义 token --text-2 不再用（nova 深底低对比）');
});
