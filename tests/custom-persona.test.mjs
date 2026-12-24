import test from 'node:test';
import assert from 'node:assert/strict';
import { createCustomPersonaStore, validateProposal } from '../src/modules/custom-persona.js';
import { parseChatIntent, createChatToolExecutor } from '../src/modules/chat-tools.js';

function mem() { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; }
const IMG = 'data:image/jpeg;base64,' + 'A'.repeat(200);

test('parse: 聊天生成新形象带名字', () => {
  const i = parseChatIntent('给我生成一个新形象，练剑的Q版小仙侠，叫小小飞，活泼的开发搭子');
  assert.equal(i.tool, 'create_persona');
  assert.equal(i.args.name_hint, '小小飞');
  assert.match(i.args.concept, /练剑/);
});
test('parse: 疑问/否定不触发', () => {
  assert.equal(parseChatIntent('你觉得生成一个新形象怎么样'), null);
  assert.equal(parseChatIntent('不要生成新形象'), null);
});
test('draft→preview→token commit, 无令牌不入库', () => {
  const store = createCustomPersonaStore({ storage: mem() });
  const d = store.createDraft({ concept: '练剑小仙侠', name_hint: '小小飞' });
  assert.throws(() => store.commitDraft(d.id, 'fake'), /不能入库|令牌/);
  store.updateDraft(d.id, { status: 'preview_ready', image: IMG });
  assert.throws(() => store.commitDraft(d.id, 'model-said-ok'), /令牌/);
  const token = store.issueCommitToken(d.id);
  const p = store.commitDraft(d.id, token);
  assert.match(p.id, /^custom_/);
  assert.equal(p.name, '小小飞');
  assert.equal(store.list().length, 1);
  assert.equal(store.drafts().length, 0);
});
test('hardline 拒绝', () => {
  assert.equal(validateProposal({ concept: '萝莉形象' }).ok, false);
});
test('executor: 确认闸后生图出草稿预览, 取消不生图', async () => {
  const store = createCustomPersonaStore({ storage: mem() });
  let genCalls = 0;
  const mk = (confirm) => createChatToolExecutor({
    personaDrafts: store, confirm,
    imageGen: { generateAvatarImages: async () => { genCalls++; return { images: [{ dataUrl: IMG }], costCny: 0.143 }; },
      estimateAvatarSetCost: () => 0.143, capability: () => ({ supported: true }), cfg: {} },
  });
  const intent = { tool: 'create_persona', args: { concept: '练剑小仙侠', name_hint: '小小飞' } };
  const cancelled = await mk(async () => false).execute(intent);
  assert.equal(cancelled.cancelled, true);
  assert.equal(genCalls, 0);
  const r = await mk(async () => true).execute(intent);
  assert.equal(r.ok, true);
  assert.equal(genCalls, 1);
  assert.ok(r.personaDraft.draftId);
  assert.equal(store.getDraft(r.personaDraft.draftId).status, 'preview_ready');
  // 幂等复用不双花
  const r2 = await mk(async () => true).execute(intent);
  assert.equal(genCalls, 1);
  assert.equal(r2.personaDraft.draftId, r.personaDraft.draftId);
});
test('小小飞构思补全女生Q版锚点 + 人设文本钉女性', async () => {
  const store = createCustomPersonaStore({ storage: mem() });
  let prompt = '';
  const ex = createChatToolExecutor({
    personaDrafts: store, confirm: async () => true,
    imageGen: { generateAvatarImages: async (o) => { prompt = o.prompt; return { images: [{ dataUrl: IMG }], costCny: 0.143 }; },
      estimateAvatarSetCost: () => 0.143, capability: () => ({ supported: true }), cfg: {} },
  });
  const r = await ex.execute({ tool: 'create_persona', args: { concept: '练剑小仙侠', name_hint: '小小飞' } });
  assert.equal(r.ok, true);
  assert.match(prompt, /成年女性虚构角色，女生/);
  assert.match(prompt, /Q版女生小仙侠/);
  assert.match(prompt, /安妙依风/);
  assert.match(prompt, /不是男性/);
  const d = store.getDraft(r.personaDraft.draftId);
  assert.match(d.appearance, /成年女性Q版比例/);
});
