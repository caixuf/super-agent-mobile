// 她的朋友圈单测：频率闸/私密闸/点赞评论亲密度/删除淘汰/损坏回落/聊天解析。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createMoments, momentText, replyText, MOMENTS_KEY, MOMENTS_LIMITS, scenePrompt,
} from '../src/modules/moments.js';
import { parseChatIntent, createChatToolExecutor } from '../src/modules/chat-tools.js';

function memStorage() {
  const m = new Map();
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
    _m: m,
  };
}
// 2026-12-22 10:00 本地时间
const T0 = new Date(2026, 11, 22, 10, 0, 0).getTime();
const H = 3600_000;

test('手动发一条：模板文案+配图落盘，重启可读', () => {
  const st = memStorage();
  const mm = createMoments({ storage: st, now: () => T0 });
  const r = mm.post({ personaId: 'xiaotao', mode: 'companion', kind: 'miss', image: 'assets/x.jpg', source: 'manual' });
  assert.equal(r.ok, true);
  assert.ok(r.post.text.length > 0);
  assert.equal(r.post.image, 'assets/x.jpg');
  const mm2 = createMoments({ storage: st, now: () => T0 });
  assert.equal(mm2.list().length, 1);
  assert.equal(mm2.list()[0].id, r.post.id);
});

test('双档文案：普通档不撒娇想念，暧昧档想念句', () => {
  const miss = momentText('xiaotao', 'miss', 'companion', 0);
  const daily = momentText('xiaotao', 'miss', 'assistant', 0);
  assert.match(miss, /想/);
  assert.notEqual(miss, daily);
  for (const id of ['xiaotao', 'lanjie', 'shuangxu', 'nuanjie', 'tu-er', 'xiao-emo', 'qingchun']) {
    for (const kind of ['daily', 'mood', 'miss', 'celebrate']) {
      assert.ok(momentText(id, kind, 'companion', 1).length > 0, `${id}/${kind}`);
      assert.ok(momentText(id, kind, 'assistant', 1).length > 0, `${id}/${kind}/assistant`);
    }
  }
});

test('频率闸：自动每天至多一条、8h 间隔、深夜不发、开关可关', () => {
  const st = memStorage();
  let now = T0;
  const mm = createMoments({ storage: st, now: () => now });
  assert.equal(mm.maybeAuto({ personaId: 'xiaotao' }).ok, true);
  now += 9 * H; // 同日 19:00
  const r2 = mm.maybeAuto({ personaId: 'xiaotao' });
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'daily-auto');
  now = new Date(2026, 11, 23, 2, 0).getTime(); // 次日深夜
  assert.equal(mm.maybeAuto({ personaId: 'xiaotao' }).reason, 'quiet');
  now = new Date(2026, 11, 23, 9, 0).getTime();
  mm.setAuto(false);
  assert.equal(mm.maybeAuto({ personaId: 'xiaotao' }).reason, 'auto-off');
  mm.setAuto(true);
  assert.equal(mm.maybeAuto({ personaId: 'xiaotao' }).ok, true);
});

test('频率闸：手动每天至多 5 条、1 分钟防连点', () => {
  const st = memStorage();
  let now = T0;
  const mm = createMoments({ storage: st, now: () => now });
  assert.equal(mm.post({ personaId: 'xiaotao', source: 'manual' }).ok, true);
  assert.equal(mm.post({ personaId: 'xiaotao', source: 'manual' }).reason, 'gap');
  for (let i = 0; i < 4; i++) {
    now += 61_000;
    assert.equal(mm.post({ personaId: 'xiaotao', source: 'manual' }).ok, true);
  }
  now += 61_000;
  assert.equal(mm.post({ personaId: 'xiaotao', source: 'manual' }).reason, 'daily-total');
});

test('频率闸：自动首条不挡手动首发（防连点只算手动/聊天）', () => {
  const st = memStorage();
  const mm = createMoments({ storage: st, now: () => T0 });
  assert.equal(mm.maybeAuto({ personaId: 'xiaotao' }).ok, true);
  // 同一分钟内用户主动发：不被自动首条误挡
  assert.equal(mm.post({ personaId: 'xiaotao', source: 'chat' }).ok, true);
  // 手动连点仍挡
  assert.equal(mm.post({ personaId: 'xiaotao', source: 'manual' }).reason, 'gap');
});

