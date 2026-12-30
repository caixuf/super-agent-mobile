import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHAT_TOOL_NAMES } from '../src/modules/chat-tools.js';
import { TOOL_REGISTRY } from '../src/modules/tool-layer.js';

// 双轨口径：chat-tools=本地规则（用户原话触发），tool-layer=模型
// function calling。两表不许静默重名分叉；唯一例外 show_web 是
// 同一工具双轨收敛（本地爱心指令与模型调用都产 webWidgets 沙箱
// iframe，语义同源），明说登记，新增重名仍红。
test('工具命名空间防撞：除 show_web 双轨收敛外无重名', () => {
  const modelNames = new Set(TOOL_REGISTRY.map((t) => t.name));
  const clash = CHAT_TOOL_NAMES.filter((n) => modelNames.has(n));
  assert.deepEqual(clash, ['show_web']);
});
