#!/usr/bin/env node
// Node 里真推理验证:onnxruntime-web(WASM)跑 bge-small-zh-v1.5 量化 ONNX。
// 背景:onnxruntime-node 的原生二进制在本次环境下载被连接重置(ECONNRESET,两次),
// 故 Node 侧用 WASM 版验证"同一 ONNX 文件能在 JS 运行时跑通 + 向量一致";
// 原生 CPU 延迟见 embedding-bench.py(Python onnxruntime,同为 ORT 原生库)。
// 手机端走 ONNX Runtime Mobile 原生插件,不走 WASM,延迟以真机为准(未验)。
//
// 复现:
//   mkdir -p /tmp/emb-node && cd /tmp/emb-node && npm init -y && npm i onnxruntime-web
//   ORT_WEB_PATH=/tmp/emb-node/node_modules/onnxruntime-web/dist/ort.all.min.mjs \
//     node scripts/embedding-node-check.mjs
// 若仓内已装 onnxruntime-web,可省略 ORT_WEB_PATH。
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const modelPath = process.env.MODEL_PATH
  || join(root, 'models/bge-small-zh-v1.5/onnx/model_quantized.onnx');
const vocabPath = process.env.VOCAB_PATH
  || join(root, 'models/bge-small-zh-v1.5/vocab.txt');

const ort = process.env.ORT_WEB_PATH
  ? await import(pathToFileURL(process.env.ORT_WEB_PATH).href)
  : await import('onnxruntime-web');
ort.env.wasm.numThreads = 1;
if (process.env.ORT_WEB_PATH) {
  ort.env.wasm.wasmPaths = dirname(process.env.ORT_WEB_PATH) + '/';
}

const vocab = new Map(
  readFileSync(vocabPath, 'utf8').split('\n').map((t, i) => [t.replace(/\r$/, ''), i]),
);

function basicTokenize(text) {
  const out = [];
  let buf = '';
  for (const ch of text.normalize('NFKC').toLowerCase()) {
    if (/\s/.test(ch)) {
      if (buf) { out.push(buf); buf = ''; }
    } else if (/[\u4e00-\u9fff]/.test(ch) || /\p{P}/u.test(ch)) {
      if (buf) { out.push(buf); buf = ''; }
      out.push(ch);
    } else buf += ch;
  }
  if (buf) out.push(buf);
  return out;
}

function wordpiece(token) {
  if (vocab.has(token)) return [token];
  const pieces = [];
  let start = 0;
  while (start < token.length) {
    let end = token.length;
    let cur = null;
    while (start < end) {
      const sub = (start > 0 ? '##' : '') + token.slice(start, end);
      if (vocab.has(sub)) { cur = sub; break; }
      end -= 1;
    }
    if (cur === null) return ['[UNK]'];
    pieces.push(cur);
    start = end;
  }
  return pieces;
}

function encode(text) {
  const ids = [vocab.get('[CLS]')];
  for (const tok of basicTokenize(text)) {
    for (const piece of wordpiece(tok)) ids.push(vocab.get(piece) ?? vocab.get('[UNK]'));
  }
  ids.push(vocab.get('[SEP]'));
  return ids;
}

const session = await ort.InferenceSession.create(readFileSync(modelPath), {
  executionProviders: ['wasm'],
});

async function embed(text) {
  const ids = encode(text);
  const feeds = {
    input_ids: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
    attention_mask: new ort.Tensor('int64', BigInt64Array.from(ids.map(() => 1n)), [1, ids.length]),
    token_type_ids: new ort.Tensor('int64', new BigInt64Array(ids.length), [1, ids.length]),
  };
  const out = await session.run(feeds);
  const hidden = out.last_hidden_state.data; // [1, seq, 512]
  const cls = Array.from(hidden.slice(0, 512));
  const norm = Math.hypot(...cls);
  return cls.map((v) => v / norm);
}

const pairs = [
  ['我住在上海嘉定安亭，每天骑电瓶车上班。', '我住哪儿来着，上班怎么去的？'],
  ['我住在上海嘉定安亭，每天骑电瓶车上班。', '我穿多大码的鞋？'],
  ['家里养了一只橘猫，名字叫年糕。', '我家那只猫叫啥名？'],
];
const cache = new Map();
for (const [a, b] of pairs) {
  for (const t of [a, b]) if (!cache.has(t)) cache.set(t, await embed(t));
  const va = cache.get(a);
  const vb = cache.get(b);
  const cos = va.reduce((s, v, i) => s + v * vb[i], 0);
  console.log(`cos=${cos.toFixed(4)}  「${a}」 vs 「${b}」`);
}

// 单条延迟(WASM,仅证明能跑,不代表手机原生延迟)
const sample = '我住在上海嘉定安亭，每天骑电瓶车上班，通勤大概四公里。';
await embed(sample);
const times = [];
for (let i = 0; i < 20; i += 1) {
  const t0 = performance.now();
  await embed(sample);
  times.push(performance.now() - t0);
}
times.sort((x, y) => x - y);
console.log(`dim=${cache.get(pairs[0][0]).length} wasm_single_median_ms=${times[10].toFixed(2)} n=20`);
console.log('first5=', cache.get(pairs[0][0]).slice(0, 5).map((v) => v.toFixed(6)).join(','));
