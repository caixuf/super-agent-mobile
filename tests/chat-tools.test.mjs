// chat-tools 独立测试：node --test tests/chat-tools.test.mjs
// 覆盖：意图解析正负例矩阵（疑问/否定/引用/假设/过去叙述不触发）、
// 白名单越权拒绝、参数校验、生成确认闸（未确认不调生图、回执不带费用字眼）、
// 回执人设语气、未接线不假成功、生成失败明说。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseChatIntent, createChatToolExecutor, CHAT_TOOL_NAMES, CHAT_TOOL_LIMITS,
} from '../src/modules/chat-tools.js';

// ---------------------------------------------------------------- 解析正例
test('换预设形象：预设名与别名', () => {
  const cases = [
    ['换成御姐', 'lanjie'], ['换成澜姐', 'lanjie'], ['切到御姐模式', 'lanjie'],
    ['把形象换成御姐', 'lanjie'], ['把你的形象换成霜序', 'shuangxu'],
    ['换个甜妹形象', 'xiaotao'], ['换成小桃', 'xiaotao'], ['来个暖姐', 'nuanjie'],
    ['换成冷艳的', 'shuangxu'],
    ['换成高冷', 'shuangxu'], ['我要治愈系', 'nuanjie'],
    ['能不能换成御姐', 'lanjie'], ['帮我换成御姐吧', 'lanjie'],
    ['御姐形象吧', 'lanjie'],
  ];
  for (const [text, id] of cases) {
    const got = parseChatIntent(text);
    if (id === null) assert.equal(got, null, text);
    else {
      assert.equal(got?.tool, 'set_preset', text);
      assert.equal(got.args.presetId, id, text);
      assert.ok(got.confidence >= 0.7, text);
    }
  }
});

test('生成形象：描述与张数提取', () => {
  let got = parseChatIntent('生成一个红裙形象');
  assert.deepEqual(got.args, { description: '红裙', count: 4 });
  got = parseChatIntent('给我生成一个穿红裙的御姐形象');
  assert.equal(got.tool, 'generate_avatar');
  assert.equal(got.args.description, '穿红裙的御姐');
  got = parseChatIntent('生成四张白裙形象');
  assert.deepEqual(got.args, { description: '白裙', count: 4 });
  got = parseChatIntent('画2张旗袍形象');
  assert.deepEqual(got.args, { description: '旗袍', count: 2 });
  got = parseChatIntent('生成形象：银发女仆装');
  assert.equal(got.args.description, '银发女仆装');
  got = parseChatIntent('画一个红裙女孩');
  assert.equal(got.args.description, '红裙女孩');
});

test('用户头像生成与昵称', () => {
  let got = parseChatIntent('把我的头像换成一只戴墨镜的猫');
  assert.equal(got.tool, 'generate_user_avatar');
  assert.equal(got.args.description, '一只戴墨镜的猫');
  assert.equal(got.args.count, 1);
  got = parseChatIntent('给我生成一个头像，像素风骑士');
  assert.equal(got.tool, 'generate_user_avatar');
  assert.equal(got.args.description, '像素风骑士');

  got = parseChatIntent('改我昵称叫老李');
  assert.deepEqual([got.tool, got.args.name], ['set_user_name', '老李']);
  got = parseChatIntent('以后叫我阿飞吧');
  assert.equal(got.args.name, '阿飞');
  got = parseChatIntent('称呼我为老板');
  assert.equal(got.args.name, '老板');
});

test('主题 / 亲密度 / 语气 / 动画', () => {
  assert.deepEqual(parseChatIntent('切到暗色模式').args, { theme: 'nova' });
  assert.deepEqual(parseChatIntent('换成深空主题').args, { theme: 'nova' });
  assert.deepEqual(parseChatIntent('开粉白').args, { theme: 'xiaotao' });
  assert.deepEqual(parseChatIntent('换成小桃粉白').args, { theme: 'xiaotao' }); // 主题非预设
  assert.deepEqual(parseChatIntent('切到暧昧模式').args, { mode: 'companion' });
  assert.deepEqual(parseChatIntent('开启陪伴模式').args, { mode: 'companion' });
  assert.deepEqual(parseChatIntent('暧昧一点').args, { mode: 'companion' });
  assert.deepEqual(parseChatIntent('切回普通模式').args, { mode: 'assistant' });
  assert.deepEqual(parseChatIntent('别暧昧了').args, { mode: 'assistant' });
  assert.deepEqual(parseChatIntent('用御姐的语气说话').args, { personaId: 'lanjie' });
  assert.deepEqual(parseChatIntent('说话温柔一点').args, { personaId: 'nuanjie' });
  assert.deepEqual(parseChatIntent('语气强势点').args, { personaId: 'lanjie' });
  assert.deepEqual(parseChatIntent('关掉动画').args, { enabled: false });
  assert.deepEqual(parseChatIntent('不要动画').args, { enabled: false });
  assert.deepEqual(parseChatIntent('打开动效').args, { enabled: true });
  assert.deepEqual(parseChatIntent('别动了').args, { enabled: false });
  assert.deepEqual(parseChatIntent('关动画').args, { enabled: false });
  assert.deepEqual(parseChatIntent('切暧昧').args, { mode: 'companion' });
  assert.deepEqual(parseChatIntent('温柔一点说话').args, { personaId: 'nuanjie' });
  assert.equal(parseChatIntent('可以生成一个红裙形象吗').tool, 'generate_avatar');
  assert.equal(parseChatIntent('能不能换成御姐吗').args.presetId, 'lanjie');
});

