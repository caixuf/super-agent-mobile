// 沉浸感文案钉子（任务A）：聊天面确认闸+回执不说技术账话。
// 她在跟你说话：供应商名/账单/计费/只存本地不进气泡与弹窗正文，
// 费用只进 confirmDialog 的 note 小字；costCny 数据字段保留。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseChatIntent, createChatToolExecutor } from '../src/modules/chat-tools.js';

const BANNED = /MiniMax|¥|账单|计费|只存[^'"]*本地/;
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
// 去掉整行注释：注释里可以提供应商，文案不行。
const stripComments = (src) => src.split('\n')
  .filter((l) => !l.trim().startsWith('//')).join('\n');

test('chat-tools 文案无 MiniMax/¥/账单/计费/只存本地（清洗器自身除外）', () => {
  const src = stripComments(read('src/modules/chat-tools.js'));
  // humanReason 是把上游文案洗掉的清洗器，模式里必然出现这些词；
  // 它产出的文案由下面行为测试钉死，源码扫描排除该函数体。
  const withoutCleaner = src.replace(
    /function humanReason[\s\S]*?\n}\n/, '').replace(
    /function cleanIntercept[\s\S]*?\n}\n/, '');
  assert.doesNotMatch(withoutCleaner, BANNED);
  assert.doesNotMatch(withoutCleaner, /供应商/);
});

test('assembly 三工具确认闸：正文拟人，费用只进 note 小字', () => {
  const src = read('src/app/assembly.js');
  const start = src.indexOf('confirm: info => confirmDialog');
  assert.ok(start > 0, 'confirm 回调存在');
  const block = stripComments(src.slice(start, start + 1600));
  const nonNote = block.split('\n').filter((l) => !l.includes('note:')).join('\n');
  assert.doesNotMatch(nonNote, BANNED);
  assert.doesNotMatch(nonNote, /供应商|1K/);
  // 费用透明保留在 note 小字里
  assert.match(block, /note:.*生图约 ¥/);
  // 拟人标题/按钮
  assert.match(block, /想看我现在的样子吗？/);
  assert.match(block, /发给我看/);
  assert.match(block, /先不要/);
});

test('states confirmDialog 支持 note 小字行', () => {
  const src = read('src/components/states.js');
  assert.match(src, /states-dialog__note/);
  assert.match(src, /note = ''/);
});

function fakeDeps(over = {}) {
  const calls = [];
  return {
    calls,
    deps: {
      persona: { getCurrent: () => ({ id: 'tangtang', mode: 'assistant' }) },
      imageGen: {
        cfg: { providerId: 'minimax-cn', key: 'k' },
        capability: () => ({ supported: true }),
        estimateAvatarSetCost: (n) => Math.round(n * 0.143 * 1000) / 1000,
        generateAvatarImages: async (opts) => {
          calls.push(opts);
          return {
            images: Array.from({ length: opts.count },
              () => ({ dataUrl: 'data:image/jpeg;base64,AAAA' })),
            costCny: 0.143 * opts.count,
          };
        },
      },
      photo: { referenceImages: async () => ['data:image/jpeg;base64,REF'] },
      avatar: { setCustom: async () => {}, setUserAvatar: async () => {} },
      personaDrafts: {
        createDraft: (input) => ({
          id: 'd1', name: input.name_hint || '新朋友',
          concept: input.concept, appearance: input.appearance, status: 'draft',
        }),
        updateDraft: () => {},
      },
      ...over,
    },
  };
}

test('三工具 needs-confirm/成功/取消回执全无账话，costCny 保留', async () => {
  const { deps } = fakeDeps();
  const ex = createChatToolExecutor(deps);
  for (const text of ['发一张照片', '生成一个红裙形象']) {
    const ask = await ex.execute(parseChatIntent(text));
    assert.equal(ask.needsConfirm, true, text);
    assert.doesNotMatch(ask.receipt, BANNED, ask.receipt);
    assert.ok(ask.pending.costCny > 0, 'costCny 数据字段保留');
    const done = await ex.execute({ ...parseChatIntent(text), confirmed: true });
    assert.equal(done.ok, true, text);
    assert.doesNotMatch(done.receipt, BANNED, done.receipt);
    assert.ok(done.costCny > 0);
  }
  const personaAsk = await ex.execute({
    tool: 'create_persona', args: { concept: '练剑小仙侠', name_hint: '小小飞' },
  });
  assert.equal(personaAsk.needsConfirm, true);
  assert.doesNotMatch(personaAsk.receipt, BANNED, personaAsk.receipt);
  const personaDone = await ex.execute({
    tool: 'create_persona', confirmed: true,
    args: { concept: '练剑小仙侠', name_hint: '小小飞' },
  });
  assert.equal(personaDone.ok, true);
  assert.doesNotMatch(personaDone.receipt, BANNED, personaDone.receipt);
  assert.ok(personaDone.costCny > 0);

  const no = fakeDeps({ confirm: async () => false });
  const cancelled = await createChatToolExecutor(no.deps)
    .execute(parseChatIntent('发一张照片'));
  assert.equal(cancelled.cancelled, true);
  assert.doesNotMatch(cancelled.receipt, BANNED, cancelled.receipt);
  assert.equal(no.calls.length, 0);
});

test('失败回执：上游账话洗成人话，可操作信息保留', async () => {
  const cases = [
    ['账户余额不足（402）：去 MiniMax 后台充值后再生成', 'balance', /额度不够/],
    ['这家画不了图（404）：换 MiniMax 国内的 key 才能画图', 'not-supported', /画不了图/],
    ['被限流了（429）：等一分钟再生成（不会自动重试，避免重复扣费）', 'rate-limit', /等一分钟/],
    ['对方服务出错（500）：这次可能已扣费，确认余额再重试', 'server', /临时出了点问题/],
  ];
  for (const [message, kind, expect] of cases) {
    const { deps } = fakeDeps({ confirm: async () => true });
    deps.imageGen.generateAvatarImages = async () => {
      const e = new Error(message); e.kind = kind; throw e;
    };
    const r = await createChatToolExecutor(deps)
      .execute(parseChatIntent('发一张照片'));
    assert.equal(r.ok, false, message);
    assert.match(r.receipt, expect, r.receipt);
    assert.doesNotMatch(r.receipt, BANNED, r.receipt);
    assert.doesNotMatch(r.receipt, /供应商|扣费|余额/, r.receipt);
  }
});
