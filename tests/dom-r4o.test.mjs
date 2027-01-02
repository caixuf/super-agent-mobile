// R4 修复线 O 定向测试：私密态假状态文案 / 发现失败英文收详情 /
// 表单顺序与缓存时间戳 / 候选去重 / 热区扩审 6 类 / force click 竞态。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountAppShell, createStore } = await import('../src/components/app-shell.js');
const { mountChatStream } = await import('../src/components/chat-stream.js');
const { mountSettings } = await import('../src/components/settings.js');
const { mountHome } = await import('../src/components/home.js');
const { createUpdateRouter } = await import('../src/app/update-router.js');
const { auditTapCss } = await import('../scripts/audit-tap-targets.mjs');

function freshPhone() {
  document.body.replaceChildren();
  document.activeElement = document.body;
  dom.localStorage.clear();
  return buildPhone(document);
}
const tick = () => new Promise(r => setTimeout(r, 0));

test('私密态已配置：modeBar 明说暂停远程，禁未填/还没接，暂停文案不重复', () => {
  const phone = freshPhone();
  const store = createStore({
    route: 'home', theme: 'xiaotao', online: true,
    llmConfigured: false, llmSavedConfigured: true, privateMode: true,
    modelName: 'mock-flash-1',
    embed: { ready: true, error: null }, syncConfigured: false,
    writePause: {
      paused: true, kind: 'private',
      reason: '私密模式开着，记忆写入已暂停',
      recovery: '关掉私密模式（我的 → 数据与私密）后就能记',
    },
    counts: { memoryActive: 2, memoryCandidate: 0, tasksOpen: 0, tasksOverdue: 0, needYou: 0 },
    chatBusy: false,
  });
  const shell = mountAppShell(phone, { store });
  const bar = phone.querySelector('.app-shell__modebar').textContent;
  assert.match(bar, /模型已配置 · 私密模式暂停远程与记忆写入/);
  assert.doesNotMatch(bar, /未填模型|还没接/, '已配置禁止假状态文案');
  assert.doesNotMatch(bar, /记忆写入已暂停：.*记忆写入已暂停/, '同义重复已去');
  assert.match(bar, /已有记忆照常可查，没有丢/);
  shell.destroy();
});

test('私密态已配置：聊天面无引导卡（横幅只留壳一处），空态明说，发送回执不说还没接', async () => {
  const phone = freshPhone();
  const root = phone.querySelector('#screen-chat');
  const pause = {
    paused: true, kind: 'private',
    reason: '私密模式开着，记忆写入已暂停',
    recovery: '关掉私密模式（我的 → 数据与私密）后就能记',
  };
  const chat = mountChatStream(root, {
    theme: 'xiaotao', llmConfigured: false, llmSavedConfigured: true,
    privateMode: true, online: true,
    onNeedSettings: () => {},
    deps: {
      memory: {
        list: () => [], stats: () => ({ candidate: 0 }),
        add: async () => null, recall: async () => [], writePaused: true,
      },
      extractByRules: () => [],
      extractByLLM: async () => [],
      chatStream: async () => '不该走到',
      writePauseInfo: () => pause,
    },
  });
  assert.equal(root.querySelector('.chat-stream__guide'), null,
    '聊天面不叠引导卡，模型横幅只留壳 modeBar 常驻一处');
  assert.match(root.textContent, /模型已配置，私密模式暂停远程与记忆写入/);
  assert.doesNotMatch(root.textContent, /还没接模型 API/);
  await chat.send('你好');
  assert.match(root.textContent, /配置没有丢/);
  assert.doesNotMatch(root.textContent, /还没接模型 API|填你自己的 key/);
  chat.destroy();
});