// ---------------------------------------------------------------- 解析负例
test('误触发防护：疑问/否定/引用/假设/过去/闲聊都不执行', () => {
  const negatives = [
    '你觉得御姐好看吗', '御姐好看吗', '你喜欢御姐吗', '换成御姐好吗',
    '换成御姐可以吗', '为什么御姐这么受欢迎', '御姐是什么意思',
    '不要换成御姐', '别切到暧昧模式', '不想生成形象', '不是让你换成御姐',
    '他说换成御姐', '朋友说让我切到暧昧模式', '听说可以换成御姐',
    '我跟他说换成御姐了', '如果换成御姐会怎么样', '要是能换成御姐就好了',
    '昨天换成了御姐', '我之前生成过红裙形象', '已经切到暗色了',
    '聊聊御姐这个人设', '换个话题，聊聊御姐', '我喜欢御姐',
    '御姐', '今天天气不错', '生成一篇文章', '生成一张图片',
    '叫我一下', '我叫老李', '你叫我什么',
    '把我的头像换一下', // 无描述，交给聊天追问
    '暗色好看吗', '暧昧模式是什么', '她说别暧昧了',
    '', '   ', null, undefined, 42,
    '换成御姐'.repeat(31), // 超长文本不猜
  ];
  for (const text of negatives) {
    assert.equal(parseChatIntent(text), null, JSON.stringify(text));
  }
});

// ---------------------------------------------------------------- 执行器
function fakeDeps(overrides = {}) {
  const calls = [];
  const deps = {
    avatar: {
      setPreset: (id) => calls.push(['setPreset', id]),
      setCustom: (url, meta) => calls.push(['setCustom', url, meta?.description]),
      setUserAvatar: (url) => calls.push(['setUserAvatar', url]),
      setUserName: (name) => calls.push(['setUserName', name]),
      setTheme: (theme) => calls.push(['setTheme', theme]),
      setAnimationEnabled: (on) => calls.push(['setAnimationEnabled', on]),
    },
    persona: {
      getCurrent: () => ({ id: 'xiaotao', mode: 'assistant' }),
      setPersona: (id) => calls.push(['setPersona', id]),
      setMode: (mode) => calls.push(['setMode', mode]),
    },
    imageGen: {
      cfg: { providerId: 'minimax-cn' },
      generateAvatarImages: async ({ prompt, count }) => {
        calls.push(['generate', prompt, count]);
        return {
          images: Array.from({ length: count }, (_, i) => ({ dataUrl: `data:image/jpeg;base64,img${i}` })),
          costCny: 0.143 * count,
        };
      },
    },
    ...overrides,
  };
  return { deps, calls };
}

test('执行：换形象同步人设、回执带新人设语气', async () => {
  const { deps, calls } = fakeDeps();
  const ex = createChatToolExecutor(deps);
  const r = await ex.execute(parseChatIntent('换成御姐'));
  assert.equal(r.ok, true);
  assert.match(r.receipt, /澜姐/);
  assert.deepEqual(calls, [['setPreset', 'lanjie'], ['setPersona', 'lanjie']]);
});

test('执行：主题/模式/昵称/动画/语气各走各的入口', async () => {
  const { deps, calls } = fakeDeps();
  const ex = createChatToolExecutor(deps);
  for (const text of ['切到暗色模式', '切到暧昧模式', '改我昵称叫老李', '关掉动画', '说话温柔一点']) {
    const r = await ex.execute(parseChatIntent(text));
    assert.equal(r.ok, true, text);
    assert.ok(r.receipt.length > 0, text);
  }
  assert.deepEqual(calls, [
    ['setTheme', 'nova'], ['setMode', 'companion'], ['setUserName', '老李'],
    ['setAnimationEnabled', false], ['setPersona', 'nuanjie'],
  ]);
});

