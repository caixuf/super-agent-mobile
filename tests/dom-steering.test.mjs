// steering 用户面入口验收（2026-12-22 三席评审 P1）：
// composer busy 态插话、chat-stream 气泡分段顺序
// （user→插话→回复段，持久化与 history 同序）、工具执行中
// 停止时已派单明说。DOM 为 dom-shim 最小实现真 mount。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountComposer } = await import('../src/components/composer.js');
const { mountChatStream } = await import('../src/components/chat-stream.js');
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

function freshPhone() {
  document.body.replaceChildren();
  document.activeElement = document.body;
  dom.localStorage.clear();
  return buildPhone(document);
}
const memoryStub = {
  list: () => [], stats: () => ({ active: 0, candidate: 0 }),
  add: async (text) => ({ id: 'm1', text }),
  recall: async () => [],
};
function persisted() {
  const raw = JSON.parse(dom.localStorage.getItem('sa_chat_v1'));
  return raw.messages || Object.values(raw.threads || {}).flat();
}

test('composer busy 态：无字 spinner、有字变插话钮可发', () => {
  freshPhone();
  const mount = document.querySelector('#composerMount');
  const sent = [];
  const handle = mountComposer(mount, {
    theme: 'xiaotao', busy: true, onSend: (t, images, meta) => sent.push([t, meta]),
  });
  const textarea = mount.querySelector('textarea');
  const sendBtn = mount.querySelector('.composer__send');
  assert.equal(textarea.placeholder, '生成中…插话一句，下一轮就听');
  assert.equal(sendBtn.disabled, true, 'busy 无字不可发');
  assert.ok(sendBtn.classList.contains('is-busy'), 'busy 无字 spinner 态');
  textarea.value = '改查需要确认的';
  dom.fire(textarea, 'input');
  assert.equal(sendBtn.disabled, false, 'busy 有字插话钮可发');
  assert.ok(sendBtn.classList.contains('is-steer'));
  assert.equal(sendBtn.getAttribute('aria-label'), '插话发送，下一轮生效');
  dom.keydown(textarea, 'Enter');
  assert.deepEqual(sent, [['改查需要确认的', { busy: true, quote: null }]]);
  assert.equal(textarea.value, '', '插话发出后清空输入');
  handle.destroy();
});

test('chat-stream 插话分段：气泡/持久化/history 顺序 user→插话→回复段', async () => {
  freshPhone();
  const screen = document.querySelector('#screen-chat');
  screen.hidden = false;
  const modelCalls = [];
  let call = 0;
  const chat = mountChatStream(screen, {
    theme: 'xiaotao', llmConfigured: true, online: true,
    deps: {
      memory: memoryStub,
      extractByRules: () => [],
      extractByLLM: async () => [],
      chatStream: async (msgs, onDelta, opts) => '',
      chatWithTools: async (msgs, onDelta, opts) => {
        modelCalls.push(msgs.map((m) => [m.role, typeof m.content === 'string' ? m.content : '']));
        call += 1;
        if (call === 1) {
          onDelta('我看看');
          return { text: '我看看', toolCalls: [{ id: 'c1', name: 'task_status', args: {} }] };
        }
        if (call === 2) {
          onDelta('按新要求查完了');
          return { text: '按新要求查完了', toolCalls: [] };
        }
        onDelta('好的');
        return { text: '好的', toolCalls: [] };
      },
      toolLayer: {
        execute: async () => { await delay(50); return { ok: true, forModel: '旧结果' }; },
        subscribe: () => () => {},
        cancelQueued: () => {},
      },
      connect: { state: 'connected', configured: true },
    },
  });
  const pending = chat.send('查进度');
  await delay(20);
  assert.equal(chat.isBusy(), true);
  assert.equal(chat.steerOrQueue('改查需要确认的'), true, 'busy 插话受理');
  assert.match(screen.textContent, /插话 · 下一轮生效/, '插话脚注明说未生效状态');
  await pending;
  const msgs = persisted().filter((m) => m.text.trim());
  assert.deepEqual(msgs.map((m) => [m.role, m.text]), [
    ['user', '查进度'],
    ['assistant', '我看看'],
    ['user', '改查需要确认的'],
    ['assistant', '按新要求查完了'],
  ], '持久化顺序 user→助手段→插话→回复段');
  const domText = screen.textContent;
  assert.ok(domText.indexOf('查进度') < domText.indexOf('我看看')
    && domText.indexOf('我看看') < domText.indexOf('改查需要确认的')
    && domText.indexOf('改查需要确认的') < domText.indexOf('按新要求查完了'),
  'DOM 气泡顺序同持久化');
  assert.ok(modelCalls[1].some(([r, c]) => r === 'user' && c === '改查需要确认的'),
    '插话注入下一轮模型');
  // 下一条消息的 history 顺序同样正确
  await chat.send('嗯');
  const third = modelCalls[2].filter(([r]) => r === 'user' || r === 'assistant');
  assert.deepEqual(third.slice(-5).map(([r, c]) => [r, c]), [
    ['user', '查进度'],
    ['assistant', '我看看'],
    ['user', '改查需要确认的'],
    ['assistant', '按新要求查完了'],
    ['user', '嗯'],
  ], 'history 顺序 user→插话→回复段不乱');
  chat.destroy();
});

