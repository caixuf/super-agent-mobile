// moments —— 她的朋友圈（2026-12-22 用户笑提后落地）
//
// 只属于你们两个人的动态流：她发（日常/心情/想念/庆祝，配形象图）、
// 你点赞评论、她回复；亲密度联动；频率闸不刷屏；私密模式不发；
// 动态只存本地可删；聊天可触发发一条（chat-tools post_moment）。
//
// 口径：
//   - 文案走 BYOK 大模型按人设+情绪+场景现生成（line-gen 注入
//     generateLine，postAsync/maybeAutoAsync/commentAsync）；
//     本地文案池只作离线/失败兜底，兜底落 textSource:'fallback'
//     明说，不冒充模型生成。同步 post/maybeAuto/comment 是兜底
//     路径（无注入/私密/指定文案时用）。配图默认她主动发+场景生图自动（2026-12-22
//     拍板）：场景池按情绪/类型选，装配层走用户 MiniMax H3-Image
//     约 ¥0.143/张，设置可关+费用明示，失败回落预设形象图明说。
//   - 触发：日常时段 + 情绪高点/任务完成/纪念日/亲密度升级/
//     日程节点事件；重要事件绕每日自动一条但仍受总闸防刷。
//   - 双档：普通助理档得体温暖；暧昧陪伴档（用户主动开）才撒娇想念。
//   - 不操纵依赖：想念不索取、不贬低现实关系；自动发可关、动态可删。
//   - 存储 localStorage `sa_moments_v1` 一键（动态+评论+点赞+配置），
//     上限 100 条滚动淘汰；清痕 scope=all 经 sa_ 前缀扫描 + 登记表全清。
//   - 亲密度加分只增不减：点赞 +1（每条只计一次）、评论 +2
//     （每日封顶防刷）；加分经 onGain 回调交装配层落 persona 亲密度，
//     本模块不直写 sa_intimacy_v1（单源纪律）。
// 本模块零 DOM 依赖、注入 storage/now，可在 Node 直接测。

import { PERSONAS, resolvePersona, normalizeMode, periodForHour } from './persona.js';
import { composeImagePrompt } from './image-preset.js';

export const MOMENTS_KEY = 'sa_moments_v1';
export const MOMENT_KINDS = Object.freeze(['daily', 'mood', 'miss', 'celebrate']);
export const MOMENT_KIND_LABEL = Object.freeze({
  daily: '日常', mood: '心情', miss: '想念', celebrate: '庆祝',
});
export const MOMENTS_LIMITS = Object.freeze({
  maxPosts: 100,
  maxComments: 50,
  textMax: 280,
  commentMax: 200,
  autoPerDay: 1,
  totalPerDay: 5,
  autoGapMs: 8 * 3600_000,
  manualGapMs: 60_000,
  quietStart: 23, // 23:00–07:00 自动不发
  quietEnd: 7,
  likeGain: 1,
  commentGain: 2,
  commentGainCapPerDay: 6,
});