test('私密模式不发、她不回评论；已有动态可看可删', () => {
  const st = memStorage();
  const mm = createMoments({ storage: st, now: () => T0 });
  const r = mm.post({ personaId: 'xiaotao', source: 'manual' });
  assert.equal(mm.post({ personaId: 'xiaotao', source: 'manual', privateMode: true }).reason, 'private');
  const c = mm.comment(r.post.id, '好看', { privateMode: true });
  assert.equal(c.ok, true);
  assert.equal(c.reply, null);
  assert.match(c.message, /私密/);
  assert.equal(mm.list().length, 1);
  assert.equal(mm.remove(r.post.id).ok, true);
  assert.equal(mm.list().length, 0);
});

test('点赞亲密度只计一次，取消不扣；评论回复+加分每日封顶', () => {
  const st = memStorage();
  let now = T0;
  const gains = [];
  const mm = createMoments({ storage: st, now: () => now, onGain: (id, d, why) => gains.push([id, d, why]) });
  const r = mm.post({ personaId: 'lanjie', mode: 'companion', source: 'manual' });
  assert.equal(mm.toggleLike(r.post.id).gained, 1);
  assert.equal(mm.toggleLike(r.post.id).gained, 0); // 取消
  assert.equal(mm.toggleLike(r.post.id).gained, 0); // 再赞不重复计
  for (let i = 0; i < 5; i++) {
    const c = mm.comment(r.post.id, '想你了', { mode: 'companion' });
    assert.equal(c.ok, true);
    assert.ok(c.reply.text.length > 0);
    assert.equal(c.reply.author, 'her');
  }
  const commentGain = gains.filter(g => g[2] === 'moment-comment')
    .reduce((a, g) => a + g[1], 0);
  assert.equal(commentGain, MOMENTS_LIMITS.commentGainCapPerDay);
  now += 24 * H;
  assert.equal(mm.comment(r.post.id, '早', {}).gained, 2); // 次日恢复
});

test('回复文案按情绪粗分：夸奖/想念/日常', () => {
  assert.ok(replyText('xiaotao', '你好漂亮', 'companion', 0).length > 0);
  assert.notEqual(
    replyText('xiaotao', '你好漂亮', 'companion', 0),
    replyText('xiaotao', '今天天气不错', 'companion', 0));
});

test('升级 pending 庆祝：重要事件当天发（绕每日自动一条，仍受间隔闸）', () => {
  const st = memStorage();
  let now = T0;
  const mm = createMoments({ storage: st, now: () => now });
  assert.equal(mm.maybeAuto({ personaId: 'xiaotao' }).ok, true); // 今日自动已发
  mm.queueCelebrate('xiaotao', '心动');
  now += 1 * H; // 间隔闸内顺延不丢
  assert.equal(mm.maybeAuto({ personaId: 'xiaotao', mode: 'companion' }).ok, false);
  assert.ok(mm.snapshot().pendingCelebrate);
  now += 2 * H; // 过 2 小时间隔，重要事件当天补发
  const r = mm.maybeAuto({ personaId: 'xiaotao', mode: 'companion' });
  assert.equal(r.ok, true);
  assert.equal(r.post.kind, 'celebrate');
  assert.equal(r.post.trigger, 'intimacy-level');
  assert.match(r.post.text, /心动/);
  assert.equal(mm.snapshot().pendingCelebrate, null);
});

test('上限淘汰与损坏数据回落', () => {
  const st = memStorage();
  const posts = Array.from({ length: 120 }, (_, i) => ({
    id: `m${i}`, personaId: 'xiaotao', kind: 'daily', source: 'auto',
    text: `动态${i}`, image: '', createdAt: T0 + i * 1000, liked: false, comments: [],
  }));
  st.setItem(MOMENTS_KEY, JSON.stringify({ v: 1, posts, cfg: { auto: true } }));
  const mm = createMoments({ storage: st, now: () => T0 });
  assert.equal(mm.list().length, MOMENTS_LIMITS.maxPosts);
  assert.equal(mm.list()[0].text, '动态119');

  const st2 = memStorage();
  st2.setItem(MOMENTS_KEY, '{坏了');
  const mm2 = createMoments({ storage: st2, now: () => T0 });
  assert.equal(mm2.list().length, 0);
  assert.equal(mm2.snapshot().corrupted, true);
});

test('clearAll 删键+内存失效', () => {
  const st = memStorage();
  const mm = createMoments({ storage: st, now: () => T0 });
  mm.post({ personaId: 'xiaotao', source: 'manual' });
  mm.clearAll();
  assert.equal(st.getItem(MOMENTS_KEY), null);
  assert.equal(mm.list().length, 0);
});