test('私密态已配置：首页 B 版不推配置引导，模型状态在抽屉明说暂停', () => {
  const phone = freshPhone();
  const root = phone.querySelector('#screen-home');
  const home = mountHome(root, {
    theme: 'xiaotao', online: true,
    llmConfigured: false, llmSavedConfigured: true, privateMode: true,
    modelName: 'mock-flash-1',
    counts: { memoryActive: 2, memoryCandidate: 0, tasksOpen: 0, tasksOverdue: 0, needYou: 0 },
    onAsk: () => {}, onGoto: () => {},
  });
  // B 版首页无模型卡；私密暂停由壳异常细提示 + 抽屉状态组明说（下条/新套件）
  assert.equal(root.querySelector('[data-key="model"]'), null);
  assert.doesNotMatch(root.textContent, /配置模型 API，就能真聊真记|未填|还没接/);
  home.destroy();
  const store = createStore({
    route: 'home', theme: 'xiaotao', online: true,
    llmConfigured: false, llmSavedConfigured: true, privateMode: true,
    modelName: 'mock-flash-1',
    embed: { ready: true, error: null }, syncConfigured: false,
    counts: { memoryActive: 2, memoryCandidate: 0, tasksOpen: 0, tasksOverdue: 0, needYou: 0 },
  });
  const shell = mountAppShell(phone, { store });
  const row = phone.querySelector('.app-shell__drawer-row[data-key="model"]');
  // R16 P3-3 副文案与 pill 去重：pill 说「私密暂停」，副文案说暂停范围
  assert.match(row.textContent, /mock-flash-1 · 远程与写入暂停/);
  assert.match(row.textContent, /私密暂停/);
  shell.destroy();
});

test('规则记住与抽取同内容去重：自动记住直接生效，脚注不重复报', async () => {
  const phone = freshPhone();
  const root = phone.querySelector('#screen-chat');
  const adds = [];
  let candidate = 0;
  let active = 0;
  const chat = mountChatStream(root, {
    theme: 'xiaotao', llmConfigured: true, llmSavedConfigured: true, online: true,
    deps: {
      memory: {
        list: () => [], stats: () => ({ candidate, active }),
        add: async (text, opts) => {
          const status = opts.status || 'active';
          adds.push({ text, status });
          if (status === 'candidate') candidate++; else active++;
          return { id: `m${adds.length}`, text, status };
        },
        recall: async () => [], writePaused: false,
      },
      extractByRules: () => ['我喜欢喝冰美式'],
      // 抽取返回同内容变体（用户/我 前缀差）+ 一条真新候选
      extractByLLM: async () => ['用户喜欢喝冰美式', '用户周末喜欢爬山'],
      chatStream: async (msgs, onDelta) => { onDelta('记下了'); return '记下了'; },
      writePauseInfo: () => ({ paused: false, kind: null, reason: null, recovery: null }),
    },
  });
  await chat.send('记住我喜欢喝冰美式');
  assert.deepEqual(adds, [
    { text: '我喜欢喝冰美式', status: 'active' },
    { text: '用户周末喜欢爬山', status: 'active' },
  ], '同内容不重复记，真新事实自动记住');
  assert.match(root.textContent, /已记住 2 条/, '规则段+抽取段合并计数');
  assert.doesNotMatch(root.textContent, /已记住 1 条 · 已记住/, '不双段并列报数');
  assert.doesNotMatch(root.textContent, /待你确认/, '自动记住不索要确认');
  chat.destroy();
});

