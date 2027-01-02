// DOM 共享层与核心链路测试（评审 R2 M4/M5/M7/M12/M14/N2/N3）：
// panel/item/health/settings/primitives/states mount/update/destroy 冒烟，
// 记住→面板→召回、候选审批、BYOK 保存三条核心链路 DOM 级真走。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const prim = await import('../src/components/primitives.js');
const states = await import('../src/components/states.js');
const { mountMemoryPanel } = await import('../src/components/memory-panel.js');
const { mountMemoryItem } = await import('../src/components/memory-item.js');
const { mountMemoryHealth } = await import('../src/components/memory-health.js');
const { mountSettings } = await import('../src/components/settings.js');
const { createUpdateRouter } = await import('../src/app/update-router.js');
const counts = await import('../src/app/counts.js');
const { auditTapTargets } = await import('../scripts/audit-tap-targets.mjs');

const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));
function freshRoot() {
  document.body.replaceChildren();
  document.activeElement = document.body;
  const root = document.createElement('div');
  document.body.append(root);
  return root;
}
const byText = (root, sel, text) =>
  root.querySelectorAll(sel).find(n => n.textContent.includes(text));

// ---------------------------------------------------------------- M14 白名单
test('primitives 白名单：size/stroke/class/variant/type/id 注入全部堵死（M14）', () => {
  assert.match(prim.icon('check', { size: '20" onload="x' }), /width="20"/);
  assert.match(prim.icon('check', { size: 9999 }), /width="64"/);
  assert.match(prim.icon('check', { strokeWidth: '2" stroke="red' }), /stroke-width="2"/);
  assert.ok(!prim.icon('check', { className: 'ok" onclick="x' }).includes('onclick'));
  assert.match(prim.icon('check', { className: 'my-cls' }), /prim-icon my-cls/);
  assert.equal(prim.icon('no-such-icon'), '', '未注册图标显式为空，不回退 sprite');
  assert.match(prim.icon('key'), /<svg/, 'connect/settings 缺口图标已收编注册表');
  assert.match(prim.icon('qr'), /<svg/);
  const btn = prim.button({ label: '好', variant: 'x" onclick="y', type: 'submit" formaction="z', className: 'a b"c', id: 'i"d', dataAction: 'go now' });
  assert.ok(!btn.includes('onclick') && !btn.includes('formaction'), btn);
  assert.match(btn, /prim-btn--primary/);
  assert.match(btn, /type="button"/);
  assert.ok(!btn.includes('id='), '非法 id 丢弃');
  assert.ok(!btn.includes('data-action'), '非法 data-action 丢弃');
  assert.match(prim.spinner({ size: '18px;evil' }), /width:18px/);
  assert.match(prim.badge({ count: 3, tone: 'evil' }), /prim-badge--accent/);
  assert.match(prim.chip({ label: 'x', count: 5 }), /prim-chip__count">5</);
  assert.equal(prim.fmtBytes(0), '0 B');
  assert.equal(prim.fmtBytes(-1), null);
  assert.equal(prim.fmtBytes(2048), '2.0 KB');
});

test('segmented：键盘移动、update 不丢焦点（M16）', () => {
  const root = freshRoot();
  const seen = [];
  const seg = prim.mountSegmented(root, {
    label: '筛选', value: 'a',
    options: [{ value: 'a', label: '甲' }, { value: 'b', label: '乙', badge: 2, badgeTone: 'danger-solid' }],
    onChange: v => seen.push(v),
  });
  const itemA = root.querySelector('[data-value="a"]');
  itemA.focus();
  dom.keydown(itemA, 'ArrowRight');
  assert.deepEqual(seen, ['b']);
  assert.equal(document.activeElement.dataset.value, 'b');
  seg.update({ options: [{ value: 'a', label: '甲' }, { value: 'b', label: '乙', badge: 3, badgeTone: 'danger-solid' }] });
  assert.equal(document.activeElement.dataset.value, 'b', 'update 重渲染后焦点还在原项');
  assert.match(root.textContent, /3/);
  seg.destroy();
  assert.equal(root.children.length, 0);
});

test('mountField secret：眼睛只看刚输入值、掩码、清空（BYOK 字段单份）', () => {
  const root = freshRoot();
  const field = prim.mountField(root, {
    id: 'f-key', label: 'API Key', secret: true, secretLabel: 'API Key',
    placeholder: '已保存，留空不改',
  });
  const eye = root.querySelector('.prim-field__eye');
  assert.equal(eye.disabled, true, '空值眼睛禁用（已保存的不回显）');
  field.input.value = 'sk-test-123';
  dom.fire(field.input, 'input');
  assert.equal(eye.disabled, false);
  eye.click();
  assert.equal(field.input.type, 'text');
  field.remask();
  assert.equal(field.input.type, 'password');
  root.querySelector('.prim-field__clear').click();
  assert.equal(field.input.value, '');
  field.setError('Key 太短了');
  assert.match(root.querySelector('.prim-field__err').textContent, /太短/);
  field.destroy();
  assert.equal(root.children.length, 0);
});

// ---------------------------------------------------------------- states
test('states 冒烟：empty/skeleton/error/errBar/inlineConfirm mount-update-destroy', async () => {
  const root = freshRoot();
  const empty = states.renderEmpty(root, { title: '空的', body: '还没东西', ctaLabel: '去记' });
  assert.match(root.textContent, /空的/);
  const firstChild = root.firstElementChild;
  empty.update({ title: '空的', body: '还没东西', ctaLabel: '去记' });
  assert.equal(root.firstElementChild, firstChild, '同值 update 早退不重渲染');
  empty.destroy();
  assert.equal(root.children.length, 0);

  const skel = states.renderSkeleton(root, { rows: 2, variant: 'card' });
  assert.ok(root.querySelector('.states-skel'));
  skel.destroy();

  let retries = 0;
  const err = states.renderError(root, { msg: 'boom', onRetry: () => { retries++; } });
  root.querySelector('[data-action="retry"]').click();
  await tick();
  assert.equal(retries, 1);
  err.destroy();

  states.showErrBar('全局错误');
  assert.ok(document.body.querySelector('.states-errbar'));
  states.hideErrBar();
  assert.ok(!document.body.querySelector('.states-errbar'));

  const host = document.createElement('div');
  root.append(host);
  let ok = 0; let cancel = 0;
  const confirm = states.mountInlineConfirm(host, {
    okLabel: '确认忘掉', cancelLabel: '先不', danger: true,
    onOk: () => { ok++; }, onCancel: () => { cancel++; },
  });
  confirm.show('真的忘掉吗？');
  assert.equal(host.hidden, false);
  assert.equal(document.activeElement, confirm.cancelBtn, '破坏性确认默认聚焦取消');
  confirm.cancelBtn.click();
  assert.equal(cancel, 1);
  confirm.show('再问一次');
  confirm.okBtn.click();
  assert.equal(ok, 1);
  confirm.destroy();
});

test('toast 队列上限：刷屏不无界堆积（M16）', async () => {
  freshRoot();
  for (let i = 0; i < 10; i++) states.toast(`消息${i}`, { timeout: 40 });
  assert.equal(document.body.querySelectorAll('.states-toast').length, 3, '同屏最多 3 条');
  assert.ok(states.pendingToastCount() <= 3, `排队上限 3，实际 ${states.pendingToastCount()}`);
  await tick(900); // 全部超时消失并排空
  assert.equal(document.body.querySelectorAll('.states-toast').length, 0);
  assert.equal(states.pendingToastCount(), 0);
});

// ---------------------------------------------------------------- panel 核心链路
function fakeMemory(seed = []) {
  const items = [...seed];
  let seq = 100;
  return {
    items,
    list: status => items.filter(i => i.status === status),
    stats: () => ({
      active: items.filter(i => i.status === 'active').length,
      candidate: items.filter(i => i.status === 'candidate').length,
      tombstones: 0, bytes: 512,
    }),
    add: async (text, opts = {}) => {
      const item = {
        id: `m${++seq}`, text, kind: opts.kind || 'preference',
        source: opts.source || '手动', status: opts.status || 'active',
        created: Date.now(), updated: Date.now(), hits: 0,
      };
      items.push(item);
      return item;
    },
    recall: async q => items
      .filter(i => i.status === 'active' && (i.text.includes(q) || (q === '咖啡' && i.text.includes('冰美式'))))
      .map(i => ({ ...i, score: 0.9 })),
    approve: async id => {
      const it = items.find(i => i.id === id);
      if (!it) return false;
      it.status = 'active'; it.updated = Date.now() + 1;
      return true;
    },
    forget: id => {
      const at = items.findIndex(i => i.id === id);
      if (at < 0) return false;
      items.splice(at, 1);
      return true;
    },
    correct: async (id, text) => {
      const it = items.find(i => i.id === id);
      if (!it) return false;
      it.text = text; it.updated = Date.now() + 1;
      return true;
    },
  };
}

test('核心链路：记住→面板→召回（DOM 级）+ update 早退 + 双挂载 id 不撞（M5/M12）', async () => {
  const root = freshRoot();
  const memory = fakeMemory();
  const panel = mountMemoryPanel(root, { memory });
  assert.match(root.textContent, /还没有记住什么/);

  const forms = root.querySelectorAll('form');
  const addInput = forms[1].querySelector('input');
  addInput.value = '我喜欢喝冰美式';
  dom.fire(forms[1], 'submit');
  await tick();
  assert.match(root.textContent, /我喜欢喝冰美式/, '记住后面板即时出现');
  assert.match(document.body.querySelector('.states-toast')?.textContent || '', /记住了/,
    'toast 走 C12 单份');
  assert.equal(addInput.value, '', '添加后输入框清空');

  // update 早退：数据没变不重建列表节点
  const firstItemNode = root.querySelector('.mem-panel__list').firstElementChild;
  panel.update({});
  assert.equal(root.querySelector('.mem-panel__list').firstElementChild, firstItemNode);

  // 搜索召回（语义命中：咖啡 -> 冰美式）
  const queryInput = forms[0].querySelector('input');
  queryInput.value = '咖啡';
  dom.fire(forms[0], 'submit');
  await tick();
  assert.match(root.textContent, /找到 1 条/);
  assert.doesNotMatch(root.textContent, /相关度/, '波5：相关度不上表面');

  // 双挂载 id 不撞
  const root2 = document.createElement('div');
  document.body.append(root2);
  const panel2 = mountMemoryPanel(root2, { memory: fakeMemory() });
  const ids = [...root.querySelectorAll('input'), ...root2.querySelectorAll('input')]
    .map(n => n.id).filter(Boolean);
  assert.equal(new Set(ids).size, ids.length, `双挂载 id 唯一: ${ids}`);
  panel.destroy();
  panel2.destroy();
  assert.equal(root.children.length, 0);
});

test('核心链路：候选审批（DOM 级）', async () => {
  const root = freshRoot();
  const memory = fakeMemory([{
    id: 'c1', text: '用户住在安亭', kind: 'fact', source: '自动抽取',
    status: 'candidate', created: Date.now(), updated: Date.now(), hits: 0,
  }]);
  const panel = mountMemoryPanel(root, { memory });
  root.querySelector('.mem-panel__cand-entry').click(); // 波5修复后半：去分段器，待确认入口行
  assert.match(root.textContent, /用户住在安亭/);
  assert.match(root.textContent, /聊天里学到的，还没确认/);
  assert.match(root.textContent, /回到已记住（0 条）/, '回程行带计数明方向');
  byText(root, 'button', '确认记住').click();
  await tick();
  assert.equal(memory.items[0].status, 'active', '审批后候选转正');
  assert.match(document.body.textContent, /已确认记住/);
  panel.destroy();
});

test('memory-item/health 冒烟：update 早退、忘掉确认、计数一行', async () => {
  const root = freshRoot();
  let forgot = null;
  const item = {
    id: 'i1', text: '妈妈生日是3月5号', kind: 'event', source: '手动',
    status: 'active', created: Date.now(), updated: Date.now(), hits: 2,
  };
  const handle = mountMemoryItem(root, {
    item, mode: 'active', onForget: id => { forgot = id; return true; },
  });
  assert.match(root.textContent, /妈妈生日/);
  const headNode = root.firstElementChild;
  handle.update({ item: { ...item }, mode: 'active' });
  assert.equal(root.firstElementChild, headNode, '同值 update 不重渲染');
  root.querySelector('[data-op="menu"]').click(); // 波4：忘掉收进「··」
  byText(root, 'button', '忘掉').click();
  assert.match(root.textContent, /确认忘掉/);
  byText(root, 'button', '确认忘掉').click();
  await tick();
  assert.equal(forgot, 'i1');
  handle.destroy();
  assert.equal(root.children.length, 0);

  let goto = 0;
  const health = mountMemoryHealth(root, {
    stats: { active: 3, candidate: 2, tombstones: 1, bytes: 2048 },
    embed: { ready: true }, docCount: 1, lastUpdated: Date.now(),
    onGotoCandidates: () => { goto++; },
  });
  // 波3：健康度仪表盘砍掉，顶部只留计数小字一行
  assert.match(root.textContent, /已记住 3 条/); // 波5 计数一处，待确认在分段器徽标
  assert.doesNotMatch(root.textContent, /本地语义|本地占用|已忘掉记录|记忆健康度/);
  const healthHead = root.firstElementChild;
  health.update({ stats: { active: 3, candidate: 2, tombstones: 1, bytes: 2048 }, embed: { ready: true } });
  assert.equal(root.firstElementChild, healthHead, '计数行同值 update 早退');
  health.destroy();
});

// ---------------------------------------------------------------- settings
function fakeStore() {
  return {
    cfg: {}, privateMode: false,
    save(cfg) { this.cfg = cfg; },
    clear() { this.cfg = {}; },
    setPrivateMode(v) { this.privateMode = v; },
  };
}

test('核心链路：BYOK 保存（DOM 级）+ 主题单写权行为（M5/M7）', async () => {
  const root = freshRoot();
  document.body.dataset.theme = 'xiaotao';
  const llm = fakeStore();
  const sync = fakeStore();
  const themeChanges = [];
  const settings = mountSettings(root, {
    theme: 'xiaotao', llm, sync,
    // 保存并测试一条龙：保存成功自动测，注入 mock 不出真网
    fetchImpl: async () => ({ ok: true, status: 200,
      json: async () => ({ data: [{ id: 'gpt-4o-mini' }] }) }),
    onThemeChange: t => themeChanges.push(t),
    counts: { memoryActive: 1, memoryCandidate: 0, tasksOpen: 0, needYou: 0 },
    storage: { total: 1024, parts: [] },
  });

  // 主题：用户切换只走回调，settings 不直写 body
  root.querySelector('[data-theme-pick="nova"]').click();
  assert.deepEqual(themeChanges, ['nova']);
  assert.equal(document.body.dataset.theme, 'xiaotao',
    'settings 不直写 body[data-theme]（单写权在装配层）');
  assert.equal(root.querySelector('[data-theme-pick="nova"]').dataset.on, 'true', '本屏 UI 已同步（对勾标当前）');
  // update 路径同样不直写
  settings.update({ theme: 'xiaotao' });
  assert.equal(document.body.dataset.theme, 'xiaotao');
  assert.equal(root.querySelector('[data-theme-pick="xiaotao"]').dataset.on, 'true');

  // BYOK 保存：填地址/模型/Key -> 保存 -> store 落盘、Key 不回显
  // 表单顺序 地址→Key→列表→模型名（R4 P2）：按 id 取不靠 DOM 次序猜
  const byIdSuffix = suf => root.querySelectorAll('.prim-field__input')
    .find(i => i.id.endsWith(suf));
  const baseInput = byIdSuffix('-llm-base');
  const modelInput = byIdSuffix('-llm-model');
  const keyInput = byIdSuffix('-llm-key');
  baseInput.value = 'https://api.example.com/v1';
  modelInput.value = 'gpt-4o-mini';
  keyInput.value = 'sk-test-secret-123';
  for (const input of [baseInput, modelInput, keyInput]) dom.fire(input, 'input');
  byText(root, 'button', '保存并测试').click();
  await tick();
  assert.equal(llm.cfg.base, 'https://api.example.com/v1');
  assert.equal(llm.cfg.model, 'gpt-4o-mini');
  assert.equal(llm.cfg.key, 'sk-test-secret-123');
  assert.equal(keyInput.value, '', '保存后 Key 输入框清空不回显');
  assert.match(keyInput.placeholder, /已保存，留空不改/);
  // 一条龙：保存后自动测试通过，状态报连接成功（不再停在已保存）
  assert.match(root.textContent, /连接成功 · gpt-4o-mini 可用/);
  assert.ok(!root.textContent.includes('sk-test-secret-123'), 'Key 不进任何文案');

  settings.destroy();
  assert.equal(root.children.length, 0);
});

// ---------------------------------------------------------------- update-router N2/N3
test('update-router N2：派生快照变化切入屏即更新（store 没变也送达）', () => {
  let route = 'home';
  let snapshot = { summary: '旧摘要', updatedAt: 1 };
  const delivered = [];
  const router = createUpdateRouter({ getRoute: () => route, schedule: fn => fn() });
  router.register('secretary', { update: p => delivered.push(p.summary) }, () => snapshot, ['counts']);
  // 秘书数据真源变了，但 store 字段没变、没人 notify
  snapshot = { summary: '新摘要', updatedAt: 2 };
  route = 'secretary';
  assert.equal(router.flushRoute('secretary'), true, '切入签名比对送达新快照');
  assert.deepEqual(delivered, ['新摘要']);
  assert.equal(router.flushRoute('secretary'), false, '签名不变不重复 update');
});

test('update-router N3：relatedTarget 在屏内延后 flush，click 不被吞', () => {
  const frames = [];
  let props = { v: 1 };
  const delivered = [];
  const router = createUpdateRouter({
    getRoute: () => 'memory', schedule: fn => frames.push(fn),
  });
  router.register('memory', { update: p => delivered.push(p.v) }, () => props, ['counts']);
  props = { v: 2 };
  const screen = document.createElement('main');
  const saveBtn = document.createElement('button');
  screen.append(saveBtn);
  document.body.append(screen);
  let clicked = false;
  saveBtn.addEventListener('click', () => { clicked = true; });
  // 用户从输入框点保存：focusout 先到，relatedTarget=保存钮（屏内）
  assert.equal(router.flushRoute('memory', { relatedTarget: saveBtn, screenEl: screen }), false);
  assert.deepEqual(delivered, [], 'flush 已延后，重渲染没销毁按钮');
  saveBtn.click();
  assert.equal(clicked, true, 'click 正常落到原按钮');
  frames.splice(0).forEach(fn => fn());
  assert.deepEqual(delivered, [2], 'click 后补上 update');
  // relatedTarget 在屏外：立即 flush
  props = { v: 3 };
  const outside = document.createElement('button');
  document.body.append(outside);
  assert.equal(router.flushRoute('memory', { relatedTarget: outside, screenEl: screen }), true);
  assert.deepEqual(delivered, [2, 3]);
});

// ---------------------------------------------------------------- counts / tap
test('counts 唯一公式导出：needYou/假种子/dueAt/逾期（tasks 侧改引用此口径）', () => {
  const c = counts.computeCounts({
    memoryActive: 5, memoryCandidate: 2,
    tasks: [{ done: false, overdue: true }, { done: false, overdue: false }, { done: true, overdue: true }],
  });
  assert.equal(c.needYou, 4, 'needYou = 候选 2 + 逾期 2');
  assert.equal(c.tasksOpen, 2);
  assert.ok(counts.isLegacyTaskSeeds(counts.LEGACY_TASK_SEEDS.map(x => ({ ...x }))));
  assert.ok(!counts.isLegacyTaskSeeds([{ t: '10:00', b: '真待办', s: '', done: false }]));
  const now = new Date(2026, 11, 21, 12, 0);
  assert.equal(counts.taskDueAt({ t: '--:--', date: '2026-12-21' }, now), null);
  assert.equal(counts.isTaskOverdue({ t: '10:00', date: '2026-12-21', done: false }, now), true);
  assert.equal(counts.isTaskOverdue({ t: '10:00', date: '2026-12-21', done: true }, now), false);
});

test('热区审计全扫描通过（M13）', () => {
  const { checked, violations } = auditTapTargets();
  assert.ok(checked >= 35, `扫描覆盖 ${checked} 个可点基类`);
  assert.deepEqual(violations, []);
});

test('写入暂停明说（R3 P1）：健康度常驻原因+恢复，手动添加区分私密/未确证', async () => {
  const root = freshRoot();
  const memory = fakeMemory();
  memory.add = async () => null; // 暂停时门面返回 null
  memory.writePaused = true;
  let pause = {
    paused: true, kind: 'unknown',
    reason: '模型配置状态未确证（已保存的模型配置损坏），记忆写入已暂停',
    recovery: '去「我的 → 模型 API」重新保存模型配置后恢复',
  };
  const panel = mountMemoryPanel(root, { memory, writePauseInfo: () => pause });
  // 波5二轮：顶部一行灰字人话，后台成因不上屏；出路仍明说
  assert.match(root.textContent, /先不记新的；去「我的 → 模型 API」保存一下/);
  assert.doesNotMatch(root.textContent, /未确证|模型配置还没读完|记忆写入已暂停：/);
  assert.doesNotMatch(root.textContent, /私密模式开着/, '未确证不得误报私密');

  const forms = root.querySelectorAll('form');
  forms[1].querySelector('input').value = '我喜欢喝冰美式';
  dom.fire(forms[1], 'submit');
  await tick();
  assert.match(root.textContent, /没记上，先不记新的；去「我的 → 模型 API」保存一下再记/);
  assert.doesNotMatch(root.textContent, /私密模式开着，先不记新的；关掉/);

  // 切真私密：健康度与报错都改口私密（refresh 签名含 pause 真因）
  pause = {
    paused: true, kind: 'private',
    reason: '私密模式开着，记忆写入已暂停',
    recovery: '关掉私密模式（我的 → 数据与私密）后就能记',
  };
  panel.update({});
  assert.match(root.textContent, /私密模式开着/);
  forms[1].querySelector('input').value = '我喜欢喝冰美式';
  dom.fire(forms[1], 'submit');
  await tick();
  assert.match(root.textContent, /私密模式开着，先不记新的；关掉私密模式/);
  panel.destroy();
});