test('聊天解析：发朋友圈命中，疑问/否定/引用不执行', () => {
  assert.deepEqual(parseChatIntent('发条朋友圈'),
    { tool: 'post_moment', args: { kind: 'daily' }, confidence: 0.95 });
  assert.equal(parseChatIntent('发条朋友圈庆祝一下').args.kind, 'celebrate');
  assert.equal(parseChatIntent('发一条想念的朋友圈').args.kind, 'miss');
  assert.deepEqual(parseChatIntent('发条朋友圈：今天超开心').args,
    { kind: 'daily', text: '今天超开心' });
  assert.deepEqual(parseChatIntent('发个朋友圈吧'),
    { tool: 'post_moment', args: { kind: 'daily' }, confidence: 0.95 });
  assert.equal(parseChatIntent('你觉得发朋友圈好吗'), null);
  assert.equal(parseChatIntent('不要发朋友圈'), null);
  assert.equal(parseChatIntent('他说发条朋友圈'), null);
});

test('聊天执行：真发+回执，闸住明说，未接线明说', async () => {
  const st = memStorage();
  const mm = createMoments({ storage: st, now: () => T0 });
  const ex = createChatToolExecutor({
    moments: { post: ({ kind, text }) => mm.post({ personaId: 'xiaotao', kind, text, source: 'chat' }) },
  });
  const r = await ex.execute(parseChatIntent('发条朋友圈：今天超开心'));
  assert.equal(r.ok, true);
  assert.match(r.receipt, /朋友圈发好啦/);
  assert.equal(mm.list()[0].text, '今天超开心');
  const r2 = await ex.execute(parseChatIntent('发条朋友圈'));
  assert.equal(r2.ok, false); // 1 分钟防连点
  assert.match(r2.receipt, /缓一分钟/);
  const ex2 = createChatToolExecutor({});
  const r3 = await ex2.execute(parseChatIntent('发条朋友圈'));
  assert.equal(r3.ok, false);
  assert.match(r3.receipt, /还没接好/);
});

test('评论回复分档：普通档不暧昧，徽章 kind 对齐', () => {
  const assistant = replyText('xiaotao', '你好漂亮', 'assistant', 0);
  assert.doesNotMatch(assistant, /只给你看|别人都没有/);
  const st = memStorage();
  const mm = createMoments({ storage: st, now: () => T0 });
  const r = mm.post({ personaId: 'xiaotao', mode: 'assistant', kind: 'miss', source: 'manual' });
  assert.equal(r.post.kind, 'daily');
  const c = mm.comment(r.post.id, '好看', { mode: 'assistant' });
  assert.doesNotMatch(c.reply.text, /只给你看/);
});

test('未读计数与 markSeen', () => {
  const st = memStorage();
  let now = T0;
  const mm = createMoments({ storage: st, now: () => now });
  mm.post({ personaId: 'xiaotao', source: 'manual' });
  assert.equal(mm.unreadCount(), 1);
  mm.markSeen();
  assert.equal(mm.unreadCount(), 0);
  now += 61_000;
  mm.post({ personaId: 'xiaotao', source: 'manual' });
  assert.equal(mm.unreadCount(), 1);
});

test('删帖不绕闸不刷分：日计数持久化', () => {
  const st = memStorage();
  let now = T0;
  const gains = [];
  const mm = createMoments({ storage: st, now: () => now, onGain: (id, d) => gains.push(d) });
  for (let i = 0; i < 5; i++) {
    const r = mm.post({ personaId: 'xiaotao', source: 'manual' });
    assert.equal(r.ok, true);
    mm.toggleLike(r.post.id);
    mm.remove(r.post.id);
    now += 61_000;
  }
  assert.equal(mm.post({ personaId: 'xiaotao', source: 'manual' }).reason, 'daily-total');
  assert.ok(gains.reduce((a, b) => a + b, 0) <= 3);
});

test('配图 dataURL 不复制落盘，只存引用标记', () => {
  const st = memStorage();
  const mm = createMoments({ storage: st, now: () => T0 });
  const big = `data:image/jpeg;base64,${'A'.repeat(500_000)}`;
  const r = mm.post({ personaId: 'xiaotao', source: 'manual', image: big });
  assert.equal(r.ok, true);
  assert.equal(r.post.image, '');
  assert.equal(r.post.imageRef, 'current');
  assert.ok(st.getItem(MOMENTS_KEY).length < 10_000);
});