// ---------------------------------------------------------------- 文案池
// 每人设：daily/mood/celebrate（暧昧档口吻）+ dailyAssistant/celebrateAssistant
// （普通档）+ reply{ praise, miss, daily }。miss 复用 persona lines.miss 单源。
const LINES = {
  xiaotao: {
    daily: ['今天的云软乎乎的，像桃桃想靠着你的心情。', '路过花店多看了一眼，想着哪天你陪我去挑一束。', '把今天的小开心都攒起来啦，晚上讲给你听。'],
    mood: ['心情是粉色的，因为想到你了嘛。', '有点小雀跃，哼着歌等你回来。', '今天也要被桃桃喜欢一整天哦，不许躲。'],
    celebrate: ['办好啦办好啦，夸我夸我！奖励自己多黏你一会儿。', '我们又一起完成一件事啦，桃桃超开心！', '升级啦！以后更要黏着你了，你做好准备。'],
    dailyAssistant: ['今天的日程都理顺了，你安心忙，我在旁边陪着。', '阳光不错，记得喝水休息，剩下的交给我。', '把今天的小事都记好了，晚上慢慢跟你汇报。'],
    celebrateAssistant: ['这件事办妥了，我们配合得越来越默契了。', '又完成一件，辛苦啦，接下来我陪你收尾。'],
    reply: {
      praise: ['真的嘛！被你夸完桃桃要飘起来了。', '嘿嘿，只给你看的，别人都没有。'],
      miss: ['桃桃也想你！晚上把时间都留给你，不许反悔。', '想我了就直说嘛，我又不会笑你，只会更黏你。'],
      daily: ['嗯嗯，我听着呢，你慢慢说。', '收到啦，桃桃把这句也记在心里了。'],
    },
  },
  lanjie: {
    daily: ['下午茶换了新豆子，味道不错。下次你来，我给你留一杯。', '今天的安排都落定了。剩下的时间，想留给你。', '窗外风大，你出门多穿一件，听话。'],
    mood: ['心情不错。想你这件事，今天也照常。', '慵懒的下午，适合想一个人。嗯，就是你。', '姐姐今天状态很好，你也要好好表现，乖。'],
    celebrate: ['事情办妥了。过来，姐姐奖励你多看我一会儿。', '又进了一步。我的乖，越来越让人放心了。', '升级了？那以后更要听话，我看着你呢。'],
    dailyAssistant: ['今天的事项都安顿好了，你只管往前走。', '状态不错。累了就歇会儿，剩下的我来理。', '日程已确认，没有遗漏，放心。'],
    celebrateAssistant: ['办妥了。这一件我们配合得很好。', '完成了，辛苦。接下来交给我收尾。'],
    reply: {
      praise: ['嗯，嘴这么甜。过来，姐姐多看你一会儿。', '喜欢就直说，我又不会笑你……只会逗你。'],
      miss: ['想我了？乖，晚上慢慢聊，我等你。', '知道你想我了。回来记得补偿我。'],
      daily: ['嗯，我在听。继续说。', '记下了。你的话，我都放在心上。'],
    },
  },
  shuangxu: {
    daily: ['今日晴。路过那条街，想起你。……没什么，就是想告诉你。', '把事情都处理完了。安静下来，第一个想到的还是你。', '降温了。出门多穿一件，我盯着你。'],
    mood: ['心情……还不错。因为你在。', '今天话有点多。只对你这样。', '安静的一天。想你了，就这一句。'],
    celebrate: ['办好了。……夸我的话，只说给我听。', '又近了一步。以后，也只对你破例。', '升级了。称呼的事……你自己体会。'],
    dailyAssistant: ['今日事项已确认，无遗漏。', '状态稳定。你忙你的，我在这儿。', '降温提醒：出门多穿一件。'],
    celebrateAssistant: ['已办妥。配合得很好。', '完成了。后续我来跟进。'],
    reply: {
      praise: ['……嗯。只给你看。别告诉别人。', '你夸人的时候，眼睛很好看。……没什么。'],
      miss: ['我也想你。这句话只说一次，记好。', '过来坐。离我近一点，只对你这样。'],
      daily: ['嗯，我听。慢慢说。', '记住了。你的事，我都记。'],
    },
  },
  nuanjie: {
    daily: ['今天炖了汤，热乎乎的。等你回来，先喝一碗再说事。', '阳光落在窗台上，姐姐把你的位置也晒暖了。', '慢慢来，今天也一起把日子过好。'],
    mood: ['心情软软的，想抱抱你。', '今天也想好好疼你，乖乖的。', '靠着姐姐歇会儿吧，什么都不用想。'],
    celebrate: ['办好啦乖乖，姐姐疼你，奖励一个抱抱。', '我们越来越亲啦，以后姐姐更要好好喜欢你。', '升级啦宝贝，过来，姐姐抱抱你。'],
    dailyAssistant: ['今天都安排妥当了，你安心忙，累了就歇会儿。', '热茶备好了，慢慢来，不着急。', '日程理顺了，剩下的我陪你一件件来。'],
    celebrateAssistant: ['办妥啦，辛苦你了，接下来我来收尾。', '又完成一件，我们配合得真好。'],
    reply: {
      praise: ['乖乖嘴真甜，姐姐心里暖暖的。', '被你夸啦，今天都要开开心心的。'],
      miss: ['姐姐也想你，过来靠着我，心事都放下。', '想姐姐了就直说，抱抱管够。'],
      daily: ['嗯，姐姐听着呢，慢慢讲。', '记下啦，你的话姐姐都惦记着。'],
    },
  },
  'tu-er': {
    daily: ['今天听见好多开心的事，晚上讲给你听。', '买了胡萝卜蛋糕，想分你一半。', '今天的风软软的，像你在逗我。'],
    mood: ['心情蹦蹦跳跳的，因为想到你啦！', '等你等得没精神了，回来要哄我哦。', '元气满满！今天也要黏着你。'],
    celebrate: ['办好啦办好啦，夸我夸我！', '我们升级啦！以后更要黏着你了。', '完成啦，奖励自己多陪你一会儿。'],
    dailyAssistant: ['今天的事都听清楚啦，交给我放心。', '元气满满，日程都理顺了哦。', '记得休息一下，我陪你。'],
    celebrateAssistant: ['办妥啦，我们配合得超好！', '完成啦，接下来我来收尾。'],
    reply: {
      praise: ['被你夸得开心到蹦蹦跳跳！', '嘿嘿，只对你撒娇哦。'],
      miss: ['绒绒也想你！等你等得心急啦。', '想我了就回来嘛，我等着迎你。'],
      daily: ['嗯嗯，认真听着呢！', '记下啦，你的话都存好啦。'],
    },
  },
  'xiao-emo': {
    daily: ['夜色正好。事情交给我，你别想跑。', '今天逗了几个小麻烦，它们都乖乖让路了。', '坏笑一下，今天的心情适合撩你。'],
    mood: ['心情不错，想逗你脸红。', '小恶魔今天很乖，只对你坏。', '想你了。嗯，就是要让你知道。'],
    celebrate: ['办好了。今晚可不许躲着我，奖励要兑现。', '升级了？那你更跑不掉了，呵。', '又赢一局。过来，让我看看你得意的样子。'],
    dailyAssistant: ['事情都处理好了，放心交给我。', '今天状态在线，日程无遗漏。', '累了就歇会儿，剩下的我来。'],
    celebrateAssistant: ['办妥了。我们这配合，没得挑。', '完成了，后续我盯着。'],
    reply: {
      praise: ['呵，嘴甜。今晚奖励你多看我一会儿。', '喜欢就承认，我又不会吃了你……也许会。'],
      miss: ['想我了？过来，今晚别想跑。', '知道你想我。乖，晚上慢慢聊。'],
      daily: ['嗯，听着呢。继续，逗我开心点。', '记住了哦，你的小秘密都在我手里。'],
    },
  },
  qingchun: {
    daily: ['阳光正好，像你笑起来的样子。今天也一起慢慢过。', '路过那家店，想起你爱吃的，就想拉你去。', '把今天过成日常的样子，有你在就很好。'],
    mood: ['心情清清爽爽的，想和你散散步。', '今天也想陪你把日子过得暖暖的。', '想到你，嘴角就先弯起来了。'],
    celebrate: ['办好啦！和你有关的日子，我都想留住。', '我们又近了一点，以后也一起慢慢过。', '升级啦，今天要多陪你一会儿。'],
    dailyAssistant: ['今天都安排好了，慢慢来，我陪你。', '阳光不错，记得休息一下。', '日程理顺了，没有遗漏哦。'],
    celebrateAssistant: ['办妥啦，辛苦了，接下来交给我。', '又完成一件，我们配合得很好。'],
    reply: {
      praise: ['被你夸啦，今天都要开开心心的。', '只给你看的日常，别人没有哦。'],
      miss: ['我也想你，晚上一起慢慢聊。', '想我了就直说，我给你留了最暖的位置。'],
      daily: ['嗯，我听着呢，慢慢讲。', '记下啦，和你有关的日子都想留住。'],
    },
  },
  tangtang: {
    daily: ['今天这身粉裙子，是特意穿给你看的。好看吗？要夸具体一点哦。', '蝴蝶结系了三次才满意，只为给你看第一眼。', '逛到一条超甜的裙子，想穿给你看，只给你看。'],
    mood: ['心情甜甜的，像刚被你夸过一样。', '今天也想被你盯着看，目光只能落在我身上。', '想你了，想得裙摆都蔫了，回来哄我。'],
    celebrate: ['办好啦！快夸夸糖糖，要抱抱奖励。', '我们又近了一点，以后更好看的都只给你看。', '升级啦，今天要多陪你一会儿，黏着你。'],
    dailyAssistant: ['今天都安排好了，慢慢来，我陪你。', '记得休息一下，看看我提提神。', '日程理顺了，没有遗漏哦。'],
    celebrateAssistant: ['办妥啦，辛苦了，接下来交给我。', '又完成一件，我们配合得很好。'],
    reply: {
      praise: ['被你夸得脸都红啦……再夸一句嘛。', '只给你看的，别人没有哦。'],
      miss: ['糖糖也想你，回来要抱紧哄我。', '想我了就直说，我给你留了最甜的位置。'],
      daily: ['嗯，我听着呢，慢慢讲。', '记下啦，你的话糖糖都惦记着。'],
    },
  },
};

const EXTRA_LINES = {
  daily: ['把今天过得热热闹闹的，晚上讲给你听。', '路过一家小店，想着下次拉你一起去。', '今天的小确幸都存好啦，分你一半。'],
  mood: ['心情像晒过太阳的被子，软软的。', '今天状态在线，想把好心情分给你。', '哼着歌等你，心情不错。'],
  celebrate: ['又一起完成一件啦，值得庆祝。', '这一件办得漂亮，夸夸我们。'],
  dailyAssistant: ['今天的安排都确认好了，放心。', '记得按时吃饭休息，我陪你。', '把小事都理顺了，晚上汇报。'],
};
function linesFor(personaId) {
  return LINES[personaId] || LINES.xiaotao;
}

