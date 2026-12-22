// 召回基准：旧加权公式 vs P0（RRF+赫布+synapse+时态），同集量化 recall@5/MRR
import { rankItems, keywordScore } from '../src/modules/recall.js';
const NOW = 1_767_225_600_000, DAY = 86400e3; let seq = 0;
const item = (text, over = {}) => ({ id: 'b' + (++seq), text, status: 'active', confidence: 0.8,
  cluster: null, created: NOW - 60 * DAY, updated: NOW - 30 * DAY, valid_from: NOW - 60 * DAY,
  valid_until: null, flags: [], vec: null, hits: 0, last_recalled: null, ...over });
const facts = [], queries = [];
const topics = [['冰美式咖啡','咖啡豆埃塞俄比亚','咖啡杯白色'],['花生过敏','过敏药随身带','餐厅避开花生'],
['妈妈生日三月','妈妈喜欢百合花','生日蛋糕预订'],['爬山健身','登山鞋新买的','周末去佘山'],
['猫叫团团','猫粮三文鱼味','团团疫苗到期'],['考研电子信息','数学复习进度','英语弱项补强']];
for (const [main, linked, extra] of topics) {
  const m = item('用户' + main, { hits: 25, last_recalled: NOW - DAY });
  const l = item(linked, { coact: { [m.id]: 18 } }); m.coact = { [l.id]: 18 };
  facts.push(m, l, item(extra), item('无关琐事记录' + seq));
  queries.push({ q: main.slice(0, 3), want: [m.id, l.id] });
}
function oldRank(q) { // 旧公式复刻
  return facts.map((it) => ({ id: it.id, s: 0.3 * keywordScore(q, it.text) + 0.08 + 0.1 * Math.pow(0.5, 30 / 180) }))
    .filter((x) => keywordScore(q, facts.find((f) => f.id === x.id).text) > 0)
    .sort((a, b) => b.s - a.s).slice(0, 5).map((x) => x.id);
}
function metrics(rankFn) {
  let hit = 0, mrr = 0, total = 0;
  for (const { q, want } of queries) {
    const r = rankFn(q); total += want.length;
    hit += want.filter((w) => r.includes(w)).length;
    const first = r.findIndex((id) => want.includes(id));
    mrr += first >= 0 ? 1 / (first + 1) : 0;
  }
  return { recallAt5: +(hit / total).toFixed(3), mrr: +(mrr / queries.length).toFixed(3) };
}
console.log(JSON.stringify({ queries: queries.length, facts: facts.length,
  old: metrics(oldRank), p0: metrics((q) => rankItems(facts, q, null, { now: NOW, limit: 5 }).map((r) => r.id)) }, null, 2));