test('纯聊天 busy 排队：无 pi 循环插话排队，回完续跑不丢', async () => {
  freshPhone();
  const screen = document.querySelector('#screen-chat');
  screen.hidden = false;
  let call = 0;
  const chat = mountChatStream(screen, {
    theme: 'xiaotao', llmConfigured: true, online: true,
    deps: {
      memory: memoryStub,
      extractByRules: () => [],
      extractByLLM: async () => [],
      chatStream: async (msgs, onDelta, opts) => {
        call += 1;
        await delay(40);
        const text = call === 1 ? '第一条回复' : '排队条回复';
        onDelta(text);
        return text;
      },
    },
  });
  const pending = chat.send('第一条');
  await delay(15);
  assert.equal(chat.steerOrQueue('排队条'), true);
  assert.match(screen.textContent, /排队中 · 这条回完就接/);
  await pending;
  assert.deepEqual(persisted().filter((m) => m.text.trim()).map((m) => [m.role, m.text]), [
    ['user', '第一条'],
    ['assistant', '第一条回复'],
    ['user', '排队条'],
    ['assistant', '排队条回复'],
  ]);
  chat.destroy();
});

test('工具执行中停止：胶囊已推则明说已派出，下一轮不生成', async () => {
  freshPhone();
  const screen = document.querySelector('#screen-chat');
  screen.hidden = false;
  let receiptCb = null;
  let modelCalls = 0;
  const chat = mountChatStream(screen, {
    theme: 'xiaotao', llmConfigured: true, online: true,
    deps: {
      memory: memoryStub,
      extractByRules: () => [],
      extractByLLM: async () => [],
      chatStream: async (msgs, onDelta, opts) => '',
      chatWithTools: async (msgs, onDelta, opts) => {
        modelCalls += 1;
        onDelta('交给我');
        return {
          text: '交给我',
          toolCalls: [{ id: 'd1', name: 'delegate_task', args: { task: '修 CI', title: '修 CI' } }],
        };
      },
      toolLayer: {
        execute: async () => {
          receiptCb({
            type: 'accepted',
            capsule: {
              id: 'cap1', localId: 'cap1', phase: 'running',
              line: '交给我啦，我让后台去办：修 CI',
            },
          });
          await delay(60);
          return { ok: true, forModel: '已派' };
        },
        subscribe: (cb) => { receiptCb = cb; return () => {}; },
        cancelQueued: () => {},
      },
      connect: { state: 'connected', configured: true },
    },
  });
  const pending = chat.send('帮我修 CI');
  await delay(25);
  const stopBtn = screen.querySelector('.chat-stream__stop');
  assert.equal(stopBtn.hidden, false, '生成中停止钮可见');
  dom.fire(stopBtn, 'click');
  await pending;
  assert.equal(modelCalls, 1, '停止后下一轮模型不生成');
  assert.match(screen.textContent, /后台任务已经派出去了/,
    '胶囊已推，停止文案明说已派出不装没派');
  assert.match(screen.textContent, /交给我啦，我让后台去办/, '胶囊气泡在');
  chat.destroy();
});

test('双插话顺序 + 插话记忆抽取：两条插话保序注入、记住落盘', async () => {
  freshPhone();
  const screen = document.querySelector('#screen-chat');
  screen.hidden = false;
  const modelCalls = [];
  const added = [];
  let call = 0;
  const chat = mountChatStream(screen, {
    theme: 'xiaotao', llmConfigured: true, online: true,
    deps: {
      memory: {
        ...memoryStub,
        add: async (text) => { added.push(text); return { id: `m${added.length}`, text }; },
      },
      extractByRules: (t) => (t.includes('冰美式') ? ['我喜欢喝冰美式'] : []),
      extractByLLM: async () => [],
      chatStream: async () => '',
      chatWithTools: async (msgs, onDelta) => {
        modelCalls.push(msgs.map((m) => [m.role, typeof m.content === 'string' ? m.content : '']));
        call += 1;
        if (call === 1) {
          onDelta('我看看');
          return { text: '我看看', toolCalls: [{ id: 'c1', name: 'task_status', args: {} }] };
        }
        onDelta('都听你的');
        return { text: '都听你的', toolCalls: [] };
      },
      toolLayer: {
        execute: async () => { await delay(60); return { ok: true, forModel: '旧结果' }; },
        subscribe: () => () => {},
        cancelQueued: () => {},
      },
      connect: { state: 'connected', configured: true },
    },
  });
  const pending = chat.send('查进度');
  await delay(20);
  assert.equal(chat.steerOrQueue('记住我喜欢喝冰美式'), true);
  assert.equal(chat.steerOrQueue('顺便改查需要确认的'), true);
  await pending;
  await delay(20);
  const flat = modelCalls.flat().filter(([r]) => r === 'user').map(([, c]) => c);
  assert.ok(flat.indexOf('记住我喜欢喝冰美式') >= 0
    && flat.indexOf('记住我喜欢喝冰美式') < flat.lastIndexOf('顺便改查需要确认的'),
    '双插话注入保序（one-at-a-time 逐轮注入）');
  const msgs = persisted().filter((m) => m.text.trim());
  const texts = msgs.map((m) => m.text);
  assert.ok(texts.indexOf('记住我喜欢喝冰美式') < texts.indexOf('顺便改查需要确认的'),
    '持久化双插话保序');
  assert.ok(added.some((t) => t.includes('冰美式')), '插话规则抽取落盘');
  chat.destroy();
});