test('落盘失败回滚明说，不假成功', () => {
  const st = memStorage();
  const mm = createMoments({ storage: st, now: () => T0 });
  const orig = st.setItem;
  st.setItem = () => { throw new Error('QuotaExceeded'); };
  const r = mm.post({ personaId: 'xiaotao', source: 'manual' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'storage-full');
  assert.equal(mm.list().length, 0);
  st.setItem = orig;
});

test('损坏数据隔离备份', () => {
  const st = memStorage();
  st.setItem(MOMENTS_KEY, '{坏了');
  const mm = createMoments({ storage: st, now: () => T0 });
  mm.list();
  assert.equal(st.getItem(`${MOMENTS_KEY}_quarantine`), '{坏了');
});

test('否定/疲惫评论不回夸奖句', () => {
  assert.doesNotMatch(replyText('xiaotao', '不好看', 'companion', 0), /被你夸/);
  assert.match(replyText('xiaotao', '今天加班好累', 'companion', 0), /辛苦|累|歇/);
});

test('切形象不串人设：小桃今日已发不挡晴晴首条，文案/配图跟晴晴', () => {
  const st = memStorage();
  let now = T0;
  const mm = createMoments({ storage: st, now: () => now });
  assert.equal(mm.maybeAuto({ personaId: 'xiaotao', image: 'assets/xiaotao-card-crop.jpg' }).ok, true);
  now += 5 * 60_000;
  const r = mm.maybeAuto({ personaId: 'qingchun', mode: 'companion', image: 'assets/presets/qingchun-hero.jpg' });
  assert.equal(r.ok, true, '旧形象今日自动条不挡新形象首条');
  assert.equal(r.post.personaId, 'qingchun');
  assert.equal(r.post.image, 'assets/presets/qingchun-hero.jpg');
  assert.doesNotMatch(r.post.text, /桃桃/);
  assert.equal(mm.list()[0].personaId, 'qingchun', '最新动态署名当前形象');
  assert.equal(mm.list()[1].personaId, 'xiaotao', '历史动态保留原署名');
  // 同人设仍受每日自动闸
  now += 9 * H;
  assert.equal(mm.maybeAuto({ personaId: 'qingchun' }).reason, 'daily-auto');
});

test('庆祝动态配图不串当前形象：pending 人设与当前不同则不带当前图', () => {
  const st = memStorage();
  const mm = createMoments({ storage: st, now: () => T0 });
  mm.queueCelebrate('xiaotao', '心动');
  const r = mm.maybeAuto({ personaId: 'qingchun', image: 'assets/presets/qingchun-hero.jpg' });
  assert.equal(r.ok, true);
  assert.equal(r.post.personaId, 'xiaotao');
  assert.equal(r.post.image, '', '不把晴晴的图配到小桃署名下');
});

test('聊天解析变体（2026-12-23 P1 触发失效）：换场景/在你的朋友圈里发+scene 透传', async () => {
  const a = parseChatIntent('发个朋友圈吧，换个场景');
  assert.equal(a?.tool, 'post_moment');
  assert.equal(a.args.kind, 'daily');
  const b = parseChatIntent('在你的朋友圈里发一条动态吧');
  assert.equal(b?.tool, 'post_moment');
  const c = parseChatIntent('发条朋友圈，换到海边');
  assert.equal(c?.tool, 'post_moment');
  assert.match(c.args.scene || '', /海边/);
  const d = parseChatIntent('你发一条朋友圈吧，在咖啡馆里');
  assert.equal(d?.tool, 'post_moment');
  assert.match(d.args.scene || '', /咖啡馆/);
  assert.equal(parseChatIntent('不要发朋友圈'), null);
  assert.equal(parseChatIntent('发照片到朋友圈'), null);
  // scene 透传到 moments 落盘（枚举映射+原文保留），场景图 prompt 用得上
  const st = memStorage();
  const mm = createMoments({ storage: st, now: () => T0 });
  const r = mm.post({ personaId: 'tangtang', kind: 'daily', source: 'chat', sceneText: '换到海边栈道' });
  assert.equal(r.ok, true);
  assert.equal(r.post.scene, 'seaside');
  assert.match(r.post.sceneText || '', /海边/);
  const st2 = memStorage();
  const mm2 = createMoments({ storage: st2, now: () => T0 });
  const r2 = mm2.post({ personaId: 'tangtang', kind: 'daily', source: 'chat', sceneText: '雪山木屋前' });
  assert.equal(r2.ok, true);
  assert.match(r2.post.sceneText || '', /雪山/);
  assert.match(scenePrompt('tangtang', r2.post.scene, { sceneText: r2.post.sceneText }), /雪山/);
  // 执行器把 scene 交给 deps，不丢弃
  let seen = null;
  const ex = createChatToolExecutor({
    moments: { post: async (args) => { seen = args; return { ok: true }; } },
  });
  const er = await ex.execute(parseChatIntent('发条朋友圈，换到海边'));
  assert.equal(er.ok, true);
  assert.match(seen.scene || '', /海边/);
});
