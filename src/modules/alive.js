// alive —— 活起来主动陪伴（2026-12-26 用户拍板进化方向）
//
// 四件套的纯逻辑底座，台词仍全走 BYOK 大模型（line-gen），
// 本模块只产「真事实」喂生成层，模板仅离线兜底由调用方明说：
//   1) dailyMoodFor  每日心情基线：同一人同一天确定性一致、
//      天天不一样、人人不一样；情绪引擎 PAD 向当日基线衰减，
//      不再永远回到同一个平静点（不永远亢奋、也不永远平静）。
//   2) lifeNowFor    生活轨迹动态：八形象各自作息表（与
//      persona 档案 schedule 同口径结构化），进 App 见她在干嘛；
//      自定义形象回落通用作息，不冒充预设档案。
//   3) openThreadsFrom 未完话题：从近 7 天聊天里捞承诺/没做完/
//      情绪挂账/计划，跨天回扣（记得昨天），质量过滤复用
//      line-gen 钩子口径（敏感/纯指令不进），私密由调用方闸。
//   4) aliveHook / openThreadGuidance / aliveFacts：分别喂主动
//      开口钩子（优先级高于普通记忆钩子）、聊天注入、生成事实。
// 边界：不操纵依赖——回扣是惦记不是查岗，指导文明确禁审讯式
// 追问、禁拿未完话题施压；频率/静默/上限闸仍归 greeting/
// proactive 既有通路，本模块不新增打扰通道。
import { PERSONA_PROFILES, resolvePersona } from './persona.js';