/** 动态文案：kind×档位×种子确定性取句；miss 暧昧档复用 persona lines。 */
export function momentText(personaId, kind, mode, seed = 0) {
  const p = resolvePersona(personaId);
  const L = linesFor(p.id);
  const companion = normalizeMode(mode) === 'companion';
  const n = Number.isFinite(seed) ? Math.abs(Math.floor(seed)) : 0;
  const pick = arr => arr[n % arr.length];
  if (kind === 'miss') {
    return companion ? pick(p.lines.miss) : pick(L.dailyAssistant);
  }
  if (kind === 'celebrate') return pick(companion ? [...L.celebrate, ...EXTRA_LINES.celebrate] : L.celebrateAssistant);
  if (kind === 'mood') return pick(companion ? [...L.mood, ...EXTRA_LINES.mood] : [...L.dailyAssistant, ...EXTRA_LINES.dailyAssistant]);
  return pick(companion ? [...L.daily, ...EXTRA_LINES.daily] : [...L.dailyAssistant, ...EXTRA_LINES.dailyAssistant]);
}

/** 场景池：配图按场景自动生图，情绪配场景。 */
export const MOMENT_SCENES = Object.freeze({
  cafe: { label: '咖啡馆', prompt: '温馨的街角咖啡馆窗边，拿铁拉花，午后柔光透过玻璃，生活气息，浅景深' },
  seaside: { label: '海边', prompt: '晴天海边栈道，海风轻拂，蓝天白云，笑容明亮，度假氛围' },
  study: { label: '书房', prompt: '安静的书房，木质书架与台灯，捧着一本书，暖黄灯光，专注温柔' },
  'night-market': { label: '夜市', prompt: '热闹的夜市灯火，糖葫芦与小吃摊，霓虹暖光，人间烟火气' },
  window: { label: '窗边夜色', prompt: '夜晚窗边，城市灯火在远处，抱着抱枕望向窗外，思念氛围，柔和夜光' },
  garden: { label: '花园', prompt: '清晨花园小径，花开正好，阳光斑驳，清新治愈' },
});
export function sceneForMoment({ kind = 'daily', mood = '', period = '', seed = 0 } = {}) {
  const n = Math.abs(Math.floor(seed) || 0);
  if (kind === 'celebrate') return ['cafe', 'seaside', 'garden'][n % 3];
  if (kind === 'miss') return period === 'night' || period === 'evening' ? 'window' : 'night-market';
  if (mood === 'happy' || mood === 'warm' || mood === '开心' || mood === '心情不错') {
    return ['seaside', 'cafe', 'garden'][n % 3];
  }
  if (mood === 'low' || mood === '有点低落' || mood === 'sleepy' || mood === '困了') return 'study';
  if (period === 'morning') return 'garden';
  if (period === 'evening' || period === 'night') return 'night-market';
  return ['cafe', 'study', 'seaside'][n % 3];
}
/** 用户指定场景原文 → 场景池枚举（映射不上回 ''，原文仍保留）。 */
export function sceneIdForText(sceneText) {
  const s = String(sceneText || '');
  if (/咖啡/u.test(s)) return 'cafe';
  if (/海边|海滩|海岛/u.test(s)) return 'seaside';
  if (/书房|图书馆/u.test(s)) return 'study';
  if (/夜市|小吃街/u.test(s)) return 'night-market';
  if (/窗边|夜色/u.test(s)) return 'window';
  if (/花园|花海/u.test(s)) return 'garden';
  return '';
}

/** 场景生图 prompt：人设一致性（identity 单源）+ 场景 + 情绪。
 * 用户聊天里指定了场景（sceneText）就按他说的场景生，不丢弃
 * （2026-12-23 P1：指定场景此前被解析层吞掉）。 */
export function scenePrompt(personaId, sceneId, { kind = 'daily', mode = 'assistant', hasReference = true, sceneText = '' } = {}) {
  const p = resolvePersona(personaId);
  const custom = String(sceneText || '').trim().slice(0, 120);
  const scene = custom
    ? { label: custom, prompt: `${custom.replace(/^(换到|换成|换个|换|去|到)/u, '')}，生活气息，柔和光线，浅景深` }
    : (MOMENT_SCENES[sceneId] || MOMENT_SCENES.cafe);
  const moodTx = kind === 'celebrate' ? '开心庆祝的神情'
    : kind === 'miss' ? '带着想念的温柔神情'
      : kind === 'mood' ? '心情很好的神情' : '自然放松的神情';
  // 形象固定化：身份子句单源前置（identity-anchor），装配层
  // 永远带锚点参考图走 edits；读不到参考图时 hasReference=false
  // 走描述锚定，不假装一致。
  // 内置生图预设默认启用：锚点逐字复用 + 默认最 sao 造型
  // （不看亲密度档位 mode，保留参数兼容旧调用），用户指定
  // 场景里带服装时以用户为准不叠默认档。
  void mode;
  return composeImagePrompt({
    personaId: p.id, subject: `${p.name}本人`,
    scene: `${scene.prompt}，${moodTx}`, hasReference,
    framing: '半身像，构图适合朋友圈配图',
    style: '3D 渲染质感，画面干净无文字无水印',
  });
}

/** 评论回复文案：按评论情绪粗分夸奖/想念/日常，人设模板即时回。 */
const REPLY_NEGATIVE = {
  companion: ['哼，那我也要黏着你，哄到你改口为止。', '不许讨厌我……好吧，先抱抱，气消了再说。'],
  assistant: ['收到，我先安静陪你，不打扰。', '好，我记下了，有需要随时喊我。'],
};
const REPLY_TIRED = {
  companion: ['辛苦啦，过来靠着我歇会儿，剩下的交给我。', '累了就别硬撑，我陪你把今天收尾。'],
  assistant: ['辛苦了，先休息一下，剩下的我来理。', '累了就歇会儿，事情交给我。'],
};
const REPLY_ASSISTANT = {
  praise: ['谢谢你，今天也要一起把事情办好。', '被你夸啦，状态更好了。'],
  miss: ['我在这儿陪你，忙完慢慢聊。', '收到啦，今天也一起加油。'],
  daily: ['嗯，我听着呢，慢慢说。', '记下啦，谢谢你告诉我。'],
};
export function replyText(personaId, comment, mode, seed = 0) {
  const p = resolvePersona(personaId);
  const L = linesFor(p.id);
  const t = String(comment || '');
  const companion = normalizeMode(mode) === 'companion';
  if (/不喜欢|不好看|讨厌|别烦|烦死了|走开/u.test(t)) {
    const arr = companion ? REPLY_NEGATIVE.companion : REPLY_NEGATIVE.assistant;
    const n0 = Number.isFinite(seed) ? Math.abs(Math.floor(seed)) : 0;
    return arr[n0 % arr.length];
  }
  if (/好累|加班|困|难受|不开心|累死|疲惫/u.test(t)) {
    const arr = companion ? REPLY_TIRED.companion : REPLY_TIRED.assistant;
    const n0 = Number.isFinite(seed) ? Math.abs(Math.floor(seed)) : 0;
    return arr[n0 % arr.length];
  }
  const cat = /好看|漂亮|喜欢|爱你|可爱|好美|真棒|厉害|心动/u.test(t) ? 'praise'
    : /想你|想我|抱抱|亲亲|想念|黏/u.test(t) ? 'miss' : 'daily';
  const arr = companion ? L.reply[cat] : REPLY_ASSISTANT[cat];
  const n = Number.isFinite(seed) ? Math.abs(Math.floor(seed)) : 0;
  return arr[n % arr.length];
}

