// DOM 组件测试（R2 修复线 D）：home / secretary / connect / tasks /
// chat-stream / composer / message-bubble 的 mount/update/destroy 冒烟
// + P1-1 无时间待办假零、黑话清屏、密度折叠、停止生成等定向验收。
// DOM 为 tests/dom-shim.mjs 最小实现；布局/视觉仍由真 Chromium 验收。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, buildPhone } from './dom-shim.mjs';

const dom = installDom();
const { document } = dom;
const { mountHome } = await import('../src/components/home.js');
const { mountSecretary, deriveBriefing, normalizeSecretaryProps } =
  await import('../src/components/secretary.js');
const { mountConnect, pairCodeProblem } = await import('../src/components/connect.js');
const { mountTasks } = await import('../src/components/tasks.js');
const { mountChatStream } = await import('../src/components/chat-stream.js');
const { mountComposer } = await import('../src/components/composer.js');
const { mountMessageBubble } = await import('../src/components/message-bubble.js');

// dom-shim 无 closest/scrollIntoView：给元素补最小实现（真浏览器原生有）。
function matchesSimple(el, sel) {
  const tokens = sel.match(/([#.]?[\w-]+|\[[^\]]+\])/g) || [];
  return tokens.every((tok) => {
    if (tok.startsWith('#')) return el.id === tok.slice(1);
    if (tok.startsWith('.')) return el.classList.contains(tok.slice(1));
    if (tok.startsWith('[')) {
      const m = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(tok);
      const v = el.getAttribute(m[1]);
      return m[2] === undefined ? v !== null : v === m[2];
    }
    return el.tagName === tok.toUpperCase();
  });
}
function polyfill(root) {
  const walk = (node) => {
    for (const child of node.childNodes || []) {
      if (child.nodeType !== 1) continue;
      if (!child.closest) {
        child.closest = function closest(sel) {
          let n = this;
          while (n && n.nodeType === 1) {
            if (matchesSimple(n, sel)) return n;
            n = n.parentNode;
          }
          return null;
        };
      }
      if (!child.scrollIntoView) child.scrollIntoView = () => {};
      if (!child.select) child.select = () => {};
      walk(child);
    }
  };
  walk(root);
  return root;
}
function freshRoot(id = 'screen-home') {
  document.body.replaceChildren();
  document.activeElement = document.body;
  buildPhone(document);
  return document.querySelector(`#${id}`);
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('P1-1 秘书无时间待办不假零：计数/headline/列表三处一致', () => {
  const now = new Date();
  const props = normalizeSecretaryProps({
    now,
    snapshot: {
      items: [{
        id: 'local-task:t1', title: '买猫粮', at: null, kind: 'task',
        status: 'pending', detail: '来自今日待办', source: 'local-tasks',
      }],
      needYou: [], notifications: null, permissions: [],
      capabilities: { text: { available: true } }, timeline: [],
    },
    onCapture: () => {},
  });
  const brief = deriveBriefing(props);
  assert.equal(brief.counts.today, 1, '今日事项含无时间未完成待办');
  assert.equal(brief.counts.untimed, 1);
  assert.match(brief.headline, /没定时间/);
  assert.doesNotMatch(brief.headline, /暂时没有要紧事/);

  const root = freshRoot('screen-secretary');
  const handle = mountSecretary(root, {
    now,
    snapshot: {
      items: [{
        id: 'local-task:t1', title: '买猫粮', at: null, kind: 'task',
        status: 'pending', detail: '来自今日待办', source: 'local-tasks',
      }],
      needYou: [], notifications: null,
      permissions: [
        { key: 'notifications', status: 'granted' },
        { key: 'exact-alarm', status: 'prompt' },
        { key: 'location-background', status: 'prompt' },
      ],
      capabilities: {
        text: { available: true },
        voice: { available: false, reason: '浏览器无原生语音桥，App 内可用' },
        photo: { available: false, reason: '浏览器无原生相机桥，App 内可用' },
      },
      timeline: [],
    },
    onCapture: () => {}, onItemToggle: () => {},
  });
  polyfill(root);
  const stat = root.querySelectorAll('.sec-stat')[0];
  assert.match(stat.textContent, /今日事项/);
  assert.match(stat.textContent, /1/);
  assert.match(root.textContent, /买猫粮/);
  assert.doesNotMatch(root.textContent, /暂时没有要紧事/);
  // P1-2 黑话清屏：内部名不上屏
  for (const jargon of ['local-tasks', 'exact-alarm', 'location-background', '原生语音桥', '原生相机桥']) {
    assert.doesNotMatch(root.textContent, new RegExp(jargon), `${jargon} 不上屏`);
  }
  // P1-3 密度：禁用捕获合并一行、权限默认折叠只露已开启 x/8
  assert.equal(root.querySelectorAll('.sec-capture__tile').length, 1, '只剩文字记事大卡');
  assert.match(root.querySelector('.sec-capture__note').textContent, /语音速记和拍照记事：App 内可用/);
  assert.match(root.textContent, /已开启 1\/8/);
  assert.equal(root.querySelectorAll('.sec-perm__row').length, 0, '权限默认折叠');
  root.querySelector('[data-action="toggle-perm"]').click();
  polyfill(root);
  assert.equal(root.querySelectorAll('.sec-perm__row').length, 8);
  assert.match(root.textContent, /准时提醒/);
  assert.match(root.textContent, /后台位置/);
  // 浅比较早退：同 props update 不重建 hero
  const hero = root.querySelector('.sec-hero');
  handle.update({});
  assert.equal(root.querySelector('.sec-hero'), hero, '同值 update 不重建');
  handle.destroy();
  assert.equal(root.children.length, 0, 'destroy 清空');
});

test('home mount/update 浅比较/destroy + 离线不叠横幅', () => {
  const root = freshRoot('screen-home');
  const props = {
    theme: 'nova', online: false, llmConfigured: false,
    counts: { memoryActive: 2, memoryCandidate: 0, tasksOpen: 1, tasksOverdue: 0, needYou: 0 },
    onAsk: () => {}, onGoto: () => {},
  };
  const handle = mountHome(root, props);
  polyfill(root);
  assert.match(root.textContent, /今日还剩 1 件/);
  assert.doesNotMatch(root.textContent, /现在离线/, '离线只留 modeBar，首页不重复');
  const hero = root.querySelector('.home-msg');
  handle.update({ ...props });
  assert.equal(root.querySelector('.home-msg'), hero, '同值 update 不重建列表');
  handle.update({ counts: { ...props.counts, tasksOpen: 3 } });
  assert.notEqual(root.querySelector('.home-msg'), hero, '计数变了才重渲染');
  assert.match(root.textContent, /3件未完成|3 件未完成|3/);
  handle.destroy();
  assert.equal(root.children.length, 0);
});

test('connect mount/update 浅比较/destroy + 黑话清屏 + 配对格式/版本区分', () => {
  // P2 配对报错区分
  assert.match(pairCodeProblem('sa-pair://garbage'), /格式不对/);
  assert.doesNotMatch(pairCodeProblem('sa-pair://garbage'), /版本不支持/);
  assert.match(pairCodeProblem('sa-pair://v2?base=x'), /协议版本不支持：v2/);
  assert.match(pairCodeProblem('hello world'), /格式不对/);
  assert.equal(pairCodeProblem('sa-pair://v1?base=http%3A%2F%2F192.168.1.2%3A8765&code=abc12345'), null);
  assert.match(pairCodeProblem('{"v":2}'), /协议版本不支持/);
  assert.match(pairCodeProblem('{oops'), /格式不对/);

  const root = freshRoot('screen-connect');
  const props = {
    status: 'unconfigured', tier: 'home', online: false,
    config: {}, health: {}, tasks: [], needYou: [],
    onPairCode: async () => {}, onSaveConfig: async () => {},
  };
  const handle = mountConnect(root, props);
  polyfill(root);
  assert.match(root.textContent, /连接中心/);
  assert.match(root.textContent, /连接密码（token，就是主机给你的连接密码）/);
  for (const jargon of ['BYOK', '本地召回', '相机桥', 'admin token']) {
    assert.doesNotMatch(root.textContent, new RegExp(jargon), `${jargon} 不上屏`);
  }
  const head = root.querySelector('.connect__head');
  handle.update({ ...props });
  assert.equal(root.querySelector('.connect__head'), head, '同值 update 不全量重建');
  handle.destroy();
  assert.equal(root.children.length, 0);
});

test('tasks mount/添加反馈去重/uid 唯一/撤销 10s/浅比较/destroy', async () => {
  dom.localStorage.clear();
  dom.localStorage.setItem('sa_tasks_v1', JSON.stringify([
    { id: 't1', t: '--:--', b: '买猫粮', s: '', done: false, date: '2026-12-21' },
  ]));
  const root = freshRoot('screen-tasks');
  const props = { counts: { memoryCandidate: 0 }, syncConfigured: false, onGoto: () => {}, onCountsChange: () => {} };
  const handle = mountTasks(root, props);
  polyfill(root);
  assert.match(root.textContent, /买猫粮/);
  assert.equal(handle.getCounts().tasksOpen, 1, '无时间待办计入未完成（与秘书/首页一致）');
  const input = root.querySelector('.tasks__input');
  const label = root.querySelector('label.tasks__sr');
  assert.equal(label.getAttribute('for'), input.id, 'label 指向 uid 化 input');
  assert.match(input.id, /^tasks-\d+-new$/);

  // 添加：行内反馈不双出（只读屏播报），列表真多一条
  input.value = '倒垃圾';
  dom.fire(root.querySelector('.tasks__add'), 'submit');
  polyfill(root);
  assert.match(root.textContent, /倒垃圾/);
  assert.equal(root.querySelector('.tasks__feedback').textContent, '', '添加成功不行内绿字双出');
  assert.match(root.querySelector('[data-live]').textContent, /已添加/);
  assert.equal(handle.getCounts().tasksOpen, 2);

  // 双挂载 id 不撞（M12）
  const root2 = document.createElement('div');
  document.body.append(root2);
  const handle2 = mountTasks(root2, props);
  polyfill(root2);
  assert.notEqual(root2.querySelector('.tasks__input').id, input.id);
  handle2.destroy();

  // 删除撤销窗口 10 秒播报（波4：删除收进「··」菜单，先开菜单）
  root.querySelectorAll('[data-act="menu"]')[0].click();
  polyfill(root);
  const del = root.querySelectorAll('[data-act="delete"]')[0];
  del.click();
  polyfill(root);
  assert.equal(root.querySelector('.tasks__undo').hidden, false);
  assert.match(root.querySelector('[data-live]').textContent, /10 秒内可撤销/);
  root.querySelector('[data-act="undo"]').click();
  assert.equal(handle.getCounts().tasksOpen, 2, '撤销恢复');

  // 浅比较：同 props update 不重建列表
  polyfill(root);
  const list = root.querySelector('.tasks__list');
  handle.update({ ...props });
  assert.equal(root.querySelector('.tasks__list'), list, '同值 update 不重渲染');
  handle.destroy();
  assert.equal(root.children.length, 0);
});

test('chat-stream 停止生成真可用 + 离线横幅对稿33', async () => {
  dom.localStorage.clear();
  const root = freshRoot('screen-chat');
  let sawSignal = false;
  const chatStream = async (messages, onDelta, opts) => {
    sawSignal = !!opts?.signal;
    onDelta('你好');
    await new Promise((resolve, reject) => {
      opts.signal.addEventListener('abort', () => {
        const e = new Error('aborted');
        e.name = 'AbortError';
        e.partial = '你好';
        reject(e);
      }, { once: true });
    });
    return '你好世界';
  };
  const chat = mountChatStream(root, {
    theme: 'xiaotao', llmConfigured: true, online: false,
    deps: {
      memory: { list: () => [], stats: () => ({ candidate: 0 }), add: async () => null, recall: async () => [] },
      extractByRules: () => [], extractByLLM: async () => [], chatStream,
    },
  });
  polyfill(root);
  assert.match(root.textContent, /网络不太稳，她先把话记在本地，好了自动发/,
    '屏33 离线横幅在聊天屏');
  // 离线时走本地回执不进流式；切回在线再验停止
  chat.update({ online: true });
  const sending = chat.send('你好吗？');
  await tick(); await tick();
  const stop = root.querySelector('.chat-stream__stop');
  assert.equal(sawSignal, true, 'AbortSignal 真传给后端');
  assert.equal(stop.hidden, false, '生成中停止钮可见');
  stop.click();
  await sending;
  assert.match(root.textContent, /已停止生成/);
  assert.equal(stop.hidden, true, '停止后按钮收起');
  chat.destroy();
  assert.equal(root.children.length, 0);
});

test('composer 菜单方向键 + autosize 不每 input 读样式 + destroy', () => {
  freshRoot('screen-chat');
  const mount = document.querySelector('#composerMount');
  let styleReads = 0;
  const orig = globalThis.getComputedStyle;
  globalThis.getComputedStyle = (...a) => { styleReads += 1; return orig(...a); };
  try {
    const handle = mountComposer(mount, { theme: 'xiaotao', busy: false, onSend: () => {} });
    polyfill(mount);
    const textarea = mount.querySelector('textarea');
    const readsAfterMount = styleReads;
    for (let i = 0; i < 5; i++) {
      textarea.value = `草稿${i}`;
      dom.fire(textarea, 'input');
    }
    assert.equal(styleReads, readsAfterMount, 'autosize 缓存行高，不每 input getComputedStyle');

    const plus = mount.querySelector('.composer__plus');
    plus.click();
    polyfill(mount);
    const items = mount.querySelectorAll('.composer__grid-item');
    assert.equal(document.activeElement, items[0], '打开菜单聚焦首项');
    dom.keydown(items[0], 'ArrowDown');
    assert.equal(document.activeElement, items[1]);
    dom.keydown(items[1], 'ArrowUp');
    assert.equal(document.activeElement, items[0]);
    dom.keydown(items[0], 'End');
    assert.equal(document.activeElement, items[items.length - 1]);
    dom.keydown(document.activeElement, 'Home');
    assert.equal(document.activeElement, items[0]);
    dom.keydown(items[0], 'Escape');
    assert.equal(document.activeElement, plus, 'Esc 焦点还给 + 钮');
    handle.destroy();
    assert.equal(mount.children.length, 0);
  } finally {
    globalThis.getComputedStyle = orig;
  }
});

test('message-bubble 用户头像 + 复制/时间长按显现 + destroy', async () => {
  const root = freshRoot('screen-chat');
  const row = document.createElement('div');
  root.append(row);
  const handle = mountMessageBubble(row, {
    role: 'user', text: '记住我喜欢冰美式', at: Date.now(), status: 'done',
  });
  polyfill(row);
  assert.ok(row.querySelector('.message-bubble__avatar--user'), '用户气泡有头像');
  assert.ok(row.querySelector('.message-bubble__ops'), '复制+时间收进 ops');
  assert.equal(row.classList.contains('is-meta-open'), false);
  dom.fire(row.querySelector('.message-bubble__body'), 'pointerdown');
  await new Promise((r) => setTimeout(r, 520));
  assert.equal(row.classList.contains('is-meta-open'), true, '长按显现复制+时间');
  handle.update({ text: '改了' });
  assert.match(row.textContent, /改了/);
  handle.destroy();
  assert.equal(row.children.length, 0);
});

test('聊天记住失败脚注明说（R3 P1）：已配模型在线也不靠口头回复，候选不静默丢', async () => {
  dom.localStorage.clear();
  const root = freshRoot('screen-chat');
  const pause = {
    paused: true, kind: 'unknown',
    reason: '模型配置状态未确证（已保存的模型配置损坏），记忆写入已暂停',
    recovery: '去「我的 → 模型 API」重新保存模型配置后恢复',
  };
  const chat = mountChatStream(root, {
    theme: 'xiaotao', llmConfigured: true, online: true,
    deps: {
      memory: {
        list: () => [], stats: () => ({ candidate: 0 }),
        add: async () => null, recall: async () => [], writePaused: true,
      },
      extractByRules: () => ['我喜欢喝冰美式'],
      extractByLLM: async () => ['用户周末喜欢爬山'],
      chatStream: async (messages, onDelta) => { onDelta('记下了'); return '记下了'; },
      writePauseInfo: () => pause,
    },
  });
  polyfill(root);
  await chat.send('记住我喜欢喝冰美式');
  assert.match(root.textContent, /这条没存上/, '脚注必须纠正口头记下了');
  assert.match(root.textContent, /未确证/);
  assert.doesNotMatch(root.textContent, /已记住 1 条/);
  chat.destroy();
});

test('离线直答召回收紧（R3 P2）：弱相关条目不进「我记得这些」', async () => {
  dom.localStorage.clear();
  const root = freshRoot('screen-chat');
  const chat = mountChatStream(root, {
    theme: 'xiaotao', llmConfigured: true, online: false,
    deps: {
      memory: {
        list: () => [], stats: () => ({ candidate: 0 }), add: async () => null,
        recall: async () => [
          { text: '我喜欢喝冰美式', score: 0.42, parts: { cos: 0.5, keyword: 0.4 } },
          { text: '妈妈生日是3月5号', score: 0.11, parts: { cos: 0.08, keyword: 0 } },
        ],
      },
      extractByRules: () => [], extractByLLM: async () => [],
      chatStream: async () => '不该走到',
    },
  });
  polyfill(root);
  await chat.send('我喜欢喝什么？');
  assert.match(root.textContent, /冰美式/);
  assert.doesNotMatch(root.textContent, /妈妈生日/, '弱相关不得混进直答');
  chat.destroy();
});

test('转发降档真生效（R3 收口）：detailed import 档按 import admit 进 candidate，脚注不报已记住', async () => {
  dom.localStorage.clear();
  const root = freshRoot('screen-chat');
  const adds = [];
  const chat = mountChatStream(root, {
    theme: 'xiaotao', llmConfigured: false, online: true,
    deps: {
      memory: {
        list: () => [], stats: () => ({ candidate: adds.length }),
        add: async (text, opts) => {
          adds.push({ text, source: opts.source });
          return { id: 'x', text, status: opts.source === 'import' ? 'candidate' : 'active' };
        },
        recall: async () => [], writePaused: false,
      },
      // 不注入 extractByRulesDetailed：走生产缺省 detailed 真实现
      extractByLLM: async () => [],
      chatStream: async () => '不该走到',
    },
  });
  polyfill(root);
  await chat.send('转发：记住我喜欢喝冰美式');
  assert.deepEqual(adds, [{ text: '我喜欢喝冰美式', source: 'import' }],
    '转发内容必须按 import 档 admit，不得按聊天直达');
  assert.match(root.textContent, /转发内容 1 条待你确认/);
  assert.doesNotMatch(root.textContent, /已记住 1 条/);
  chat.destroy();
});
