// 桃白两席硬伤修复守门（2026-12-31）：多形象行真最后一条/时间/未读、
// 真搜索（聊天/记忆/日程）、服务图标单色相、组件 CSS 硬编码色清零。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installDom, buildPhone } from './dom-shim.mjs';
import {
  buildConversations, buildSearchIndex, searchIndex,
  formatMessageTime, previewText,
} from '../src/modules/conversations.js';

const dom = installDom();
const { document } = dom;
const { mountHome } = await import('../src/components/home.js');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

const NOW = new Date(2026, 11, 31, 2, 30); // 2026-12-31 02:30 本地
const at = (d, h = 12, m = 0) => new Date(2026, 11, d, h, m).getTime();
const PERSONAS = [
  { id: 'xiaotao', name: '小桃', avatarSrc: 'a.jpg' },
  { id: 'lanjie', name: '澜姐', avatarSrc: 'b.jpg' },
  { id: 'tangtang', name: '糖糖', avatarSrc: 'c.jpg' },
];
const THREADS = {
  xiaotao: [
    { role: 'user', text: '早安', at: at(30, 8) },
    { role: 'assistant', text: '早呀，今天想吃什么？', at: at(31, 1, 5) },
  ],
  lanjie: [{ role: 'assistant', text: '方案我排好了', at: at(29, 21, 40) }],
  tangtang: [],
};

test('多好友行：按 last_msg_at 倒序（无 current 置顶）、无消息垫后', () => {
  const rows = buildConversations({
    friends: PERSONAS, threads: THREADS,
    unreadByBot: { lanjie: 2 }, now: NOW,
  });
  assert.deepEqual(rows.map((r) => r.id), ['xiaotao', 'lanjie', 'tangtang']);
  assert.equal(rows[1].preview, '方案我排好了');
  assert.equal(rows[1].timeLabel, '星期二'); // 12-29 周二（12-31 周四）
  assert.equal(rows[1].unread, 2, '未读认主动账真计数');
  assert.equal(rows[0].preview, '早呀，今天想吃什么？');
  assert.equal(rows[0].timeLabel, '01:05', '今天显示 HH:mm');
  assert.equal(rows[0].unread, 0);
  assert.equal('current' in rows[0], false, '无 current 字段');
  assert.equal('lv' in rows[0], false, '无 lv/亲密度字段');
  assert.equal(rows[2].hasMessages, false);
  assert.equal(rows[2].preview, '', '无消息不编预览');
  assert.equal(rows[2].timeLabel, '', '无消息不编时间');
});

test('预览：用户消息带「我：」、markdown 清理、图片占位', () => {
  assert.equal(previewText({ role: 'user', text: '好的' }), '我：好的');
  assert.equal(previewText({ role: 'assistant', text: '**好**\n```js\nx\n```' }),
    '好 [代码]');
  assert.equal(previewText({ role: 'assistant', text: '', imageIds: ['i1'] }), '[图片]');
  assert.equal(previewText(null), '');
});

test('时间口径：今天/昨天/星期/月日/年月日', () => {
  assert.equal(formatMessageTime(at(31, 0, 5), NOW), '00:05');
  assert.equal(formatMessageTime(at(30, 23, 59), NOW), '昨天');
  assert.equal(formatMessageTime(at(25), NOW), '星期五');
  assert.equal(formatMessageTime(new Date(2026, 10, 3).getTime(), NOW), '11月3日');
  assert.equal(formatMessageTime(new Date(2025, 10, 3).getTime(), NOW), '2025年11月3日');
  assert.equal(formatMessageTime(0, NOW), '');
});

test('私密模式：预览遮罩、搜索索引为空，不带正文', () => {
  const rows = buildConversations({
    friends: PERSONAS, threads: THREADS, privateMode: true, now: NOW,
  });
  assert.equal(rows[0].preview, '私密模式 · 点开查看');
  const idx = buildSearchIndex({
    personas: PERSONAS, threads: THREADS, privateMode: true,
    memories: [{ text: '喜欢拿铁', created: at(30) }],
  });
  assert.deepEqual(idx, []);
});