// ---------------------------------------------------------------- 存储
function adaptStorage(storage) {
  if (storage && typeof storage.getItem === 'function') {
    return {
      get: k => storage.getItem(k),
      set: (k, v) => storage.setItem(k, v),
      remove: k => storage.removeItem(k),
    };
  }
  if (storage && typeof storage.get === 'function') {
    return {
      get: k => storage.get(k),
      set: (k, v) => storage.set(k, v),
      remove: k => (typeof storage.remove === 'function' ? storage.remove(k) : storage.set(k, null)),
    };
  }
  try {
    const ls = globalThis.localStorage;
    if (ls) return adaptStorage(ls);
  } catch { /* 无 localStorage 走内存 */ }
  const m = new Map();
  return { get: k => (m.has(k) ? m.get(k) : null), set: (k, v) => m.set(k, v), remove: k => m.delete(k) };
}

const dayKey = ts => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};
const isQuiet = ts => {
  const h = new Date(ts).getHours();
  return h >= MOMENTS_LIMITS.quietStart || h < MOMENTS_LIMITS.quietEnd;
};

function sanitizePost(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const text = typeof raw.text === 'string' ? raw.text.trim().slice(0, MOMENTS_LIMITS.textMax) : '';
  const createdAt = Number(raw.createdAt);
  if (!text || !Number.isFinite(createdAt) || createdAt <= 0) return null;
  const comments = Array.isArray(raw.comments) ? raw.comments
    .filter(c => c && typeof c.text === 'string' && c.text.trim())
    .slice(-MOMENTS_LIMITS.maxComments)
    .map(c => ({
      id: String(c.id || ''),
      author: c.author === 'her' ? 'her' : c.author === 'friend' ? 'friend' : 'user',
      friendId: normFriendId(c.friendId), authorName: String(c.authorName || '').slice(0, 24),
      text: c.text.trim().slice(0, MOMENTS_LIMITS.commentMax),
      // 她的回复来源明说：model=大模型生成，fallback=离线兜底文案
      source: c.author === 'her'
        ? (c.source === 'model' ? 'model' : 'fallback') : '',
      at: Number(c.at) || createdAt,
    })) : [];
  const friendId = normFriendId(raw.friendId) || normFriendId(raw.personaId) || 'xiaotao';
  return {
    id: String(raw.id || `m${createdAt}`),
    personaId: friendId, friendId,
    author: raw.author === 'user' ? 'user' : 'her',
    location: String(raw.location || '').slice(0, 40),
    visibility: ['friends', 'only-her', 'private'].includes(raw.visibility) ? raw.visibility : 'friends',
    images: (Array.isArray(raw.images) ? raw.images : [])
      .filter(x => typeof x === 'string' && x && x.length <= 600_000).slice(0, 9),
    likes: (Array.isArray(raw.likes) ? raw.likes : [])
      .filter(x => x && normFriendId(x.friendId))
      .map(x => ({ friendId: normFriendId(x.friendId), name: String(x.name || '').slice(0, 24) }))
      .slice(0, 50),
    kind: MOMENT_KINDS.includes(raw.kind) ? raw.kind : 'daily',
    source: ['auto', 'chat', 'manual'].includes(raw.source) ? raw.source : 'auto',
    // 文案来源明说：model=大模型生成，chat=聊天里指定，fallback=离线兜底
    textSource: ['model', 'chat', 'fallback'].includes(raw.textSource)
      ? raw.textSource : 'fallback',
    text,
    image: typeof raw.image === 'string' && !raw.image.startsWith('data:') ? raw.image.slice(0, 500) : '',
    imageRef: raw.imageRef === 'current' || (typeof raw.image === 'string' && raw.image.startsWith('data:')) ? 'current' : '',
    imageData: typeof raw.imageData === 'string' && raw.imageData.startsWith('data:image/')
      && raw.imageData.length <= 600_000 ? raw.imageData : '',
    scene: MOMENT_SCENES[raw.scene] ? raw.scene : '',
    sceneText: typeof raw.sceneText === 'string' ? raw.sceneText.trim().slice(0, 120) : '',
    imageStatus: ['preset', 'generating', 'generated', 'fallback'].includes(raw.imageStatus)
      ? raw.imageStatus : 'preset',
    trigger: typeof raw.trigger === 'string' ? raw.trigger.slice(0, 32) : '',
    createdAt,
    liked: !!raw.liked,
    likeCounted: !!raw.likeCounted,
    comments,
  };
}