test('白名单越权拒绝：未知工具与非法参数一律不执行', async () => {
  const { deps, calls } = fakeDeps();
  const ex = createChatToolExecutor(deps);
  const bad = [
    { tool: 'run_shell', args: { cmd: 'rm -rf /' } },
    { tool: 'read_file', args: { path: '/etc/passwd' } },
    { tool: 'fetch_url', args: { url: 'https://evil.example' } },
    { tool: '__proto__', args: {} },
    { tool: 'set_preset', args: { presetId: '../../etc' } },
    { tool: 'set_preset', args: { presetId: 'admin' } },
    { tool: 'set_theme', args: { theme: 'red' } },
    { tool: 'set_intimacy_mode', args: { mode: 'explicit' } },
    { tool: 'set_animation', args: { enabled: 'yes' } },
    { tool: 'set_user_name', args: { name: 'x'.repeat(CHAT_TOOL_LIMITS.nameMax + 1) } },
    { tool: 'set_user_name', args: { name: '老李\n注入' } },
    { tool: 'set_user_name', args: { name: '' } },
    { tool: 'generate_avatar', args: { description: '红裙', count: 99 } },
    { tool: 'generate_avatar', args: { description: '红裙', count: 0 } },
    { tool: 'generate_avatar', args: { description: 'x'.repeat(201), count: 1 } },
    { tool: 'generate_avatar', args: { description: '', count: 1 } },
    null, undefined, {}, { tool: 'set_preset' },
  ];
  for (const intent of bad) {
    const r = await ex.execute(intent);
    assert.equal(r.ok, false, JSON.stringify(intent));
    assert.ok(r.receipt.length > 0);
  }
  assert.deepEqual(calls, []); // 一个 dep 都没被调用
  assert.deepEqual([...CHAT_TOOL_NAMES].sort(), [
    'ask_reminder_time', 'capture_note',
      'create_persona', 'draw_with_code', 'generate_avatar', 'generate_user_avatar', 'post_moment', 'read_clipboard', 'send_photo',
    'set_animation', 'set_icon', 'set_intimacy_mode', 'set_persona',
    'set_preset', 'set_reminder', 'set_theme', 'set_user_name', 'show_web',
  ]);
});

test('多余参数不透传给 dep', async () => {
  const { deps, calls } = fakeDeps();
  const ex = createChatToolExecutor(deps);
  const r = await ex.execute({
    tool: 'set_preset',
    args: { presetId: 'lanjie', evil: 'x', url: 'https://evil.example' },
  });
  assert.equal(r.ok, true);
  assert.deepEqual(calls, [['setPreset', 'lanjie'], ['setPersona', 'lanjie']]);
});

test('生成确认闸：未确认不调生图、回执不带费用字眼；确认后才生成并应用', async () => {
  const { deps, calls } = fakeDeps();
  const ex = createChatToolExecutor(deps);
  const intent = parseChatIntent('生成一个红裙形象');

  const ask = await ex.execute(intent);
  assert.equal(ask.ok, false);
  assert.equal(ask.needsConfirm, true);
  assert.doesNotMatch(ask.receipt, /MiniMax|¥|账单|计费/); // 费用只进确认弹窗小字
  assert.match(ask.receipt, /确认生成吗/);
  assert.equal(ask.pending.costCny, 0.572);
  assert.deepEqual(calls, []); // 生图没被调用

  const done = await ex.execute({ ...intent, confirmed: true });
  assert.equal(done.ok, true);
  assert.match(done.receipt, /红裙/);
  assert.equal(calls[0][0], 'generate');
  assert.match(calls[0][1], /红裙/);
  assert.equal(calls[0][2], 4);
  assert.deepEqual(calls[1], ['setCustom', 'data:image/jpeg;base64,img0', '红裙']);
  assert.equal(done.costCny, 0.572);
});

test('生成确认闸：注入 confirm 时当场问，拒绝不生成', async () => {
  const seen = [];
  const { deps, calls } = fakeDeps({ confirm: async (info) => { seen.push(info); return false; } });
  const ex = createChatToolExecutor(deps);
  const r = await ex.execute(parseChatIntent('把我的头像换成一只猫'));
  assert.equal(r.ok, false);
  assert.equal(r.cancelled, true);
  assert.equal(seen[0].costCny, 0.143); // 头像 1 张
  assert.deepEqual(calls, []);

  const yes = fakeDeps({ confirm: async () => true });
  const r2 = await createChatToolExecutor(yes.deps)
    .execute(parseChatIntent('把我的头像换成一只猫'));
  assert.equal(r2.ok, true);
  assert.deepEqual(yes.calls.map((c) => c[0]), ['generate', 'setUserAvatar']);
});