test('真搜索：聊天正文/记忆/日程全命中，新到旧，同文去重', () => {
  const idx = buildSearchIndex({
    personas: PERSONAS, threads: THREADS,
    memories: [{ text: '他喜欢拿铁咖啡', created: at(30, 9) }],
    tasks: [{ b: '买咖啡豆', s: '楼下超市', dueAt: new Date(at(31, 18)) }],
  });
  const hits = searchIndex(idx, '咖啡');
  assert.deepEqual(hits.map((h) => h.kind), ['task', 'memory']);
  assert.equal(searchIndex(idx, '方案')[0].personaId, 'lanjie');
  assert.equal(searchIndex(idx, '不存在的词').length, 0);
  assert.equal(searchIndex(idx, '  ').length, 0);
});

test('DOM：多形象行渲染真预览/时间/未读角标，点行切形象，搜索出真命中', () => {
  document.body.replaceChildren();
  dom.localStorage.clear();
  const phone = buildPhone(document);
  const screen = phone.querySelector('#screen-home');
  const opened = [];
  const conversations = buildConversations({
    friends: PERSONAS, threads: THREADS,
    unreadByBot: { lanjie: 3 }, now: NOW,
  });
  const idx = buildSearchIndex({
    personas: PERSONAS, threads: THREADS,
    memories: [{ text: '他喜欢拿铁咖啡', created: at(30, 9) }],
    tasks: [],
  });
  const home = mountHome(screen, {
    theme: 'xiaotao', counts: { memoryActive: 1 },
    conversations, searchIndex: idx,
    onGoto: () => {}, onOpenConversation: (id) => opened.push(id),
  });
  const rows = screen.querySelectorAll('.home-row');
  assert.equal(rows.length, 5, '3 好友行 + 2 服务号行（记忆/日程，微信式定版）');
  assert.match(rows[0].textContent, /小桃/);
  assert.doesNotMatch(rows[0].textContent, /当前|亲密度|专属/, '游戏化标签不上表面');
  assert.match(rows[0].textContent, /早呀，今天想吃什么？/);
  assert.match(rows[0].querySelector('.home-row__time').textContent, /01:05/);
  assert.match(rows[1].textContent, /澜姐/);
  assert.equal(rows[1].querySelector('.home-row__avbadge').textContent, '3');
  assert.match(rows[2].textContent, /糖糖/);
  assert.equal(rows[2].querySelector('.home-row__prev').textContent.trim(), '', '无消息预览留空不编（nbsp 撑高）');
  dom.fire(rows[1], 'click', {});
  assert.deepEqual(opened, ['lanjie'], '点谁聊谁 friendId 导航');
  // 真搜索：搜记忆正文出命中行，点命中去记忆屏
  const input = screen.querySelector('.home-msg__search-in');
  input.value = '拿铁';
  dom.fire(input, 'input', {});
  const hits = screen.querySelectorAll('.home-hit');
  assert.equal(hits.length, 1);
  assert.match(hits[0].textContent, /记忆/);
  assert.match(hits[0].textContent, /他喜欢拿铁咖啡/);
  assert.equal(screen.querySelector('.home-msg__list').hidden, true);
  // 清空恢复列表
  input.value = '';
  dom.fire(input, 'input', {});
  assert.equal(screen.querySelector('.home-msg__list').hidden, true, '搜索面清空回提示，列表不抢回（微信式搜索页）');
  home.destroy();
});

test('服务图标单色相：无 tone 分色类，统一 accent-soft 浅底', () => {
  const css = read('src/components/home.css');
  assert.doesNotMatch(css, /home-row__svc--(gold|sage|ink|plum|rose)/);
  assert.match(css, /\.home-row__svc\{[^}]*background:var\(--accent-soft\)/);
  assert.match(css, /\.home-row__svc\{[^}]*color:var\(--accent-text\)/);
  const js = read('src/components/home.js');
  assert.doesNotMatch(js, /tone: '(gold|sage|ink|plum|rose)'/);
});

test('硬编码色清零：tokens.css 之外组件/样式 CSS 无 hex/rgb/hsl 字面色', () => {
  const offenders = [];
  const walk = (dir) => {
    for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (e.name.endsWith('.css') && rel !== 'src/styles/tokens.css') {
        const body = read(rel).replace(/\/\*[\s\S]*?\*\//g, '');
        const hits = body.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g);
        if (hits) offenders.push(`${rel}: ${hits.join(',')}`);
      }
    }
  };
  walk('src');
  assert.deepEqual(offenders, []);
});
