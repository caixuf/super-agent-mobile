// 设置·插件包区 DOM 真走：一键装贴贴包→预览→确认生效→卸载恢复。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountPluginPackSection } = await import('../src/components/settings-plugin-pack.js');
const { pluginPackStatus } = await import('../src/modules/plugin-pack.js');

const tick = () => new Promise((r) => setTimeout(r, 0));
const byText = (root, text) =>
  root.querySelectorAll('button').find((n) => n.textContent.includes(text));

test('插件包区：一键装→预览→确认生效→卸载', async () => {
  const seeds = new Map(); let seq = 0;
  const memory = {
    async add(text) { const id = `s${++seq}`; seeds.set(id, text); return { id, admit_outcome: { action: 'created' } }; },
    forget(id) { return seeds.delete(id); },
  };
  let changed = 0;
  const section = mountPluginPackSection({
    signal: undefined,
    setStatus(box, { title, detail }) { box.hidden = false; box.textContent = `${title} ${detail || ''}`; },
    getProps: () => ({ memory }),
    onChanged: () => { changed += 1; },
  });
  document.body.replaceChildren(section.box);
  assert.match(section.box.textContent, /插件包（贴贴包）/);
  assert.match(section.box.textContent, /当前没有生效的插件包/);

  byText(section.box, '一键装贴贴包').click();
  assert.match(section.box.textContent, /导入预览/);
  assert.match(section.box.textContent, /亲密度 999/);
  assert.equal(pluginPackStatus().active, null, '预览不落盘');

  byText(section.box, '确认导入并生效').click();
  await tick(); await tick();
  assert.equal(pluginPackStatus().active?.id, 'tietie');
  assert.equal(seeds.size, 10, '10 条记忆种子落本地记忆');
  assert.match(section.box.textContent, /贴贴包已生效/);
  assert.ok(changed >= 1);

  byText(section.box, '卸载当前包').click();
  await tick(); await tick();
  assert.equal(pluginPackStatus().active, null);
  assert.equal(seeds.size, 0, '卸载删包带种子');
  assert.match(section.box.textContent, /已卸载/);
});