test('settings 表单顺序+缓存中文时间戳+发现失败英文收详情', async () => {
  const phone = freshPhone();
  const root = phone.querySelector('#screen-me');
  const fetchedAt = new Date(2026, 11, 21, 9, 5).getTime();
  const llm = {
    cfg: {
      base: 'https://api.example.com/v1', model: 'mock-1',
      key: 'saved-key-123', providerId: 'custom-openai',
    },
    privateMode: false,
    save(cfg) { this.cfg = cfg; },
    clear() { this.cfg = {}; },
    setPrivateMode(v) { this.privateMode = v; },
    cachedModels: () => ({
      models: ['mock-1', 'mock-2'], fetchedAt, fresh: true, stale: false,
    }),
    discoverModels: async () => {
      throw Object.assign(
        new Error('连不上对方拉模型列表（Failed to fetch）：可能是地址不对、服务没开，或被跨域拦截'),
        { kind: 'network', hint: '也可以在下面手动填模型名，不影响保存。' });
    },
  };
  const sync = {
    cfg: {}, privateMode: false,
    save(cfg) { this.cfg = cfg; }, clear() { this.cfg = {}; },
  };
  const settings = mountSettings(root, {
    theme: 'xiaotao', llm, sync, onThemeChange: () => {},
    counts: { memoryActive: 0, memoryCandidate: 0, tasksOpen: 0, needYou: 0 },
    storage: { total: 0, parts: [] },
  });
  // 顺序：地址 → Key → 列表面板 → 模型名（按文档序走一遍收集）
  const order = [];
  const walk = (node) => {
    if (node.id?.endsWith('-llm-base')) order.push('base');
    if (node.id?.endsWith('-llm-key')) order.push('key');
    if (node.classList?.contains('settings__model-panel')) order.push('panel');
    if (node.id?.endsWith('-llm-model')) order.push('model');
    for (const c of node.children || []) walk(c);
  };
  walk(root);
  assert.deepEqual(order, ['base', 'key', 'panel', 'model']);
  // 缓存时间戳中文格式
  assert.doesNotMatch(root.textContent, /点选即可/, '说明砍半：缓存 meta 不再复读点选');
  assert.doesNotMatch(root.textContent, /12\/21\/2026/);
  // 刷新失败：英文原文只在技术详情折叠里，屏面人话+方向「下面」
  const refreshBtn = root.querySelector('.settings__model-refresh');
  refreshBtn.click();
  await tick(); await tick();
  const detail = root.querySelector('.settings__status-detail');
  assert.ok(detail, '技术详情折叠存在');
  assert.match(detail.textContent, /Failed to fetch/, '原文收进详情');
  const statusTx = root.querySelector('.settings__status-tx');
  const surface = [...statusTx.children]
    .filter(n => !n.classList?.contains('settings__status-detail'))
    .map(n => n.textContent).join(' ');
  assert.doesNotMatch(surface, /Failed to fetch/, '屏面无英文技术串');
  // R9 去重口径：真因只在模型列表面板 meta 一处，状态卡指向面板，
  // 全屏真因只出现一遍（计数语义保留，不放水）。
  const meta = root.querySelector('.settings__model-meta');
  assert.ok(meta, '模型列表面板 meta 存在');
  assert.match(meta.textContent, /连不上对方拉模型列表/, '真因在面板 meta');
  assert.doesNotMatch(surface, /连不上对方拉模型列表/, '状态卡不复读真因');
  assert.match(surface, /原因见上方模型列表面板/, '状态卡指向面板');
  assert.equal(root.textContent.split('连不上对方拉模型列表').length - 1, 1,
    '全屏真因只一遍');
  assert.match(root.textContent, /手动填模型名|或手填/, '手填兜底明说');
  assert.doesNotMatch(root.textContent, /上面手填模型名/, '方向不指错（模型名在列表下方）');
  settings.destroy();
});

test('热区审计 R4 扩审 6 类全抓，瞬态/装饰不误报', () => {
  const cases = {
    maxHeight封顶: '.x-btn{min-height:44px;max-height:20px}',
    transform缩小: '.x-btn{min-height:44px;transform:scale(.5)}',
    元素选择器: 'button{height:20px}',
    属性选择器: '[role="button"]{height:20px}',
    id选择器: '#save{height:20px}',
    supports内缩小: '@supports (display:grid){.x-btn{min-height:20px}}',
    allowlist转可点: '.sec-chip{cursor:pointer;height:20px}',
    calc除法: '.x-btn{min-height:44px;width:calc(var(--tap)/2)}',
  };
  for (const [name, css] of Object.entries(cases)) {
    assert.ok(auditTapCss(css).violations.length >= 1, `${name} 应被抓`);
  }
  assert.equal(
    auditTapCss('.x-btn{min-height:44px}.x-btn:active{transform:scale(.92)}').violations.length,
    0, ':active 瞬态按压不误报');
  assert.equal(auditTapCss('.sec-chip{height:20px}').violations.length, 0,
    'allowlist 装饰不可点不误报');
});

test('update-router force 不绕 click 竞态延帧', () => {
  const frames = [];
  let props = { v: 1 };
  const delivered = [];
  const router = createUpdateRouter({
    getRoute: () => 'connect', isEditing: () => false,
    schedule: fn => frames.push(fn),
  });
  router.register('connect', { update: p => delivered.push(p.v) }, () => props, ['counts']);
  const screen = document.createElement('main');
  const btn = document.createElement('button');
  screen.append(btn);
  document.body.append(screen);
  props = { v: 2 };
  // force + relatedTarget 在屏内（正点屏内按钮）：延一帧，不同步吞 click
  assert.equal(
    router.flushRoute('connect', { force: true, relatedTarget: btn, screenEl: screen }),
    false);
  assert.deepEqual(delivered, [], 'force 也不得同步 deliver');
  frames.splice(0).forEach(fn => fn());
  assert.deepEqual(delivered, [2], '延帧后补送不丢');
});