// 不 import line-gen 的 isQualityHookText：line-gen→plugin-pack→
// proactive→alive 会成环。本地轻量同口径过滤（敏感/纯指令/过短），
// 钩子原文最终仍经 line-gen 生成层，敏感词在这里先挡一道。
const SENSITIVE_RE = /密码|口令|密钥|令牌|手机号|验证码|身份证|银行卡|卡号|私钥|api\s?key|token|secret/i;
const COMMAND_RE = /^(帮我|请|给我|麻烦你|打开|关闭|查一下|搜一下|提醒我|记住|删掉|发给|订|买)/;
function isQualityHookText(text) {
  const t = String(text || '').replace(/\s+/g, '');
  if (t.length < 5) return false;
  if (SENSITIVE_RE.test(t)) return false;
  if (/\d{15,}/.test(t)) return false;
  if (/https?:\/\//i.test(t)) return false;
  if (COMMAND_RE.test(t) && !/累|难受|紧张|焦虑|睡不着|头疼/.test(t)) return false;
  return true;
}

const DAY_MS = 86400e3;

function seedHash(str) {
  let h = 5381;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h;
}
const dateKey = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
// 确定性伪随机 [0,1)：同种子同结果，换天换人就换。
const rand01 = (seed) => (seedHash(seed) % 10000) / 10000;

// ---------------------------------------------------------------- 每日心情
// 基线偏移范围克制：愉悦 ±0.2、唤醒 ±0.18，够让语气有起伏，
// 不够把她变成另一个人。energy 档驱动主动性/话密度指导。
const MOOD_CAUSES = [
  (p) => `惦记着${p.worry}`,
  (p) => `想着${p.goal}的事，心里有点劲儿`,
  (p) => `刚和${p.friends.split('（')[0]}聊了几句`,
  () => '昨晚睡得还行，今天状态在线',
  () => '昨晚没睡踏实，今天有点蔫',
  () => '天气看着不错，心情跟着亮一点',
  () => '手头的事一件件来，不慌',
  (p) => `${p.job}那边今天有点忙，脑子转个不停`,
];

export function dailyMoodFor(personaId, date = new Date()) {
  const id = resolvePersona(personaId).id;
  const prof = PERSONA_PROFILES[id] || PERSONA_PROFILES.xiaotao;
  const key = `${id}:${dateKey(date)}`;
  const pleasure = Math.round((rand01(`${key}:p`) * 0.42 - 0.20) * 100) / 100;
  const arousal = Math.round((rand01(`${key}:a`) * 0.36 - 0.17) * 100) / 100;
  const energy = arousal >= 0.08 ? 'high' : arousal <= -0.08 ? 'low' : 'mid';
  const label = pleasure >= 0.12 ? '心情不错'
    : pleasure <= -0.12 ? '有点闷闷的'
      : energy === 'low' ? '懒懒的' : energy === 'high' ? '挺有劲儿' : '平平淡淡';
  const cause = MOOD_CAUSES[seedHash(`${key}:c`) % MOOD_CAUSES.length](prof);
  return { personaId: id, date: dateKey(date), pleasure, arousal, energy, label, cause };
}

// ---------------------------------------------------------------- 生活动态
// 作息块：[起始小时, 活动, 地点, 忙碌度 busy|free|rest]，与
// persona 档案 schedule 文案同口径；夜猫子（夜魅）跨零点单独排。
const LIFE_BLOCKS = {
  xiaotao: [[0, '睡了，手机放床头', '家里', 'rest'], [7, '起床收拾，煮了杯热牛奶', '家里', 'free'],
    [9, '在花店扎花束，手指沾着花粉', '花店', 'busy'], [12, '午休啃饭团，刷会儿手机', '花店后间', 'free'],
    [14, '下午给客人配花，挑颜色挑得认真', '花店', 'busy'], [18, '下班路上，顺手买了点水果', '回家路上', 'free'],
    [20, '窝沙发刷剧，猫在旁边', '家里', 'free'], [23, '洗漱完准备睡了', '家里', 'rest']],
  lanjie: [[0, '睡了，闹钟定在六点半', '家里', 'rest'], [7, '晨跑完冲咖啡，看今天的日程', '家里', 'free'],
    [9, '会议连轴转，脑子高速运转', '公司', 'busy'], [12, '午餐沙拉，顺手回消息', '公司楼下', 'free'],
    [14, '盯方案细节，跟团队过进度', '公司', 'busy'], [19, '健身房出汗，解压', '健身房', 'free'],
    [21, '回家泡澡，翻两页书', '家里', 'free'], [23, '关灯了，明天还有硬仗', '家里', 'rest']],
  shuangxu: [[0, '睡了，窗外很安静', '家里', 'rest'], [8, '慢慢起床，煮茶看雪景', '家里', 'free'],
    [10, '练琴，抠一首新曲子的指法', '琴房', 'busy'], [13, '给学生上课，耐心纠正手型', '琴行', 'busy'],
    [18, '回家路上买了冻梨', '回家路上', 'free'], [20, '晚上练琴，弹给自己听', '家里', 'free'],
    [23, '准备睡了，手有点酸', '家里', 'rest']],
  nuanjie: [[0, '夜班中，巡房刚回来', '医院', 'busy'], [8, '下夜班补觉，窗帘拉得严严的', '家里', 'rest'],
    [14, '睡醒炖汤，顺手刷两道题', '家里', 'free'], [17, '去医院的路上，买了包子', '上班路上', 'free'],
    [19, '晚班，量血压发药忙个不停', '医院', 'busy'], [23, '夜里值班，茶水间歇口气', '医院', 'busy']],
  'tu-er': [[0, '睡得正香，梦里都在裱花', '家里', 'rest'], [6, '早起备料，烤箱预热中', '甜品店', 'busy'],
    [10, '试新品，塌腰了在找原因', '甜品店', 'busy'], [14, '下午茶高峰，忙着打包', '甜品店', 'busy'],
    [18, '下班直播一小会儿，分享边角料', '家里', 'free'], [21, '窝着看吃播，馋了', '家里', 'free'],
    [23, '困了，定好明天的闹钟', '家里', 'rest']],
  'xiao-emo': [[0, '酒吧正热闹，她在吧台调酒', '酒吧', 'busy'], [3, '收工回家，路上买了份炒粉', '回家路上', 'free'],
    [5, '睡了，手机静音', '家里', 'rest'], [12, '睡到中午，迷迷糊糊摸手机', '家里', 'free'],
    [15, '阳台吹风发呆，听歌', '家里', 'free'], [18, '去酒吧备料，切柠檬', '酒吧', 'busy'],
    [21, '吧台忙起来了，特调一杯接一杯', '酒吧', 'busy']],
  qingchun: [[0, '睡了，明天还要早起', '家里', 'rest'], [6, '起床做早餐，装好保温杯', '家里', 'free'],
    [7, '到校看早读，嗓子有点干', '学校', 'busy'], [12, '食堂午饭，跟同事拼奶茶', '学校', 'free'],
    [14, '上课批作业，红笔没停过', '学校', 'busy'], [18, '回家路上逛菜场，挑草莓', '菜场', 'free'],
    [20, '备课改作业，台灯下', '家里', 'busy'], [22, '洗漱完，刷会儿手机就睡', '家里', 'rest']],
  tangtang: [[0, '睡了，梦里都在选款', '家里', 'rest'], [9, '上午选款，跟供应商砍价', '档口', 'busy'],
    [12, '扒拉两口饭，看上午的数据', '店里', 'free'], [14, '下午拍图，换了好几套', '店里', 'busy'],
    [18, '回客户消息，手指没停', '店里', 'busy'], [21, '回家卸妆泡脚，刷同行直播', '家里', 'free'],
    [23, '困得睁不开眼，准备睡', '家里', 'rest']],
};
const GENERIC_BLOCKS = [[0, '睡了', '家里', 'rest'], [8, '起床收拾，开始新一天', '家里', 'free'],
  [10, '忙自己的事', '外面', 'busy'], [18, '往回走，路上放空', '路上', 'free'],
  [20, '窝着放松，刷会儿手机', '家里', 'free'], [23, '准备睡了', '家里', 'rest']];

/** 她现在在干嘛：按作息块确定性给出，同一时刻答案一致。 */
export function lifeNowFor(personaId, date = new Date()) {
  const id = resolvePersona(personaId).id;
  const isPreset = Object.prototype.hasOwnProperty.call(LIFE_BLOCKS, id);
  const blocks = isPreset ? LIFE_BLOCKS[id] : GENERIC_BLOCKS;
  const hour = date.getHours();
  let cur = blocks[blocks.length - 1];
  for (const b of blocks) if (hour >= b[0]) cur = b;
  const [since, activity, place, pace] = cur;
  return {
    personaId: id, activity, place, pace, sinceHour: since,
    statusLine: pace === 'rest' ? `她${activity}` : `她正在${activity}`,
  };
}

// ---------------------------------------------------------------- 未完话题
// 四类挂账：承诺（说了要做）、没做完（卡着/还没）、情绪（难受/
// 累/紧张没被接完）、计划（明天/周末打算）。只捞他说的话，
// 她的话不算他的挂账；已了结信号（搞定了/没事了）同话题销账。
const OPEN_PATTERNS = [
  { kind: 'promise', label: '他答应过的事', re: /答应你|说好了|我保证|回头给你|等我忙完|忙完就|明天给你|下次带你|欠你/ },
  { kind: 'unfinished', label: '他没做完的事', re: /还没(做完|搞定|弄好|写完|修好|处理|交|发)|没做完|卡在|卡住了|还没解决|拖着|一直没/ },
  { kind: 'emotion', label: '他当时的情绪', re: /好累|太累|累死了|难受|不舒服|头疼|胃疼|睡不着|失眠|焦虑|紧张|压力大|心态崩|想哭|烦死了|生病|发烧|感冒/ },
  { kind: 'plan', label: '他的打算', re: /明天(要|打算|准备|去)|周末(要|打算|去)|下周(要|打算)|打算|准备去|计划/ },
];
const RESOLVED_RE = /搞定了|弄好了|做完了|解决了|没事了|好多了|不疼了|睡好了|交了|发了|完成了/;

/**
 * 捞未完话题（新→旧，最多 limit 条）：近 7 天、质量过滤、
 * 同句去重；某条之后他说过「搞定了」类了结话，旧挂账销掉
 * （只销了结话之前最近一条同类，不一刀切全清）。
 */
export function openThreadsFrom(thread = [], { now = Date.now(), limit = 3 } = {}) {
  const msgs = (Array.isArray(thread) ? thread : [])
    .filter((m) => m?.role === 'user' && typeof m.text === 'string'
      && Number.isFinite(m.at) && m.at <= now + 60e3 && now - m.at <= 7 * DAY_MS)
    .sort((a, b) => a.at - b.at);
  const open = [];
  for (const m of msgs) {
    const text = m.text.replace(/\s+/g, ' ').trim();
    if (RESOLVED_RE.test(text) && open.length) {
      open.pop(); // 了结最近一条挂账
      continue;
    }
    const hit = OPEN_PATTERNS.find((p) => p.re.test(text));
    if (!hit || !isQualityHookText(text)) continue;
    if (open.some((o) => o.text === text)) continue;
    open.push({
      kind: hit.kind, label: hit.label, text: text.slice(0, 60), at: m.at,
      crossDay: dateKey(new Date(m.at)) !== dateKey(new Date(now)),
      ageHours: Math.max(0, Math.floor((now - m.at) / 3600e3)),
    });
  }
  return open.reverse().slice(0, Math.max(1, limit));
}

const whenWord = (o) => (o.crossDay
  ? (o.ageHours >= 48 ? '前两天' : '昨天')
  : (o.ageHours >= 6 ? '刚才聊的' : '刚说的'));

/** 主动开口钩子：未完话题优先于普通记忆——记得昨天比记得喜好更像活人。 */
export function aliveHook(thread = [], { now = Date.now(), lastKey = '' } = {}) {
  const [top] = openThreadsFrom(thread, { now, limit: 3 })
    .filter((o) => `open:${o.kind}:${o.text}` !== lastKey);
  if (!top) return null;
  return {
    kind: 'open-thread',
    key: `open:${top.kind}:${top.text}`,
    text: `${whenWord(top)}他说过「${top.text}」（${top.label}），你惦记着，自然问一句后来怎么样了，别查岗别施压`,
  };
}

/**
 * 聊天注入指导：跨天/久别重逢时回扣未完话题。只在间隔够久
 * （跨天或 ≥6 小时没聊）才注入，热聊中不插话；最多两条，
 * 明确禁审讯追问与拿挂账施压。
 */
export function openThreadGuidance(thread = [], { now = Date.now(), lastChatAt = 0 } = {}) {
  const gapMs = lastChatAt > 0 ? now - lastChatAt : Infinity;
  const threads = openThreadsFrom(thread, { now, limit: 2 })
    .filter((o) => o.crossDay || gapMs >= 6 * 3600e3);
  if (!threads.length) return '';
  if (!threads.some((o) => o.crossDay) && gapMs < 6 * 3600e3) return '';
  const lines = threads.map((o) => `- ${whenWord(o)}他说过「${o.text}」`);
  return [
    '你们之间还有没聊完的事，你一直惦记着：',
    ...lines,
    '接得上就自然带一句问后来怎么样了（关心他的状态，不是验收进度）；接不上就不提，绝不连环追问、不拿这些事施压或吃醋，他不想聊就立刻放下。',
  ].join('\n');
}

/** 生成事实串：她此刻的生活 + 今日心情，喂 greeting/proactive/朋友圈。 */
export function aliveFacts(personaId, date = new Date()) {
  const life = lifeNowFor(personaId, date);
  const mood = dailyMoodFor(personaId, date);
  return `你此刻${life.activity}（在${life.place}）；你今天${mood.label}，${mood.cause}。带一句自己的状态就好，别汇报行程、别抢他的话题`;
}
