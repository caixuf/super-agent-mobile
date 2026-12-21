// M2 embedding 测试（契约 docs/backend-modules-contract.md §4 M2 / §7）
// 运行：node --test tests/embedding.test.mjs
// 真模型用例在模型文件缺失时 skip（models/ 不进 git）；本机有模型时跑
// 36 事实/20 查询 recall 回归（基线 recall@1 0.95 / @5 1.00 / MRR 0.975）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  embedState, embedLocal, embedBatch, hashEmbed, warmupEmbed,
  quantizeVec, dequantizeVec, configureEmbedding, createOrtAdapter,
  MODEL_ORT, MODEL_HASH, CACHE_CAPACITY, MODEL_FILE_SHA256, verifyModelFiles,
} from '../src/modules/embedding.js';
import { ERR, SaError } from '../src/modules/errors.js';

const cos = (a, b) => {
  let s = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { s += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return s / (Math.sqrt(na) * Math.sqrt(nb) || 1);
};

// 确定性假适配器：文本 -> 512 维单位向量，记录每次推理收到的文本。
function fakeAdapter({ dim = 512, failOn = null } = {}) {
  const calls = [];
  return {
    dim,
    calls,
    async embed(texts) {
      calls.push([...texts]);
      if (failOn && texts.some((t) => failOn(t))) throw new Error('fake infer boom');
      return texts.map((t) => {
        let h = 2166136261;
        for (const ch of t) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
        const v = new Array(dim);
        let x = h >>> 0 || 1;
        for (let i = 0; i < dim; i++) {
          x ^= x << 13; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
          v[i] = x / 0xffffffff - 0.5;
        }
        const n = Math.hypot(...v);
        return v.map((y) => y / n);
      });
    },
  };
}
const useFake = (adapter, extra = {}) =>
  configureEmbedding({ loadSession: async () => adapter, retryDelayMs: 0, ...extra });
const invariant = () => assert.equal(
  embedState.calls,
  embedState.cache_hits + embedState.dedup_hits + embedState.inferred + embedState.failed,
  `统计不变量 calls=${embedState.calls} hits=${embedState.cache_hits} dedup=${embedState.dedup_hits} inferred=${embedState.inferred} failed=${embedState.failed}`,
);

// ---------- hashEmbed：自 memory.js 迁入，逐值不变 ----------
test('hashEmbed 与旧实现逐值一致（存量 vec 兼容）', () => {
  const v = hashEmbed('我住在上海嘉定安亭');
  assert.equal(v.length, 256);
  // 快照取自旧 src/memory.js hashEmbed 实跑输出
  const nonzero = Object.fromEntries(v.map((x, i) => [i, x]).filter(([, x]) => x !== 0));
  assert.deepEqual(nonzero, {
    23: 0.1302, 26: 0.3255, 36: 0.1302, 45: 0.3255, 72: 0.1302, 92: 0.1302,
    94: 0.3255, 98: 0.3255, 115: 0.1302, 137: 0.3255, 167: 0.3255, 180: 0.3255,
    188: 0.1302, 194: 0.1302, 202: 0.1302, 213: 0.3255, 221: 0.1302,
  });
  assert.ok(Math.abs(Math.hypot(...v) - 1) < 0.001);
  assert.deepEqual(hashEmbed('Hello World'), hashEmbed('helloworld')); // 小写+去空格口径
  assert.deepEqual(hashEmbed(''), new Array(256).fill(0));
});

// ---------- int8 量化 ----------
test('quantizeVec/dequantizeVec 往返余弦误差 <0.01，形状合契约', () => {
  let seed = 42;
  const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
  let worst = 1;
  for (let k = 0; k < 500; k++) {
    const v = Array.from({ length: 512 }, () => rnd() * 2 - 1);
    const n = Math.hypot(...v);
    const u = v.map((x) => x / n);
    const q = quantizeVec(u);
    assert.equal(q.model, MODEL_ORT);
    assert.equal(q.dim, 512);
    assert.equal(q.q, 'i8');
    assert.equal(q.d.length, 684); // base64(512B)，旧 JSON 数组 ~3585 字符
    worst = Math.min(worst, cos(u, dequantizeVec(q)));
  }
  assert.ok(1 - worst < 0.01, `worst cos=${worst}`);
  // 哈希 vec 打戳 hash-256，不误标 bge
  const hq = quantizeVec(hashEmbed('我的猫叫年糕'));
  assert.equal(hq.model, MODEL_HASH);
  assert.equal(hq.d.length, 344);
  assert.ok(cos(hashEmbed('我的猫叫年糕'), dequantizeVec(hq)) > 0.99);
  // 非单位向量：方向保留；override 打戳优先
  const scaled = quantizeVec([3, 4], 'custom-model');
  assert.equal(scaled.model, 'custom-model');
  assert.ok(cos([0.6, 0.8], dequantizeVec(scaled)) > 0.999);
  // 零向量不崩（迁移容错）
  assert.deepEqual(dequantizeVec(quantizeVec([0, 0, 0])), [0, 0, 0]);
  // 与 M3 对齐口径：/127 还原
  const one = dequantizeVec({ model: MODEL_ORT, dim: 1, q: 'i8', d: btoa(String.fromCharCode(127)) });
  assert.deepEqual(one, [1]);
});

test('quantize/dequantize 脏输入显式抛 SaError，不静默产垃圾', () => {
  for (const bad of [[], null, [1, NaN], [Infinity]]) {
    assert.throws(() => quantizeVec(bad),
      (e) => e instanceof SaError && e.code === ERR.EMBED_INFER_FAILED);
  }
  for (const bad of [null, { q: 'f32', dim: 2, d: 'AA==' },
    { q: 'i8', dim: 3, d: 'AAA=' }, { q: 'i8', dim: 2, d: '!!!not-base64!!!' }]) {
    assert.throws(() => dequantizeVec(bad),
      (e) => e instanceof SaError && e.code === ERR.EMBED_INFER_FAILED);
  }
});

// ---------- LRU 缓存 ----------
test('LRU：命中不推理、淘汰最久未用、命中提升', async () => {
  const a = fakeAdapter();
  useFake(a, { cacheSize: 3 });
  await embedLocal('甲');
  await embedLocal('乙');
  await embedLocal('丙');
  assert.equal(a.calls.length, 3);
  await embedLocal('甲'); // 命中并提升，乙变最久未用
  assert.equal(a.calls.length, 3);
  assert.equal(embedState.cache_hits, 1);
  await embedLocal('丁'); // 淘汰乙
  assert.equal(embedState.cache_size, 3);
  await embedLocal('甲'); // 仍在
  assert.equal(a.calls.length, 4);
  await embedLocal('乙'); // 已淘汰，重新推理
  assert.equal(a.calls.length, 5);
  invariant();
});

test('LRU 默认容量 256：257 条后首条被淘汰', async () => {
  const a = fakeAdapter();
  useFake(a);
  const texts = Array.from({ length: CACHE_CAPACITY + 1 }, (_, i) => `事实${i}`);
  await embedBatch(texts);
  assert.equal(embedState.cache_size, CACHE_CAPACITY);
  const before = a.calls.flat().length;
  await embedLocal(texts[CACHE_CAPACITY]); // 最近一条命中
  assert.equal(a.calls.flat().length, before);
  await embedLocal(texts[0]); // 首条已淘汰
  assert.equal(a.calls.flat().length, before + 1);
  invariant();
});

test('缓存 key 区分 query/事实，返回拷贝防污染', async () => {
  const a = fakeAdapter();
  useFake(a);
  const v1 = await embedLocal('同一句话', false);
  const v2 = await embedLocal('同一句话', true);
  assert.equal(a.calls.length, 2); // 前缀不同是不同向量
  assert.ok(a.calls[1][0].startsWith('为这个句子生成表示以用于检索相关文章：'));
  assert.ok(!a.calls[0][0].startsWith('为这个句子'));
  v1[0] = 999; // 调用方改动不污染缓存
  const v3 = await embedLocal('同一句话', false);
  assert.notEqual(v3[0], 999);
  assert.equal(a.calls.length, 2);
  invariant();
});

// ---------- 批量 ----------
test('embedBatch：去重、保序、批内重复等价、分块让出主线程', async () => {
  const a = fakeAdapter();
  let yields = 0;
  useFake(a, { chunkSize: 2, yieldControl: async () => { yields++; } });
  const out = await embedBatch(['一', '二', '一', '', '三', null, '四', '五']);
  assert.equal(out.length, 8);
  assert.deepEqual(out[0], out[2]);
  assert.notEqual(out[0], out[2]); // 等值不同引用
  assert.equal(out[3], null);
  assert.equal(out[5], null);
  assert.deepEqual(a.calls.map((c) => c.length), [2, 2, 1]); // 5 唯一分 3 块
  assert.equal(yields, 2); // 块间让出
  assert.equal(embedState.calls, 6); // 空/null 不计
  assert.equal(embedState.dedup_hits, 1);
  assert.equal(embedState.inferred, 5);
  invariant();
  // 批量等价单条（假适配器口径逐值；真模型量化界见真模型用例 cos≥0.98）
  const single = await embedLocal('二');
  assert.deepEqual(single, out[1]);
  assert.deepEqual(await embedBatch([]), []);
  await assert.rejects(() => embedBatch('不是数组'),
    (e) => e instanceof SaError && e.code === ERR.EMBED_INFER_FAILED);
});

test('并发同文本合并为一次推理', async () => {
  const a = fakeAdapter();
  useFake(a);
  const [x, y, z] = await Promise.all([
    embedLocal('并发文本'), embedLocal('并发文本'), embedLocal('并发文本'),
  ]);
  assert.deepEqual(x, y);
  assert.deepEqual(y, z);
  assert.equal(a.calls.length, 1);
  assert.equal(embedState.dedup_hits, 2);
  invariant();
});

// ---------- 降级诚实性 ----------
test('加载失败：重试 1 次后定格降级，state 明说，不再重试', async () => {
  let attempts = 0;
  configureEmbedding({
    loadSession: async () => { attempts++; throw new Error('model 404'); },
    retryDelayMs: 0,
  });
  assert.equal(embedState.degraded, false); // 未尝试 ≠ 已降级
  assert.equal(await warmupEmbed(), false);
  assert.equal(attempts, 2);
  assert.equal(embedState.load_attempts, 2);
  assert.equal(embedState.ready, false);
  assert.equal(embedState.degraded, true);
  assert.equal(embedState.backend, 'hash-fallback');
  assert.equal(embedState.model, MODEL_HASH);
  assert.equal(embedState.dim, 256);
  assert.equal(embedState.error_code, ERR.EMBED_LOAD_FAILED);
  assert.match(embedState.error, /model 404/);
  // 定格后 embedLocal 立即 null（不偷返哈希向量），且不再尝试加载
  assert.equal(await embedLocal('任意文本'), null);
  assert.deepEqual(await embedBatch(['甲', '乙']), [null, null]);
  assert.equal(attempts, 2);
  assert.equal(embedState.failed, 3);
  invariant();
});

test('加载重试成功：ready 且 error 清空', async () => {
  let attempts = 0;
  const a = fakeAdapter();
  configureEmbedding({
    loadSession: async () => { if (++attempts === 1) throw new Error('flaky'); return a; },
    retryDelayMs: 0,
  });
  assert.equal(await warmupEmbed(), true);
  assert.equal(embedState.ready, true);
  assert.equal(embedState.backend, 'ort-wasm');
  assert.equal(embedState.model, MODEL_ORT);
  assert.equal(embedState.dim, 512);
  assert.equal(embedState.error, '');
  assert.equal(embedState.error_code, null);
  assert.ok(embedState.load_ms >= 0);
});

test('并发 warmup/embedLocal 只加载一次', async () => {
  let loads = 0;
  const a = fakeAdapter();
  configureEmbedding({
    loadSession: async () => {
      loads++;
      await new Promise((r) => setTimeout(r, 20));
      return a;
    },
    retryDelayMs: 0,
  });
  const [w, v] = await Promise.all([warmupEmbed(), embedLocal('文本')]);
  assert.equal(w, true);
  assert.ok(Array.isArray(v));
  assert.equal(loads, 1);
  assert.equal(embedState.loading, false);
});

test('推理单次失败：该批 null + error 明说，恢复后清错', async () => {
  let fail = true;
  const a = fakeAdapter({ failOn: () => fail });
  useFake(a);
  assert.equal(await embedLocal('会失败'), null);
  assert.equal(embedState.error_code, ERR.EMBED_INFER_FAILED);
  assert.equal(embedState.degraded, false); // 单次失败不定格
  assert.equal(embedState.backend, 'ort-wasm');
  fail = false;
  assert.ok(Array.isArray(await embedLocal('会失败')));
  assert.equal(embedState.error, '');
  assert.equal(embedState.error_code, null);
  invariant();
});

test('推理连续失败 3 次定格降级，之后不再调用模型', async () => {
  const a = fakeAdapter({ failOn: () => true });
  useFake(a);
  for (let i = 0; i < 3; i++) assert.equal(await embedLocal(`文本${i}`), null);
  assert.equal(embedState.degraded, true);
  assert.equal(embedState.backend, 'hash-fallback');
  assert.equal(embedState.error_code, ERR.EMBED_INFER_FAILED);
  const before = a.calls.length;
  assert.equal(await embedLocal('再来一条'), null);
  assert.equal(a.calls.length, before); // 定格后零模型调用
  invariant();
});

test('批量部分失败：坏块 null、好块照常（部分成功明说）', async () => {
  const a = fakeAdapter({ failOn: (t) => t.includes('毒') });
  useFake(a, { chunkSize: 1 });
  const out = await embedBatch(['好一', '有毒', '好二']);
  assert.ok(Array.isArray(out[0]));
  assert.equal(out[1], null);
  assert.ok(Array.isArray(out[2]));
  assert.equal(embedState.failed, 1);
  assert.equal(embedState.error_code, ERR.EMBED_INFER_FAILED);
  invariant();
});

test('空文本返回 null 且不计 calls；延迟统计口径', async () => {
  const a = fakeAdapter();
  let t = 0;
  useFake(a, { now: () => (t += 10) });
  assert.equal(await embedLocal(''), null);
  assert.equal(await embedLocal('   '), null);
  assert.equal(await embedLocal(null), null);
  assert.equal(embedState.calls, 0);
  await embedLocal('计时文本');
  assert.equal(embedState.infer_calls, 1);
  assert.equal(embedState.last_ms, 10);
  assert.equal(embedState.avg_ms, 10);
  await embedLocal('计时文本'); // 缓存命中不进推理延迟
  assert.equal(embedState.infer_calls, 1);
  assert.equal(embedState.cache_hits, 1);
  invariant();
});

test('Node 无 vendor 时默认加载器诚实降级（不假装 ready）', async () => {
  configureEmbedding({ retryDelayMs: 0 }); // 默认 WASM 适配器，src/vendor 不存在
  assert.equal(await warmupEmbed(), false);
  assert.equal(embedState.degraded, true);
  assert.equal(embedState.error_code, ERR.EMBED_LOAD_FAILED);
  assert.equal(await embedLocal('文本'), null);
});

// ---------- 真模型 recall 回归（36 事实 / 20 查询，基线不回归） ----------
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const modelPath = join(root, 'models/bge-small-zh-v1.5/onnx/model_quantized.onnx');
const vocabPath = join(root, 'models/bge-small-zh-v1.5/vocab.txt');
const ortPath = join(root, 'node_modules/onnxruntime-web/dist/ort.wasm.min.mjs');
const hasModel = existsSync(modelPath) && existsSync(vocabPath) && existsSync(ortPath);

const FACTS = ['我住在上海嘉定安亭，每天骑电瓶车上班，通勤大概四公里。', '我的伴侣叫小敏，她对猫毛过敏，家里打扫要勤一点。', '我自己对花生过敏，吃东西之前要看配料表。', '家里养了一只橘猫，名字叫年糕，特别爱睡在键盘上。', '我开的是一辆纯电小车，平时在小区地库充电。', '我在一家智能驾驶公司做仿真平台研发，主要写 C++。', '我手头的主力项目是一个自研的 Agent 系统，带长期记忆功能。', '我的英语比较弱，看英文文档要借助翻译工具。', '我计划明年报考电子信息方向的研究生，边工作边备考。', '我的老家在河南，爸妈还住在县城里。', '我每天早上要喝一杯美式咖啡，不加糖不加奶。', '我习惯凌晨一点左右睡觉，早上八点起床。', '我每周跑步三次，每次五公里，在小区旁边的公园跑。', '我的手机是一加的，屏幕大，充电很快。', '家里的路由器放在客厅电视柜上，卧室信号有点弱。', '我家电脑的显卡是 AMD 的，没有英伟达显卡，跑不了 CUDA。', '我写代码用 VS Code，字体调得比较大，护眼。', '我喜欢听周杰伦的老歌，写代码的时候当背景音乐。', '我不吃香菜，点外卖的时候都要备注去掉。', '我的生日是三月十五号，身份证上也是这一天。', '我每半年去洗一次牙，上次洗牙是今年六月份。', '我租的房子月租三千五，房东人不错，不怎么涨租。', '我打算过两年搬去重庆，在那边买房定居。', '我最近在看《三体》，刚看到第二部黑暗森林。', '我最喜欢的电影是《肖申克的救赎》，看了不下五遍。', '我的主力编程语言是 C++，最近也在学 Rust。', '我用的键盘是机械键盘，青轴，打字声音比较大。', '我的显示器是 27 寸 4K 的，放在书桌正中间。', '我的重要文件都备份在移动硬盘和云盘里，双份保险。', '我的左膝盖受过伤，阴雨天会隐隐作痛，不能跑马拉松。', '我的鞋码是 42 码，买鞋基本不用试。', '我穿衣服一般穿 L 码，冬天外套会买大一号。', '我的直属领导姓王，每周一下午开项目例会。', '公司食堂的红烧肉很好吃，我每周至少吃两次。', '我晕车，坐长途大巴要提前吃晕车药。', '我的血型是 O 型，献过两次血。'];
const QUERIES = [['我住哪儿来着，上班怎么去的？', 0], ['小敏对什么东西过敏？', 1], ['我吃东西有什么忌口，过敏那种？', 2], ['我家那只猫叫啥名，什么颜色的？', 3], ['我的车是烧油的还是用电的，在哪充电？', 4], ['我是干哪一行的，平时写什么代码？', 5], ['我自己在搞的那个带记忆的项目是干嘛的？', 6], ['我哪门外语最拉胯？', 7], ['我明年有什么升学打算？', 8], ['我老家是哪的，爸妈在哪住？', 9], ['我早上起来必喝什么？', 10], ['我一般几点睡几点起？', 11], ['我平时怎么锻炼身体？', 12], ['我用的啥牌子手机？', 13], ['家里无线网哪个房间信号不好？', 14], ['我家显卡是哪家的，能跑 CUDA 吗？', 15], ['我打算以后去哪个城市定居买房？', 22], ['我最近在读什么小说？', 23], ['我膝盖有什么老毛病？', 29], ['我穿多大码的鞋？', 30]];

test('哈希口径 recall 基线快照（36/20，确定性）', () => {
  const fv = FACTS.map((t) => hashEmbed(t));
  let r1 = 0, r5 = 0;
  for (const [q, target] of QUERIES) {
    const qv = hashEmbed(q);
    const rank = fv.map((v, i) => [cos(qv, v), i]).sort((a, b) => b[0] - a[0])
      .findIndex(([, i]) => i === target) + 1;
    if (rank === 1) r1++;
    if (rank <= 5) r5++;
  }
  assert.equal(r1, 7);
  assert.equal(r5, 13);
});

test('真模型 recall 回归：事实批量嵌入 + 查询逐条（生产混合口径）',
  { skip: hasModel ? false : '模型文件缺失（models/ 不进 git），真模型回归跳过' },
  async (t) => {
    const ort = await import(ortPath);
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = join(root, 'node_modules/onnxruntime-web/dist') + '/';
    const modelBuf = readFileSync(modelPath);
    const vocabText = readFileSync(vocabPath, 'utf8');
    const load = () => createOrtAdapter(ort, modelBuf, vocabText);
    configureEmbedding({ loadSession: load, retryDelayMs: 0 });
    assert.equal(await warmupEmbed(), true);
    assert.equal(embedState.backend, 'ort-wasm');
    assert.equal(embedState.dim, 512);
    t.diagnostic(`load_ms=${embedState.load_ms}（Node WASM，非真机）`);

    const factVecs = await embedBatch(FACTS);
    assert.ok(factVecs.every((v) => Array.isArray(v) && v.length === 512));
    let r1 = 0, r5 = 0, mrr = 0;
    const singleMs = [];
    for (const [q, target] of QUERIES) {
      const t0 = performance.now();
      const qv = await embedLocal(q, true);
      singleMs.push(performance.now() - t0);
      const rank = factVecs.map((v, i) => [cos(qv, v), i]).sort((a, b) => b[0] - a[0])
        .findIndex(([, i]) => i === target) + 1;
      if (rank === 1) r1++;
      if (rank <= 5) r5++;
      mrr += 1 / rank;
    }
    singleMs.sort((a, b) => a - b);
    t.diagnostic(`recall@1=${r1}/20 recall@5=${r5}/20 MRR=${(mrr / 20).toFixed(3)}`
      + ` 单条 WASM p50=${singleMs[10].toFixed(1)}ms（桌面共享 CPU，非真机）`);
    // 基线 recall@1 0.95 / @5 1.00 / MRR 0.975；门槛留一格防跨机数值抖动
    assert.ok(r1 >= 18, `recall@1 ${r1}/20 低于基线容差`);
    assert.ok(r5 >= 19, `recall@5 ${r5}/20 低于基线容差`);
    invariant();

    // 真向量量化往返 + 批量/单条等价界（量化模型跨 batch 尺度效应，见模块头注）
    const probe = ['批量等价探针一：今天天气不错', '批量等价探针二：明天要去开会', 'short'];
    const batchVecs = await embedBatch(probe);
    assert.ok(cos(batchVecs[0], dequantizeVec(quantizeVec(batchVecs[0]))) > 0.99);
    configureEmbedding({ loadSession: load, retryDelayMs: 0 }); // 清缓存重载，逐条对照
    await warmupEmbed();
    for (let i = 0; i < probe.length; i++) {
      const single = await embedLocal(probe[i]);
      const c = cos(batchVecs[i], single);
      t.diagnostic(`batch-vs-single cos[${i}]=${c.toFixed(6)}`);
      assert.ok(c >= 0.98, `批量/单条余弦 ${c} 低于等价界 0.98`);
    }
  });

test('模型完整性清单（R3 收口）：篡改拒绝加载降 hash 明说，清单与仓内文件实测一致', async (t) => {
  const enc = new TextEncoder();
  // 篡改/损坏内容必拒，且错误明说哪份文件 + 降级口径
  await assert.rejects(
    verifyModelFiles({ vocab: enc.encode('tampered'), model: enc.encode('x') }),
    (e) => e.code === ERR.EMBED_LOAD_FAILED && /完整性校验失败（vocab\.txt/.test(e.message)
      && /降级哈希/.test(e.message));
  // 校验失败走定格降级：warmup false、degraded、hash 后端、原因明说
  configureEmbedding({
    loadSession: async () => verifyModelFiles(
      { vocab: enc.encode('tampered'), model: enc.encode('x') }),
    retryDelayMs: 0,
  });
  assert.equal(await warmupEmbed(), false);
  assert.equal(embedState.degraded, true);
  assert.equal(embedState.backend, 'hash-fallback');
  assert.match(embedState.error, /完整性校验失败/);
  assert.equal(await embedLocal('文本'), null, '降级后不冒充语义向量');
  // 清单哈希 = 仓内模型文件实测（文件缺失环境 skip，如 models/ 不进 git 的 CI）
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const vocabPath = join(root, 'models/bge-small-zh-v1.5/vocab.txt');
  const modelPath = join(root, 'models/bge-small-zh-v1.5/onnx/model_quantized.onnx');
  if (!existsSync(vocabPath) || !existsSync(modelPath)) {
    t.diagnostic('仓内模型文件缺失，清单实测对照 skip');
    return;
  }
  const { createHash } = await import('node:crypto');
  const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
  assert.equal(sha(vocabPath), MODEL_FILE_SHA256['vocab.txt']);
  assert.equal(sha(modelPath), MODEL_FILE_SHA256['model_quantized.onnx']);
  assert.equal(await verifyModelFiles(
    { vocab: readFileSync(vocabPath), model: readFileSync(modelPath) }), true);
});