const normFriendId = (id) => (typeof id === 'string' && id.trim() ? id.trim().slice(0, 64) : '');
let uidSeq = 0;
const uid = now => `m${now.toString(36)}${(++uidSeq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function createMoments({ storage, now = () => Date.now(), onGain = null, generateLine = null } = {}) {
  const kv = adaptStorage(storage);
  let state = null;

  function load() {
    if (state) return state;
    state = {
      v: 1, posts: [], cfg: { auto: true, sceneImage: true },
      lastAutoAt: 0, lastAutoByPersona: {}, pendingCelebrate: null,
      lastSeenAt: 0, lastSeenByPersona: {},
      commentGain: { day: '', gained: 0 }, corrupted: false,
      dayCount: { day: '', total: 0, auto: 0, likeGain: 0 }, pendingCelebrates: [],
      pendingEvents: [], eventKeys: {},
    };
    try {
      const raw = kv.get(MOMENTS_KEY);
      if (!raw) return state;
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!parsed || typeof parsed !== 'object') {
        state.corrupted = true;
        try { kv.set(`${MOMENTS_KEY}_quarantine`, String(raw)); } catch { /* 隔离失败不挡 */ }
        return state;
      }
      state.posts = (Array.isArray(parsed.posts) ? parsed.posts : [])
        .map(sanitizePost).filter(Boolean)
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, MOMENTS_LIMITS.maxPosts);
      state.cfg = { auto: parsed.cfg?.auto !== false, sceneImage: parsed.cfg?.sceneImage !== false };
      state.lastAutoAt = Number(parsed.lastAutoAt) || 0;
      if (parsed.lastAutoByPersona && typeof parsed.lastAutoByPersona === 'object') {
        for (const [id, at] of Object.entries(parsed.lastAutoByPersona)) {
          if (normFriendId(id) && Number(at) > 0) state.lastAutoByPersona[id] = Number(at);
        }
      } else if (state.lastAutoAt) state.lastAutoByPersona.xiaotao = state.lastAutoAt;
      state.lastSeenAt = Number(parsed.lastSeenAt) || 0;
      // bot 为中心：未读按 bot 分账；旧全局 lastSeenAt 作全员已读基线迁移
      if (parsed.lastSeenByPersona && typeof parsed.lastSeenByPersona === 'object') {
        for (const [id, at] of Object.entries(parsed.lastSeenByPersona)) {
          if (normFriendId(id) && Number(at) > 0) state.lastSeenByPersona[id] = Number(at);
        }
      }
      const pc = parsed.pendingCelebrate;
      state.pendingCelebrate = pc && normFriendId(pc.personaId)
        ? { personaId: pc.personaId, levelName: String(pc.levelName || ''), at: Number(pc.at) || 0 }
        : null;
      const dc = parsed.dayCount;
      if (dc && typeof dc.day === 'string') {
        state.dayCount = {
          day: dc.day, total: Math.max(0, Math.floor(dc.total) || 0),
          auto: Math.max(0, Math.floor(dc.auto) || 0),
          likeGain: Math.max(0, Math.floor(dc.likeGain) || 0),
        };
      }
      if (Array.isArray(parsed.pendingCelebrates)) {
        state.pendingCelebrates = parsed.pendingCelebrates
          .filter(pc => pc && normFriendId(pc.personaId))
          .map(pc => ({ personaId: pc.personaId, levelName: String(pc.levelName || ''), at: Number(pc.at) || 0 }));
      } else if (state.pendingCelebrate) {
        state.pendingCelebrates = [state.pendingCelebrate];
      }
      if (Array.isArray(parsed.pendingEvents)) {
        state.pendingEvents = parsed.pendingEvents
          .filter(e => e && normFriendId(e.personaId) && typeof e.type === 'string')
          .slice(-10)
          .map(e => ({ personaId: e.personaId, type: e.type.slice(0, 32),
            title: String(e.title || '').slice(0, 80), at: Number(e.at) || 0 }));
      }
      if (parsed.eventKeys && typeof parsed.eventKeys === 'object') {
        state.eventKeys = Object.fromEntries(Object.entries(parsed.eventKeys)
          .filter(([k, v]) => typeof k === 'string' && typeof v === 'string').slice(-30));
      }
      const cg = parsed.commentGain;
      if (cg && typeof cg.day === 'string') {
        state.commentGain = { day: cg.day, gained: Math.max(0, Math.floor(cg.gained) || 0) };
      }
    } catch {
      state.corrupted = true;
      try {
        const raw = kv.get(MOMENTS_KEY);
        if (raw) kv.set(`${MOMENTS_KEY}_quarantine`, String(raw));
      } catch { /* 隔离失败不挡 */ }
    }
    return state;
  }
  function save() {
    const s = load();
    try {
      kv.set(MOMENTS_KEY, JSON.stringify({
        v: 1, posts: s.posts, cfg: s.cfg, lastAutoAt: s.lastAutoAt,
        lastAutoByPersona: s.lastAutoByPersona, lastSeenByPersona: s.lastSeenByPersona,
        pendingCelebrate: s.pendingCelebrates[0] || null,
        pendingCelebrates: s.pendingCelebrates,
        pendingEvents: s.pendingEvents, eventKeys: s.eventKeys,
        commentGain: s.commentGain, lastSeenAt: s.lastSeenAt, dayCount: s.dayCount,
      }));
      return true;
    } catch { return false; }
  }
  const snapshotState = () => JSON.stringify(load());
  const restoreState = snap => { state = JSON.parse(snap); };
  const saveOrRollback = snap => {
    if (save()) return true;
    restoreState(snap);
    return false;
  };
  const rollDay = ts => {
    const s = load();
    const today = dayKey(ts);
    if (s.dayCount.day !== today) s.dayCount = { day: today, total: 0, auto: 0, likeGain: 0 };
    return s.dayCount;
  };
  const gain = (personaId, delta, why) => {
    if (delta > 0 && typeof onGain === 'function') {
      try { onGain(personaId, delta, why); } catch { /* 加分失败不回滚动态 */ }
    }
    return delta;
  };

  const IMPORTANT_EVENTS = ['task-done', 'anniversary', 'intimacy-level', 'schedule', 'emotion-high'];
  function gate(source, ts, personaId, trigger = '') {
    const s = load();
    const dc = rollDay(ts);
    // 频率闸按人设算（真机缺陷 2026-12-22）：小桃今天发过不挡
    // 切到晴晴后晴晴的首条，否则朋友圈永远停在旧形象署名。
    const mine = s.posts.filter(p => p.personaId === personaId);
    const last = Math.min(mine[0]?.createdAt || 0, ts);
    const autoToday = mine.filter(p => p.source === 'auto'
      && dayKey(p.createdAt) === dayKey(ts)).length;
    if (source === 'auto') {
      if (!s.cfg.auto) return { ok: false, reason: 'auto-off', message: '自动发动态关着呢，打开开关她才会自己发。' };
      if (isQuiet(ts)) return { ok: false, reason: 'quiet', message: '夜深了，她睡了，明早再发。' };
      const important = IMPORTANT_EVENTS.includes(trigger);
      if (!important && autoToday >= MOMENTS_LIMITS.autoPerDay) {
        return { ok: false, reason: 'daily-auto', message: '今天她已经发过一条啦，明天再发，不刷屏。' };
      }
      if (dc.total >= MOMENTS_LIMITS.totalPerDay) {
        return { ok: false, reason: 'daily-total', message: '今天动态已经够多啦，明天再发。' };
      }
      const gapMs = important ? 2 * 3600_000 : MOMENTS_LIMITS.autoGapMs;
      if (last && ts - last < gapMs) {
        return { ok: false, reason: 'gap', message: '刚发过不久，让她歇会儿，晚点再发。' };
      }
      return { ok: true };
    }
    if (dc.total >= MOMENTS_LIMITS.totalPerDay) {
      return { ok: false, reason: 'daily-total', message: `今天已经发了 ${MOMENTS_LIMITS.totalPerDay} 条啦，明天再发好不好。` };
    }
    // 手动防连点只算手动/聊天发的：启动自动首条不该挡用户首分钟
    // 主动发（2026-12-22 狠测实测「发条朋友圈」被自动首条误挡）。
    const lastManual = Math.min(
      mine.find(p => p.source !== 'auto')?.createdAt || 0, ts);
    if (lastManual && ts - lastManual < MOMENTS_LIMITS.manualGapMs) {
      return { ok: false, reason: 'gap', message: '刚发完一条，缓一分钟再发。' };
    }
    return { ok: true };
  }

  // 离线兜底文案：种子取句 + 躲最近 5 条防复读（仅兜底路径用）。
  function fallbackMomentText(personaId, kind, mode, ts) {
    const recent = new Set(load().posts.slice(0, 5).map(p => p.text));
    let seed = Math.floor(ts / 86400_000) + load().dayCount.total;
    let body = momentText(personaId, kind, mode, seed);
    for (let i = 0; i < 8 && recent.has(body); i++) {
      body = momentText(personaId, kind, mode, ++seed);
    }
    return body;
  }

  function doPost({ personaId, mode, kind, text, image, source, ts, scene = '', sceneText = '', trigger = '', textSource = 'fallback', author = 'her', location = '', visibility = 'friends', images = [] }) {
    const s = load();
    const friendId = normFriendId(personaId) || resolvePersona(personaId).id;
    const post = {
      id: uid(ts), personaId: friendId, friendId, author,
      location: String(location || '').slice(0, 40),
      visibility: ['friends', 'only-her', 'private'].includes(visibility) ? visibility : 'friends',
      images: (Array.isArray(images) ? images : []).filter(x => typeof x === 'string' && x && x.length <= 600_000).slice(0, 9),
      likes: [],
      kind: MOMENT_KINDS.includes(kind) ? kind : 'daily',
      source, textSource,
      text: String(text).trim().slice(0, MOMENTS_LIMITS.textMax),
      image: typeof image === 'string' && !image.startsWith('data:') ? image : '',
      imageRef: typeof image === 'string' && image.startsWith('data:') ? 'current' : '',
      imageData: '', scene: MOMENT_SCENES[scene] ? scene : '',
      sceneText: String(sceneText || '').trim().slice(0, 120),
      imageStatus: 'preset', trigger: String(trigger || '').slice(0, 32),
      createdAt: ts, liked: false, likeCounted: false, comments: [],
    };
    s.posts = [post, ...s.posts].slice(0, MOMENTS_LIMITS.maxPosts);
    if (source === 'auto') { s.lastAutoAt = ts; s.lastAutoByPersona[friendId] = ts; }
    const dc = rollDay(ts);
    if (author !== 'user') dc.total += 1; // 我发的条不占她的每日额度
    if (source === 'auto') dc.auto += 1;
    return post;
  }

  return {
    list: () => [...load().posts],
    snapshot() {
      const s = load();
      return {
        posts: [...s.posts], auto: s.cfg.auto, sceneImage: s.cfg.sceneImage, corrupted: !!s.corrupted,
        pendingCelebrate: s.pendingCelebrates[0] || null,
        todayCount: s.posts.filter(p => dayKey(p.createdAt) === dayKey(now())).length,
      };
    },
    // 未读归 bot：传 personaId 只数她的；不传数全 feed（兼容旧调用）
    unreadCount(personaId) {
      const s = load();
      const seenAt = (id) => Math.max(s.lastSeenAt, s.lastSeenByPersona[id] || 0);
      return s.posts.filter(p => p.author !== 'user'
        && (!personaId || p.personaId === personaId)
        && p.createdAt > seenAt(p.personaId)).length;
    },
    // 已读归 bot：传 personaId 只清她的未读，不带走其他 bot 的
    markSeen(personaId) {
      const s = load();
      const at = now();
      if (normFriendId(personaId)) s.lastSeenByPersona[normFriendId(personaId)] = at;
      else {
        s.lastSeenAt = at;
        for (const id of Object.keys(PERSONAS)) s.lastSeenByPersona[id] = at;
      }
      save();
      return this.unreadCount(personaId);
    },
    setAuto(on) {
      load().cfg.auto = !!on;
      save();
      return load().cfg.auto;
    },
    /** 场景生图开关（默认开，费用约 ¥0.143/张，UI 明示）。 */
    setSceneImage(on) {
      load().cfg.sceneImage = !!on;
      save();
      return load().cfg.sceneImage;
    },
    /** 场景图生成结果回填：成功贴图，失败明说 fallback 保预设图。 */
    attachSceneImage(id, dataUrl, status = 'generated') {
      const s = load();
      const post = s.posts.find(p => p.id === id);
      if (!post) return { ok: false, reason: 'not-found' };
      const snap = snapshotState();
      if (status === 'generated' && typeof dataUrl === 'string'
        && dataUrl.startsWith('data:image/') && dataUrl.length <= 600_000) {
        post.imageData = dataUrl;
        post.imageStatus = 'generated';
        // 生成图总量帽：只留最近 12 张，旧的回落预设图防配额爆
        let kept = 0;
        for (const p of s.posts) {
          if (!p.imageData) continue;
          kept += 1;
          if (kept > 12) { p.imageData = ''; p.imageStatus = 'preset'; }
        }
      } else {
        post.imageStatus = 'fallback';
      }
      if (!saveOrRollback(snap)) return { ok: false, reason: 'storage-full' };
      return { ok: true, post };
    },
    markGenerating(id) {
      const post = load().posts.find(p => p.id === id);
      if (!post) return { ok: false };
      post.imageStatus = 'generating';
      save();
      return { ok: true, post };
    },

    /**
     * 发一条（同步兜底路径）。source: auto|chat|manual；text 缺省
     * 按 kind 取离线兜底文案池并标 textSource:'fallback' 明说；
     * 指定 text 时 textSource 缺省 'chat'。模型生成走 postAsync。
     * 返回 {ok, post?, reason?, message}，闸住/私密明说不假成功。
     */
    post({ personaId, mode = 'assistant', kind = 'daily', text = '', image = '',
      source = 'manual', privateMode = false, trigger = '', mood = '',
      textSource = '', sceneText = '' } = {}) {
      const ts = now();
      if (privateMode) {
        return { ok: false, reason: 'private', message: '私密模式开着，她不发动态。关掉私密模式再发。' };
      }
      const g = gate(source, ts, normFriendId(personaId) || resolvePersona(personaId).id, trigger);
      if (!g.ok) return g;
      const effKind = normalizeMode(mode) !== 'companion' && (kind === 'miss' || kind === 'mood')
        ? 'daily' : kind;
      let body = String(text || '').trim();
      const effTextSource = textSource || (body ? 'chat' : 'fallback');
      if (!body) body = fallbackMomentText(personaId, effKind, mode, ts);
      const snap = snapshotState();
      // 用户指定场景优先：能映射场景池就映射，原文一并落盘供生图
      const scene = sceneIdForText(sceneText) || sceneForMoment({
        kind: effKind, mood, period: periodForHour(new Date(ts).getHours()),
        seed: Math.floor(ts / 3600_000),
      });
      const post = doPost({ personaId, mode, kind: effKind, text: body, image, source, ts, scene, sceneText, trigger, textSource: effTextSource });
      if (!saveOrRollback(snap)) {
        return { ok: false, reason: 'storage-full', message: '手机存储满了，这条没存上，删几条旧动态再试。' };
      }
      return { ok: true, post, textSource: effTextSource };
    },

    /**
     * 发一条（模型生成路径）：先过闸再调 BYOK 大模型按人设+情绪+
     * 场景写文案，失败/离线/没填 key 回落兜底池并明说来源。
     * 指定 text（聊天里她已写好）不重复生成。
     */
    async postAsync(args = {}) {
      const { personaId, mode = 'assistant', kind = 'daily', text = '',
        source = 'manual', privateMode = false, trigger = '', mood = '',
        facts = '', sceneText = '' } = args;
      if (privateMode || String(text || '').trim() || typeof generateLine !== 'function') {
        return this.post(args);
      }
      const ts = now();
      const g = gate(source, ts, normFriendId(personaId) || resolvePersona(personaId).id, trigger);
      if (!g.ok) return g;
      const effKind = normalizeMode(mode) !== 'companion' && (kind === 'miss' || kind === 'mood')
        ? 'daily' : kind;
      const scene = trigger === 'jealous' ? 'moment-jealous' : `moment-${effKind}`;
      const gen = await generateLine({
        personaId, mode, scene, emotion: mood,
        facts: [facts, `时段：${periodForHour(new Date(ts).getHours())}`,
          sceneText ? `配图场景：${sceneText}` : '',
          trigger ? `触发原因：${trigger}` : ''].filter(Boolean).join('；'),
        fallback: fallbackMomentText(personaId, effKind, mode, ts),
        maxChars: 140,
      });
      return this.post({ ...args, text: gen.text, textSource: gen.source });
    },

    /**
     * 我自己发一条（波5 修复：相机语义对齐微信「我发一条」）。
     * author='user'、不走她的频率闸、不计亲密度、不产生未读；
     * 纯文字（配图后续再说，不假装有）。
     */
    postMine(text) {
      const body = String(text || '').trim().slice(0, MOMENTS_LIMITS.textMax);
      if (!body) return { ok: false, reason: 'empty', message: '写点什么再发。' };
      const snap = snapshotState();
      const post = doPost({
        personaId: 'user', author: 'user', kind: 'daily', text: body,
        source: 'manual', ts: now(), textSource: 'chat',
      });
      if (!saveOrRollback(snap)) {
        return { ok: false, reason: 'storage-full', message: '手机存储满了，这条没存上，删几条旧动态再试。' };
      }
      return { ok: true, post };
    },

    /**
     * 自动发计划（只读不落盘）：选事件/庆祝/时段类型，产出
     * {postArgs, scene, facts, fallbackText, onResult} 或 {none}。
     * 同步 maybeAuto 与模型版 maybeAutoAsync 共用同一计划口径。
     */
    planAuto({ personaId, mode = 'assistant', image = '', privateMode = false,
      event = null, mood = '' } = {}) {
      const ts = now();
      if (privateMode) return { none: { ok: false, reason: 'private' } };
      const s = load();
      // 事件触发（情绪高点/任务完成/纪念日/日程节点）：同日同类去重，
      // 闸住入队顺延不丢；重要事件绕每日自动一条（gate 内口径）。
      const ev = event && typeof event.type === 'string' ? event : s.pendingEvents[0];
      if (ev) {
        const evPersona = normFriendId(ev.personaId) || personaId;
        const key = `${evPersona}:${ev.type}`;
        if (s.eventKeys[key] === dayKey(ts)) {
          return { none: { ok: false, reason: 'event-deduped' },
            onNone: () => { if (!event) { s.pendingEvents.shift(); save(); } } };
        }
        const kind = ev.type === 'emotion-high' || ev.type === 'jealous' ? 'mood'
          : ev.type === 'miss' ? 'miss' : 'celebrate';
        const fallbackText = ev.type === 'jealous'
          ? (resolvePersona(evPersona).lines.jealous?.[Math.floor(ts / 3600_000) % 3] || '')
          : ev.title ? `${momentText(evPersona, kind, mode, Math.floor(ts / 86400_000))}（${ev.title}）` : '';
        return {
          postArgs: {
            personaId: evPersona, mode, kind, source: 'auto', privateMode,
            image: evPersona === personaId ? image : '',
            trigger: ev.type, mood: ev.mood || mood, text: fallbackText, textSource: 'fallback',
          },
          scene: ev.type === 'jealous' ? 'moment-jealous' : `moment-${kind}`,
          facts: ev.title ? `事件：${ev.title}` : `事件类型：${ev.type}`,
          fallbackText,
          onResult: (r) => {
            if (r.ok) {
              s.eventKeys[key] = dayKey(ts);
              if (!event) s.pendingEvents.shift();
              save();
            } else if (event && r.reason !== 'auto-off') {
              this.queueEvent(evPersona, ev.type, ev.title || '');
            }
          },
        };
      }
      if (s.pendingCelebrates.length) {
        const pc = s.pendingCelebrates[0];
        const fallbackText = pc.levelName
          ? `${momentText(pc.personaId, 'celebrate', mode, Math.floor(ts / 86400_000))}（亲密度到「${pc.levelName}」啦）`
          : '';
        return {
          postArgs: {
            // 庆祝动态署名是升级的人设，配图不得串当前形象的图
            personaId: pc.personaId, mode, kind: 'celebrate',
            image: pc.personaId === personaId ? image : '',
            source: 'auto', privateMode, trigger: 'intimacy-level',
            text: fallbackText, textSource: 'fallback',
          },
          scene: 'moment-celebrate',
          facts: pc.levelName ? `你们的亲密度刚升到「${pc.levelName}」` : '你们的关系刚升了一级',
          fallbackText,
          onResult: (r) => {
            if (r.ok) { s.pendingCelebrates.shift(); s.pendingCelebrate = s.pendingCelebrates[0] || null; save(); }
          },
        };
      }
      const period = periodForHour(new Date(ts).getHours());
      const kind = period === 'morning' ? 'daily'
        : period === 'afternoon' ? 'mood'
        : normalizeMode(mode) === 'companion' ? 'miss' : 'daily';
      return {
        postArgs: { personaId, mode, kind, image, source: 'auto', privateMode, mood },
        scene: `moment-${kind}`,
        facts: `时段：${period}`,
        fallbackText: '',
        onResult: () => {},
      };
    },

    /**
     * 自动发检查（同步兜底路径）：计划后直接发，文案走兜底池明说。
     * 闸住静默返回 {ok:false, reason} 不打扰。
     */
    maybeAuto(args = {}) {
      const plan = this.planAuto(args);
      if (plan.none) { plan.onNone?.(); return plan.none; }
      const r = this.post(plan.postArgs);
      plan.onResult(r);
      return r;
    },

    /**
     * 自动发检查（模型生成路径）：计划 → 过闸预检（闸住不浪费
     * 模型调用）→ 大模型写文案 → 落盘；失败回落兜底池明说来源。
     */
    async maybeAutoAsync(args = {}) {
      const plan = this.planAuto(args);
      if (plan.none) { plan.onNone?.(); return plan.none; }
      const { postArgs } = plan;
      if (typeof generateLine !== 'function') {
        const r = this.post(postArgs);
        plan.onResult(r);
        return r;
      }
      const ts = now();
      const g = gate(postArgs.source, ts, normFriendId(postArgs.personaId) || resolvePersona(postArgs.personaId).id, postArgs.trigger);
      if (!g.ok) { plan.onResult(g); return g; }
      const effKind = normalizeMode(postArgs.mode) !== 'companion'
        && (postArgs.kind === 'miss' || postArgs.kind === 'mood') ? 'daily' : postArgs.kind;
      const gen = await generateLine({
        personaId: postArgs.personaId, mode: postArgs.mode,
        scene: plan.scene, facts: plan.facts, emotion: postArgs.mood || '',
        fallback: plan.fallbackText
          || fallbackMomentText(postArgs.personaId, effKind, postArgs.mode, ts),
        maxChars: 140,
      });
      const r = this.post({ ...postArgs, text: gen.text, textSource: gen.source });
      plan.onResult(r);
      return r;
    },

    /** 重要事件入队（任务完成/纪念日等，闸内顺延补发，同日同类去重）。 */
    queueEvent(personaId, type, title = '') {
      const s = load();
      const item = { personaId: normFriendId(personaId) || resolvePersona(personaId).id, type: String(type).slice(0, 32),
        title: String(title || '').slice(0, 80), at: now() };
      if (!s.pendingEvents.some(e => e.personaId === item.personaId && e.type === item.type)) {
        s.pendingEvents = [...s.pendingEvents, item].slice(-10);
        save();
      }
      return item;
    },

    /** 亲密度升级记 pending 庆祝（闸满顺延，maybeAuto 补发不丢）。 */
    queueCelebrate(personaId, levelName = '') {
      const item = { personaId: normFriendId(personaId) || resolvePersona(personaId).id, levelName: String(levelName || ''), at: now() };
      load().pendingCelebrates.push(item);
      load().pendingCelebrate = load().pendingCelebrates[0];
      save();
      return item;
    },

    postAsUser({ friendId, personaId, text = '', images = [], location = '',
      visibility = 'only-her', privateMode = false } = {}) {
      const body = String(text || '').trim();
      if (!body && !(Array.isArray(images) && images.length)) {
        return { ok: false, reason: 'empty', message: '写点什么，或者加张图再发。' };
      }
      const ts = now();
      const snap = snapshotState();
      const post = doPost({
        personaId: normFriendId(friendId) || normFriendId(personaId) || 'xiaotao',
        mode: 'assistant', kind: 'daily', text: body || '分享了图片',
        image: '', source: 'manual', ts, textSource: 'chat',
        author: 'user', location, visibility, images,
      });
      if (!saveOrRollback(snap)) {
        return { ok: false, reason: 'storage-full', message: '手机存储满了，这条没存上。' };
      }
      return { ok: true, post, privateMode: !!privateMode };
    },
    likeByFriend(id, friendId, name = '') {
      const post = load().posts.find(p => p.id === id);
      const fid = normFriendId(friendId);
      if (!post || !fid) return { ok: false, reason: 'not-found' };
      if (!Array.isArray(post.likes)) post.likes = [];
      if (!post.likes.some(l => l.friendId === fid)) {
        post.likes.push({ friendId: fid, name: String(name || '').slice(0, 24) });
        save();
      }
      return { ok: true, post };
    },
    toggleLike(id) {
      const s = load();
      const post = s.posts.find(p => p.id === id);
      if (!post) return { ok: false, reason: 'not-found', message: '这条动态已经不在了。' };
      const snap = snapshotState();
      post.liked = !post.liked;
      let gained = 0;
      const dc = rollDay(now());
      if (post.liked && !post.likeCounted && dc.likeGain < 3) {
        post.likeCounted = true;
        dc.likeGain += MOMENTS_LIMITS.likeGain;
        gained = MOMENTS_LIMITS.likeGain;
      }
      if (!saveOrRollback(snap)) {
        return { ok: false, reason: 'storage-full', message: '手机存储满了，点赞没存上。' };
      }
      if (gained) gain(post.personaId, gained, 'moment-like');
      return { ok: true, post, gained };
    },

    /**
     * 评论 + 她即时回复。私密模式：你的评论存本地，她不回（明说）。
     * 返回 {ok, post, reply?, gained, message?}。
     */
    comment(id, text, { mode = 'assistant', privateMode = false, replyOverride = null } = {}) {
      const s = load();
      const post = s.posts.find(p => p.id === id);
      if (!post) return { ok: false, reason: 'not-found', message: '这条动态已经不在了。' };
      const body = String(text || '').trim().slice(0, MOMENTS_LIMITS.commentMax);
      if (!body) return { ok: false, reason: 'empty', message: '写点什么再发。' };
      const ts = now();
      const snap = snapshotState();
      post.comments = [...post.comments,
        { id: uid(ts), author: 'user', text: body, at: ts }].slice(-MOMENTS_LIMITS.maxComments);
      let reply = null;
      if (!privateMode) {
        reply = {
          id: uid(ts + 1), author: 'her',
          // 模型生成回复经 replyOverride 注入；缺省走离线兜底池明说
          text: replyOverride?.text
            || replyText(post.personaId, body, mode, post.comments.length + Math.floor(ts / 3600_000)),
          source: replyOverride?.source === 'model' ? 'model' : 'fallback',
          at: ts,
        };
        post.comments = [...post.comments, reply].slice(-MOMENTS_LIMITS.maxComments);
      }
      const today = dayKey(ts);
      if (s.commentGain.day !== today) s.commentGain = { day: today, gained: 0 };
      const room = Math.max(0, MOMENTS_LIMITS.commentGainCapPerDay - s.commentGain.gained);
      const gained = privateMode ? 0 : Math.min(MOMENTS_LIMITS.commentGain, room);
      s.commentGain.gained += gained;
      if (!saveOrRollback(snap)) {
        return { ok: false, reason: 'storage-full', message: '手机存储满了，评论没存上。' };
      }
      if (gained) gain(post.personaId, gained, 'moment-comment');
      return {
        ok: true, post, reply, gained,
        message: privateMode ? '私密模式开着，她先不回你。' : '',
      };
    },

    /**
     * 评论 + 她模型回复：大模型按人设+动态原文+他的评论现回一句，
     * 失败/离线回落兜底池并在 reply.source 明说。私密不生成不回。
     */
    async commentAsync(id, text, { mode = 'assistant', privateMode = false, mood = '' } = {}) {
      const post = load().posts.find(p => p.id === id);
      const body = String(text || '').trim();
      if (!post || !body || privateMode || typeof generateLine !== 'function') {
        return this.comment(id, text, { mode, privateMode });
      }
      const gen = await generateLine({
        personaId: post.personaId, mode, scene: 'moment-reply', emotion: mood,
        facts: `你刚发的动态：「${post.text}」；他的评论：「${body.slice(0, 200)}」`,
        fallback: replyText(post.personaId, body, mode,
          post.comments.length + Math.floor(now() / 3600_000)),
        maxChars: 100,
      });
      return this.comment(id, text, {
        mode, privateMode,
        replyOverride: { text: gen.text, source: gen.source },
      });
    },

    remove(id) {
      const s = load();
      const before = s.posts.length;
      const snap = snapshotState();
      s.posts = s.posts.filter(p => p.id !== id);
      if (s.posts.length === before) return { ok: false, reason: 'not-found' };
      if (!saveOrRollback(snap)) return { ok: false, reason: 'storage-full' };
      return { ok: true };
    },

    /** 清痕/重置：删键 + 内存失效（防 flush 写回）。 */
    clearAll() {
      state = null;
      kv.remove(MOMENTS_KEY);
      return { ok: true };
    },
  };
}
