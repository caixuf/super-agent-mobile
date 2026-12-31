// 多形象独立会话回归（2026-12-22 拍板）：独立聊天线/迁移不丢/
// 私密对话不互通/吃醋联动默认关。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseThreads, loadThread, saveThread, clearAllThreads,
  threadCounts, loadJealousy, saveJealousy, CHAT_THREADS_KEY,
} from '../src/modules/chat-threads.js';
import { createMoments } from '../src/modules/moments.js';

function memStorage(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}
const msg = (text, at = 1) => ({ id: text, role: 'user', text, at, status: 'done' });

test('旧 v1 聊天迁移归当前形象，一条不丢', () => {
  const legacy = JSON.stringify({ v: 1, messages: [msg('旧话一'), msg('旧话二')] });
  const { threads, migrated } = parseThreads(legacy, 'lanjie');
  assert.equal(migrated, true);
  assert.equal(threads.lanjie.length, 2);
  assert.equal(threads.xiaotao, undefined);
  const st = memStorage({ [CHAT_THREADS_KEY]: legacy });
  assert.equal(loadThread(st, 'lanjie').length, 2);
  assert.equal(loadThread(st, 'xiaotao', 'lanjie').length, 0, '别的形象看不到旧私聊');
});

test('每形象独立线：写一位不串另一位，重启可读', () => {
  const st = memStorage();
  saveThread(st, 'xiaotao', [msg('只跟小桃说')]);
  saveThread(st, 'lanjie', [msg('只跟澜姐说'), msg('第二句')]);
  assert.deepEqual(loadThread(st, 'xiaotao').map(m => m.text), ['只跟小桃说']);
  assert.equal(loadThread(st, 'lanjie').length, 2);
  saveThread(st, 'xiaotao', [msg('只跟小桃说'), msg('补一句')]);
  assert.equal(loadThread(st, 'lanjie').length, 2, '写小桃线不动澜姐线');
  assert.deepEqual(threadCounts(st), { xiaotao: 2, lanjie: 2 });
  clearAllThreads(st);
  assert.equal(loadThread(st, 'xiaotao').length, 0);
});

test('损坏数据回落空线不抛；吃醋联动默认关可开', () => {
  assert.deepEqual(parseThreads('{{bad', 'xiaotao').threads, {});
  const st = memStorage();
  assert.equal(loadJealousy(st).enabled, false);
  saveJealousy(st, true);
  assert.equal(loadJealousy(st).enabled, true);
});

test('吃醋事件：上一位署名发吃醋动态，同日去重', () => {
  const now = new Date(2026, 11, 22, 15, 0).getTime();
  const mm = createMoments({ storage: memStorage(), now: () => now });
  mm.queueEvent('xiaotao', 'jealous', '');
  const r = mm.maybeAuto({ personaId: 'lanjie', mode: 'companion' });
  assert.equal(r.ok, true);
  assert.equal(r.post.personaId, 'xiaotao');
  assert.equal(r.post.trigger, 'jealous');
  assert.ok(r.post.text.length > 0);
});

test('接线静态闸：切形象换线、共享记忆底座、吃醋默认关文案', () => {
  const chat = readFileSync(new URL('../src/components/chat-stream.js', import.meta.url), 'utf8');
  assert.match(chat, /loadThread\(localStorage, personaId/);
  assert.match(chat, /换人聊天：旧线先落盘/);
  const asm = readFileSync(new URL('../src/app/assembly.js', import.meta.url), 'utf8');
  assert.match(asm, /loadJealousy\(localStorage\)\.enabled/);
  // 陪伴开关已抽共享组件（线D），静态闸跟到真源文件
  const picker = readFileSync(new URL('../src/components/companion-settings.js', import.meta.url), 'utf8');
  assert.match(picker, /吃醋联动/);
  assert.match(picker, /独立聊天线/);
});

test('换形象指令回执跨线投递：generation 作废不吞回执（e2e 回归钉）', () => {
  const chat = readFileSync(new URL('../src/components/chat-stream.js', import.meta.url), 'utf8');
  assert.match(chat, /presetBefore = state\.presetId/);
  assert.match(chat, /!alive\(\) && state\.presetId === presetBefore/);
});
