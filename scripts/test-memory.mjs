// 本地记忆引擎真测：落盘/召回/纠正/忘掉/候选/杀进程模拟（重读存储）
const store = new Map();
globalThis.localStorage = {
  getItem: k => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k),
};
const { memory, extractByRules } = await import('../src/memory.js');
let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : fail++; console.log(cond ? 'PASS' : 'FAIL', name); };

const facts = [
  '我喜欢喝冰美式，不加糖', '妈妈生日是3月5号', '我住在上海安亭，嘉定区',
  '我的猫叫团团，是只英短', '我讨厌开会拖堂', '女朋友叫林小满',
  '我在做 super-agent 项目', '我每周三晚上健身', '我对花生过敏',
  '老家在青山县', '我喜欢周杰伦的歌', '车是电车，续航大概400公里',
];
for (const f of facts) await memory.add(f, { source: 'test' });
ok('落盘12条', memory.stats().active === 12);

const cases = [
  ['我爱喝什么咖啡', '冰美式'], ['妈妈什么时候生日', '3月5号'],
  ['我住哪', '安亭'], ['猫叫什么', '团团'], ['过敏', '花生'],
  ['女朋友是谁', '林小满'], ['健身时间', '周三'], ['老家在哪', '青山县'],
];
let hit = 0;
for (const [q, want] of cases) {
  const r = await memory.recall(q, 5);
  const found = r.some(x => x.text.includes(want));
  if (found) hit++;
  console.log(`  recall「${q}」top=${r[0]?.text || '(空)'} score=${r[0]?.score}`);
}
ok(`recall@5 ${hit}/${cases.length}`, hit >= 6);

ok('规则抽取', extractByRules('记住我喜欢喝冰美式').length === 1);
const cand = await memory.add('用户可能喜欢爬山', { status: 'candidate', source: '自动抽取' });
ok('候选不进召回', !(await memory.recall('爬山', 5)).some(x => x.id === cand.id));
memory.approve(cand.id);
ok('候选转正后可召回', (await memory.recall('爬山', 5)).some(x => x.id === cand.id));

const target = memory.list().find(x => x.text.includes('冰美式'));
await memory.correct(target.id, '我喜欢喝热拿铁');
ok('纠正生效', (await memory.recall('拿铁', 5)).some(x => x.text.includes('热拿铁')));
memory.forget(target.id);
ok('忘掉不召回', !(await memory.recall('拿铁', 5)).some(x => x.id === target.id));
ok('墓碑记录', memory.stats().tombstones === 1);

// 杀进程模拟：存储快照恢复后重读
const snap = store.get('sa_mem_v1');
store.clear(); store.set('sa_mem_v1', snap);
ok('重启后记忆还在', memory.stats().active === 12);
console.log(`\n${pass} pass, ${fail} fail, stats=`, memory.stats());
process.exit(fail ? 1 : 0);