test('生成：配置不支持 / 生成失败 / 未接线都明说不假成功（人话不带供应商名）', async () => {
  // 能力不支持：确认前就拦
  let { deps, calls } = fakeDeps();
  deps.imageGen.capability = () => ({ supported: false, reason: '这家不能生图' });
  let r = await createChatToolExecutor(deps).execute(parseChatIntent('生成一个红裙形象'));
  assert.equal(r.ok, false);
  assert.match(r.receipt, /画不了图/);
  assert.doesNotMatch(r.receipt, /MiniMax|¥|账单|计费/);
  assert.deepEqual(calls, []);

  // 生成抛错（线 B ImageGenError 形态）
  ({ deps, calls } = fakeDeps());
  deps.imageGen.generateAvatarImages = async () => {
    const e = new Error('余额不足'); e.kind = 'balance'; throw e;
  };
  r = await createChatToolExecutor(deps)
    .execute({ ...parseChatIntent('生成一个红裙形象'), confirmed: true });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'balance');
  assert.match(r.receipt, /额度不够/);
  assert.doesNotMatch(r.receipt, /MiniMax|¥|账单|计费/);

  // 图生成了但 setCustom 未接线：明说已生成、别重复生成
  ({ deps, calls } = fakeDeps());
  delete deps.avatar.setCustom;
  r = await createChatToolExecutor(deps)
    .execute({ ...parseChatIntent('生成一个红裙形象'), confirmed: true });
  assert.equal(r.ok, false);
  assert.equal(r.generated, true);
  assert.match(r.receipt, /别重复生成/);

  // 完全没注入生图
  r = await createChatToolExecutor({ avatar: {}, persona: {} })
    .execute(parseChatIntent('生成一个红裙形象'));
  assert.equal(r.ok, false);
  assert.equal(r.error, 'not-wired');
});

test('未接线入口明说，不假成功', async () => {
  const ex = createChatToolExecutor({ avatar: {}, persona: {} });
  for (const text of ['换成御姐', '切到暗色模式', '切到暧昧模式', '改我昵称叫老李', '关掉动画']) {
    const r = await ex.execute(parseChatIntent(text));
    assert.equal(r.ok, false, text);
    assert.equal(r.error, 'not-wired', text);
    assert.match(r.receipt, /还没接好/, text);
  }
});

test('回执语气随人设与档位变', async () => {
  const { deps } = fakeDeps();
  deps.persona.getCurrent = () => ({ id: 'lanjie', mode: 'companion' });
  const ex = createChatToolExecutor(deps);
  const r = await ex.execute(parseChatIntent('切到暗色模式'));
  assert.match(r.receipt, /乖/); // 澜姐暧昧档收尾

  deps.persona.getCurrent = () => ({ id: 'shuangxu', mode: 'assistant' });
  const r2 = await ex.execute(parseChatIntent('切到暗色模式'));
  assert.match(r2.receipt, /^好。/);
  assert.doesNotMatch(r2.receipt, /乖/);

  // 切到暧昧模式的回执本身就带暧昧收尾
  deps.persona.getCurrent = () => ({ id: 'xiaotao', mode: 'assistant' });
  const r3 = await ex.execute(parseChatIntent('切到暧昧模式'));
  assert.match(r3.receipt, /桃桃最喜欢/);
});

test('亲密度 storage 形态落盘（persona.js 契约）', async () => {
  const m = new Map();
  const storage = {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
  const ex = createChatToolExecutor({ avatar: {}, persona: { storage } });
  const r = await ex.execute(parseChatIntent('切到暧昧模式'));
  assert.equal(r.ok, true);
  assert.deepEqual(JSON.parse(m.get('sa_intimacy_mode')), { v: 2, modes: { xiaotao: 'companion' } });
});

test('dep 抛错被收成回执，不向上抛', async () => {
  const { deps } = fakeDeps();
  deps.avatar.setPreset = () => { throw new Error('存储满了'); };
  const r = await createChatToolExecutor(deps).execute(parseChatIntent('换成御姐'));
  assert.equal(r.ok, false);
  assert.match(r.receipt, /存储满了/);
});
