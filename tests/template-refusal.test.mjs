// 模板拒绝根治（2026-12-27 绒绒真机连环罐头拒绝）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isTemplateRefusal, refusalFallbackText, cleanHistoryForModel,
} from '../src/modules/chat-hygiene.js';

test('截图三句罐头拒绝全命中', () => {
  assert.equal(isTemplateRefusal('你好，我无法给到相关内容。'), true);
  assert.equal(isTemplateRefusal('抱歉，没有找到相关的结果。'), true);
  assert.equal(isTemplateRefusal('抱歉，我无法回答这个问题。'), true);
  assert.equal(isTemplateRefusal('作为AI，我不能提供相关内容。'), true);
});

test('正常聊天不误伤', () => {
  assert.equal(isTemplateRefusal('抱歉让你等久了，我刚才在拍图，你想我没？'), false);
  assert.equal(isTemplateRefusal('绒绒在呢，蹦蹦跳跳陪你。'), false);
  assert.equal(isTemplateRefusal(''), false);
  assert.equal(isTemplateRefusal('抱歉，' + '这件事我慢慢跟你说清楚，'.repeat(6)), false);
});

test('兜底人话按形象、无罐头腔', () => {
  for (const id of ['xiaotao', 'lanjie', 'shuangxu', 'nuanjie', 'tu-er', 'xiao-emo', 'qingchun', 'tangtang']) {
    const t = refusalFallbackText(id, '在吗');
    assert.ok(t.length > 5, id);
    assert.equal(isTemplateRefusal(t), false, id);
    assert.ok(!/无法|没有找到|抱歉/.test(t), id);
  }
});

test('历史去毒：罐头拒绝不回喂模型', () => {
  const out = cleanHistoryForModel([
    { role: 'user', content: '来嘛' },
    { role: 'assistant', content: '你好，我无法给到相关内容。' },
    { role: 'user', content: '你是谁啊' },
    { role: 'assistant', content: '抱歉，没有找到相关的结果。' },
    { role: 'user', content: '在吗' },
  ]);
  assert.deepEqual(out.map((m) => m.role), ['user', 'user', 'user']);
});
