// 本地 embedding：bge-small-zh-v1.5 ONNX 量化版（24MB 预装）+ ONNX Runtime Web 本地推理
// 选型实测见 docs/embedding-selection.md：recall@1 0.95 / recall@5 1.00（36事实/20查询）
// 查询侧拼官方指令前缀（实测 R@1 0.80->0.95），事实侧不拼；CLS pooling + L2 归一化。
// 模型/运行时加载失败时返回 null，上层降级哈希嵌入并明说，不假装。
const QUERY_PREFIX = '为这个句子生成表示以用于检索相关文章：';
let session = null, vocab = null, loading = null;
export const embedState = { ready: false, error: '' };

async function load() {
  if (session) return true;
  if (loading) return loading;
  loading = (async () => {
    try {
      const ort = await import('./vendor/ort.wasm.min.mjs');
      ort.env.wasm.wasmPaths = new URL('vendor/', location.href).href;
      ort.env.wasm.numThreads = 1;
      const [vocabText, modelBuf] = await Promise.all([
        fetch('models/vocab.txt').then(r => { if (!r.ok) throw new Error('vocab ' + r.status); return r.text(); }),
        fetch('models/model_quantized.onnx').then(r => { if (!r.ok) throw new Error('model ' + r.status); return r.arrayBuffer(); }),
      ]);
      vocab = new Map(vocabText.split('\n').map((t, i) => [t.trim(), i]));
      session = await ort.InferenceSession.create(modelBuf, { executionProviders: ['wasm'] });
      embedState.ready = true;
      window.__saOrt = ort;
      return true;
    } catch (e) {
      embedState.error = String(e.message || e); console.error('[embed] load failed:', embedState.error);
      return false;
    }
  })();
  return loading;
}

// BERT WordPiece 分词（与 embedding-bench.py 同口径：NFKC+小写+CJK单字切分）
function tokenize(text) {
  const s = String(text).normalize('NFKC').toLowerCase();
  const basic = [];
  let cur = '';
  for (const ch of s) {
    if (/[\u4e00-\u9fff\u3400-\u4dbf]/.test(ch) || /[^\w]/.test(ch)) {
      if (cur) { basic.push(cur); cur = ''; }
      if (ch.trim()) basic.push(ch);
    } else cur += ch;
  }
  if (cur) basic.push(cur);
  const ids = [vocab.get('[CLS]')];
  for (const tok of basic) {
    if (vocab.has(tok)) { ids.push(vocab.get(tok)); continue; }
    let start = 0, ok = true; const pieces = [];
    while (start < tok.length) {
      let end = tok.length, found = null;
      while (start < end) {
        const sub = (start > 0 ? '##' : '') + tok.slice(start, end);
        if (vocab.has(sub)) { found = sub; break; }
        end--;
      }
      if (!found) { ok = false; break; }
      pieces.push(vocab.get(found)); start = end;
    }
    if (ok) ids.push(...pieces); else ids.push(vocab.get('[UNK]'));
    if (ids.length >= 510) break;
  }
  ids.push(vocab.get('[SEP]'));
  return ids.slice(0, 512);
}

export async function embedLocal(text, isQuery = false) {
  if (!(await load())) return null;
  const ort = window.__saOrt;
  const ids = tokenize(isQuery ? QUERY_PREFIX + text : text);
  const n = ids.length;
  const feeds = {
    input_ids: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, n]),
    attention_mask: new ort.Tensor('int64', BigInt64Array.from(ids, () => 1n), [1, n]),
    token_type_ids: new ort.Tensor('int64', new BigInt64Array(n), [1, n]),
  };
  const out = await session.run(feeds);
  const hidden = out.last_hidden_state.data; // [1, seq, 512]，取 CLS
  const vec = Array.from(hidden.slice(0, 512));
  let norm = 0; for (const x of vec) norm += x * x;
  norm = Math.sqrt(norm) || 1;
  return vec.map(x => +(x / norm).toFixed(4));
}
export function warmupEmbed() { load(); }
