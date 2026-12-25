// 聊天驱动配置真接线钉子（v1.1 集成线）：parse+execute 接真
// avatarStore（内存 storage），「换成御姐」真换预设/主题槽/人设 +
// 回执；新三预设（兔耳/小恶魔/清纯）可换；生成类费用确认闸
// 未确认绝不调生图，确认后才生成并启用；暧昧档默认普通、聊天可切。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseChatIntent, createChatToolExecutor } from '../src/modules/chat-tools.js';
import { createAvatarStore } from '../src/modules/avatar.js';

function freshStore(init = {}) {
  const m = new Map(Object.entries(init));
  return createAvatarStore({
    storage: {
      getItem: k => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => m.set(k, String(v)),
      removeItem: k => m.delete(k),
    },
  });
}

// 与 src/app/assembly.js 同形 deps（真入口，生成/确认注入假实现计数）
function wired(store, { confirmResult = false, genCalls = [] } = {}) {
  return createChatToolExecutor({
    avatar: {
      setPreset: id => store.setPreset(id),
      setCustom: async (dataUrl, meta) => {
        const srcs = (meta?.images || [{ dataUrl }]).map(i => i.dataUrl);
        store.addGenerated(srcs, { prompt: meta?.description || '', select: true });
      },
      setUserAvatar: async dataUrl => store.setUserGenerated(dataUrl),
      setUserName: name => store.setUserName(name),
      setTheme: theme => store.setPreset(theme === 'nova' ? 'lanjie' : 'xiaotao'),
      setAnimationEnabled: () => {},
    },
    persona: {
      getCurrent: () => ({
        id: store.currentAssistant().presetId, mode: store.getIntimacy(),
      }),
      setMode: mode => store.setIntimacy(mode),
    },
    imageGen: {
      generateAvatarImages: async ({ count }) => {
        genCalls.push(count);
        return {
          images: Array.from({ length: count }, () => ({
            dataUrl: 'data:image/jpeg;base64,' + 'A'.repeat(400),
          })),
          costCny: 0.143 * count,
        };
      },
      capability: () => ({ supported: true, reason: '可生图' }),
      cfg: { provider: 'minimax-cn' },
    },
    confirm: async () => confirmResult,
  });
}

test('聊天「换成御姐」真执行：预设/暗色主题槽/人设同步 + 回执', async () => {
  const store = freshStore();
  assert.equal(store.currentAssistant().presetId, 'xiaotao');
  const intent = parseChatIntent('换成御姐');
  assert.ok(intent);
  const r = await wired(store).execute(intent);
  assert.equal(r.ok, true);
  assert.match(r.receipt, /澜姐/);
  const cur = store.currentAssistant();
  assert.equal(cur.presetId, 'lanjie');
  assert.equal(cur.theme, 'nova');
  assert.match(store.personaPrompt(), /澜姐/);
});

test('新三预设聊天可换：兔耳/小恶魔/清纯日常，兔耳带活形象视频', async () => {
  const store = freshStore();
  for (const [text, id, name] of [
    ['换成兔耳', 'tu-er', '绒绒'],
    ['换成小恶魔', 'xiao-emo', '夜魅'],
    ['换成清纯日常', 'qingchun', '晴晴'],
  ]) {
    const r = await wired(store).execute(parseChatIntent(text));
    assert.equal(r.ok, true, text);
    assert.match(r.receipt, new RegExp(name), text);
    assert.equal(store.currentAssistant().presetId, id, text);
  }
  await wired(store).execute(parseChatIntent('换成兔耳'));
  assert.equal(store.currentAssistant().liveSrc, 'assets/presets/tu-er-live.mp4');
  await wired(store).execute(parseChatIntent('换成御姐'));
  assert.equal(store.currentAssistant().liveSrc, '');
});

test('生成类费用确认闸：未确认绝不调生图，确认后生成并启用', async () => {
  const store = freshStore();
  const genCalls = [];
  const intent = parseChatIntent('生成一个红裙御姐形象');
  assert.equal(intent.tool, 'generate_avatar');

  const no = await wired(store, { confirmResult: false, genCalls }).execute(intent);
  assert.equal(no.ok, false);
  assert.equal(no.cancelled, true);
  assert.deepEqual(genCalls, [], '未确认不得调用生图');
  assert.equal(store.currentAssistant().kind, 'preset');

  const yes = await wired(store, { confirmResult: true, genCalls }).execute(intent);
  assert.equal(yes.ok, true);
  assert.equal(genCalls.length, 1);
  assert.equal(store.currentAssistant().kind, 'generated');
  assert.match(yes.receipt, /新形象换好了/);
});

test('亲密度默认普通，聊天切暧昧/切回真落盘', async () => {
  const store = freshStore();
  assert.equal(store.getIntimacy(), 'assistant');
  const r = await wired(store).execute(parseChatIntent('切到暧昧模式'));
  assert.equal(r.ok, true);
  assert.equal(store.getIntimacy(), 'companion');
  assert.match(store.personaPrompt(), /暧昧陪伴/);
  await wired(store).execute(parseChatIntent('切回普通模式'));
  assert.equal(store.getIntimacy(), 'assistant');
});

test('改昵称聊天真执行，用户单源同步', async () => {
  const store = freshStore();
  const r = await wired(store).execute(parseChatIntent('改我昵称叫老李'));
  assert.equal(r.ok, true);
  assert.equal(store.currentUser().name, '老李');
  assert.match(store.personaPrompt(), /老李/);
});

test('手机能力聊天意图：设提醒/记事/读剪贴板真执行', async () => {
  const { createChatToolExecutor: mk, parseChatIntent: parse } =
    await import('../src/modules/chat-tools.js');
  const calls = [];
  const ex = mk({
    secretary: {
      createReminder: async (input) => { calls.push(['reminder', input]); return { nextFire: input.rule.at }; },
      captureText: async (input) => { calls.push(['capture', input]); return {}; },
      syncNativeAlarms: async () => ({ mode: 'native' }),
    },
    readClipboard: async () => '取件码 1234',
  });
  const r1 = await ex.execute(parse('提醒我明天9点开会'));
  assert.equal(r1.ok, true);
  assert.match(r1.receipt, /开会/);
  assert.equal(calls[0][1].title, '开会');
  const r2 = await ex.execute(parse('记一下快递在驿站'));
  assert.equal(r2.ok, true);
  assert.equal(calls[1][1].text, '快递在驿站');
  const rAsk = await ex.execute(parse('提醒我周五交材料'));
  assert.equal(rAsk.ok, true);
  assert.match(rAsk.receipt, /周五交材料/);
  assert.match(rAsk.receipt, /几点/);
  assert.match(rAsk.receipt, /还没设上/);
  assert.equal(calls.filter(([k]) => k === 'reminder').length, 1, '缺时间不得假设提醒');
  const r3 = await ex.execute(parse('读一下剪贴板'));
  assert.match(r3.receipt, /取件码 1234/);
});
