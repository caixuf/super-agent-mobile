import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHAT_TOOL_NAMES } from '../src/modules/chat-tools.js';
import { TOOL_REGISTRY } from '../src/modules/tool-layer.js';

// 双轨口径：chat-tools=本地规则（用户原话触发），tool-layer=模型
// function calling。两表绝不重名，防任一线加同名工具静默分叉。
test('工具命名空间防撞：chat-tools 与 tool-layer 无重名', () => {
  const modelNames = new Set(TOOL_REGISTRY.map((t) => t.name));
  const clash = CHAT_TOOL_NAMES.filter((n) => modelNames.has(n));
  assert.deepEqual(clash, []);
});
