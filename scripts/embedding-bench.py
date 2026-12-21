#!/usr/bin/env python3
"""bge-small-zh-v1.5 ONNX 本地推理实测:中文个人记忆 recall@k + 延迟 + 基线对比。

用法:
  python3 -m venv /tmp/emb-venv && /tmp/emb-venv/bin/pip install onnxruntime numpy
  /tmp/emb-venv/bin/python scripts/embedding-bench.py \
      --model models/bge-small-zh-v1.5/onnx/model_quantized.onnx \
      --vocab models/bge-small-zh-v1.5/vocab.txt --out /tmp/emb-result.json

模型下载(不进 git,models/ 已在 .gitignore):
  mkdir -p models/bge-small-zh-v1.5/onnx
  base=https://huggingface.co/Xenova/bge-small-zh-v1.5/resolve/main
  curl -L -o models/bge-small-zh-v1.5/onnx/model_quantized.onnx $base/onnx/model_quantized.onnx
  curl -L -o models/bge-small-zh-v1.5/vocab.txt $base/vocab.txt
  curl -L -o models/bge-small-zh-v1.5/config.json $base/config.json
"""
import argparse, hashlib, json, math, os, re, statistics, time, unicodedata
from collections import Counter

import numpy as np
import onnxruntime as ort

# ---- 中文个人记忆测试集:36 条事实 + 20 条查询(同义改写/口语化) ----
FACTS = [
    "我住在上海嘉定安亭，每天骑电瓶车上班，通勤大概四公里。",
    "我的伴侣叫小敏，她对猫毛过敏，家里打扫要勤一点。",
    "我自己对花生过敏，吃东西之前要看配料表。",
    "家里养了一只橘猫，名字叫年糕，特别爱睡在键盘上。",
    "我开的是一辆纯电小车，平时在小区地库充电。",
    "我在一家智能驾驶公司做仿真平台研发，主要写 C++。",
    "我手头的主力项目是一个自研的 Agent 系统，带长期记忆功能。",
    "我的英语比较弱，看英文文档要借助翻译工具。",
    "我计划明年报考电子信息方向的研究生，边工作边备考。",
    "我的老家在河南，爸妈还住在县城里。",
    "我每天早上要喝一杯美式咖啡，不加糖不加奶。",
    "我习惯凌晨一点左右睡觉，早上八点起床。",
    "我每周跑步三次，每次五公里，在小区旁边的公园跑。",
    "我的手机是一加的，屏幕大，充电很快。",
    "家里的路由器放在客厅电视柜上，卧室信号有点弱。",
    "我家电脑的显卡是 AMD 的，没有英伟达显卡，跑不了 CUDA。",
    "我写代码用 VS Code，字体调得比较大，护眼。",
    "我喜欢听周杰伦的老歌，写代码的时候当背景音乐。",
    "我不吃香菜，点外卖的时候都要备注去掉。",
    "我的生日是三月十五号，身份证上也是这一天。",
    "我每半年去洗一次牙，上次洗牙是今年六月份。",
    "我租的房子月租三千五，房东人不错，不怎么涨租。",
    "我打算过两年搬去重庆，在那边买房定居。",
    "我最近在看《三体》，刚看到第二部黑暗森林。",
    "我最喜欢的电影是《肖申克的救赎》，看了不下五遍。",
    "我的主力编程语言是 C++，最近也在学 Rust。",
    "我用的键盘是机械键盘，青轴，打字声音比较大。",
    "我的显示器是 27 寸 4K 的，放在书桌正中间。",
    "我的重要文件都备份在移动硬盘和云盘里，双份保险。",
    "我的左膝盖受过伤，阴雨天会隐隐作痛，不能跑马拉松。",
    "我的鞋码是 42 码，买鞋基本不用试。",
    "我穿衣服一般穿 L 码，冬天外套会买大一号。",
    "我的直属领导姓王，每周一下午开项目例会。",
    "公司食堂的红烧肉很好吃，我每周至少吃两次。",
    "我晕车，坐长途大巴要提前吃晕车药。",
    "我的血型是 O 型，献过两次血。",
]
# (查询, 目标事实下标) —— 刻意口语化/换说法,压低字面重叠
QUERIES = [
    ("我住哪儿来着，上班怎么去的？", 0),
    ("小敏对什么东西过敏？", 1),
    ("我吃东西有什么忌口，过敏那种？", 2),
    ("我家那只猫叫啥名，什么颜色的？", 3),
    ("我的车是烧油的还是用电的，在哪充电？", 4),
    ("我是干哪一行的，平时写什么代码？", 5),
    ("我自己在搞的那个带记忆的项目是干嘛的？", 6),
    ("我哪门外语最拉胯？", 7),
    ("我明年有什么升学打算？", 8),
    ("我老家是哪的，爸妈在哪住？", 9),
    ("我早上起来必喝什么？", 10),
    ("我一般几点睡几点起？", 11),
    ("我平时怎么锻炼身体？", 12),
    ("我用的啥牌子手机？", 13),
    ("家里无线网哪个房间信号不好？", 14),
    ("我家显卡是哪家的，能跑 CUDA 吗？", 15),
    ("我打算以后去哪个城市定居买房？", 22),
    ("我最近在读什么小说？", 23),
    ("我膝盖有什么老毛病？", 29),
    ("我穿多大码的鞋？", 30),
]
QUERY_INSTRUCTION = "为这个句子生成表示以用于检索相关文章："


# ---- BERT WordPiece 分词(与 bge-small-zh 的 vocab.txt 配套) ----
def load_vocab(path):
    with open(path, encoding="utf-8") as f:
        return {line.rstrip("\n"): i for i, line in enumerate(f)}


def basic_tokenize(text):
    text = unicodedata.normalize("NFKC", text).lower()
    out, buf = [], ""
    for ch in text:
        if ch.isspace():
            if buf: out.append(buf); buf = ""
        elif "\u4e00" <= ch <= "\u9fff" or unicodedata.category(ch).startswith("P"):
            if buf: out.append(buf); buf = ""
            out.append(ch)
        else:
            buf += ch
    if buf: out.append(buf)
    return out


def wordpiece(token, vocab):
    if token in vocab:
        return [token]
    pieces, start = [], 0
    while start < len(token):
        end, cur = len(token), None
        while start < end:
            sub = token[start:end]
            if start > 0:
                sub = "##" + sub
            if sub in vocab:
                cur = sub; break
            end -= 1
        if cur is None:
            return ["[UNK]"]
        pieces.append(cur)
        start = end
    return pieces


def encode(text, vocab, max_len=128):
    ids = [vocab["[CLS]"]]
    for tok in basic_tokenize(text):
        for piece in wordpiece(tok, vocab):
            ids.append(vocab.get(piece, vocab["[UNK]"]))
    ids.append(vocab["[SEP]"])
    return ids[:max_len]


class Embedder:
    def __init__(self, model_path, vocab_path, threads=0):
        t0 = time.perf_counter()
        opts = ort.SessionOptions()
        if threads:
            opts.intra_op_num_threads = threads
        self.session = ort.InferenceSession(model_path, opts, providers=["CPUExecutionProvider"])
        self.load_s = time.perf_counter() - t0
        self.vocab = load_vocab(vocab_path)

    def embed(self, texts):
        encoded = [encode(t, self.vocab) for t in texts]
        maxlen = max(len(e) for e in encoded)
        input_ids = np.zeros((len(texts), maxlen), dtype=np.int64)
        attn = np.zeros((len(texts), maxlen), dtype=np.int64)
        for i, e in enumerate(encoded):
            input_ids[i, :len(e)] = e
            attn[i, :len(e)] = 1
        out = self.session.run(None, {
            "input_ids": input_ids,
            "attention_mask": attn,
            "token_type_ids": np.zeros_like(input_ids),
        })[0]
        cls = out[:, 0, :]  # bge 官方 pooling:CLS
        return cls / np.linalg.norm(cls, axis=1, keepdims=True)


def rank_metrics(scores, golds):
    """scores: [n_query, n_fact];返回 recall@1/@5 与 MRR。"""
    r1 = r5 = mrr = 0.0
    ranks = []
    for row, gold in zip(scores, golds):
        order = np.argsort(-row)
        rank = int(np.where(order == gold)[0][0]) + 1
        ranks.append(rank)
        r1 += rank == 1
        r5 += rank <= 5
        mrr += 1.0 / rank
    n = len(golds)
    return {"recall@1": r1 / n, "recall@5": r5 / n, "mrr": mrr / n, "ranks": ranks}


# ---- 基线 1:BM25(字 unigram+bigram 切分,中文无分词的常见做法) ----
def char_ngrams(text, ns=(1, 2)):
    text = re.sub(r"[\s，。？！、；：,.?!;:]", "", text.lower())
    grams = []
    for n in ns:
        grams += [text[i:i + n] for i in range(len(text) - n + 1)]
    return grams


def bm25_scores(facts, queries, k1=1.5, b=0.75):
    docs = [char_ngrams(f) for f in facts]
    avgdl = statistics.mean(len(d) for d in docs)
    df = Counter()
    for d in docs:
        df.update(set(d))
    scores = np.zeros((len(queries), len(facts)))
    for qi, q in enumerate(queries):
        for term in set(char_ngrams(q)):
            if term not in df:
                continue
            idf = math.log(1 + (len(docs) - df[term] + 0.5) / (df[term] + 0.5))
            for di, d in enumerate(docs):
                tf = d.count(term)
                if tf:
                    scores[qi, di] += idf * tf * (k1 + 1) / (tf + k1 * (1 - b + b * len(d) / avgdl))
    return scores


# ---- 基线 2:字 n-gram 哈希向量(512 维,与 bge 同维,余弦) ----
def hash_vec(text, dim=512):
    vec = np.zeros(dim, dtype=np.float64)
    for gram in char_ngrams(text, ns=(2, 3)):
        h = int(hashlib.md5(gram.encode()).hexdigest(), 16)
        vec[h % dim] += 1.0 if (h >> 32) % 2 == 0 else -1.0
    norm = np.linalg.norm(vec)
    return vec / norm if norm else vec


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--vocab", required=True)
    ap.add_argument("--out", default="")
    ap.add_argument("--threads", type=int, default=0, help="0=ORT 默认")
    args = ap.parse_args()

    golds = [g for _, g in QUERIES]
    query_texts = [q for q, _ in QUERIES]

    emb = Embedder(args.model, args.vocab, threads=args.threads)
    fact_vecs = emb.embed(FACTS)
    result = {
        "model": args.model,
        "model_bytes": os.path.getsize(args.model),
        "vocab_bytes": os.path.getsize(args.vocab),
        "dim": int(fact_vecs.shape[1]),
        "ort_version": ort.__version__,
        "session_load_s": emb.load_s,
        "n_facts": len(FACTS), "n_queries": len(QUERIES),
    }

    for label, prefix in [("bge_with_instruction", QUERY_INSTRUCTION), ("bge_no_instruction", "")]:
        q_vecs = emb.embed([prefix + q for q in query_texts])
        result[label] = rank_metrics(q_vecs @ fact_vecs.T, golds)

    result["bm25_char12"] = rank_metrics(bm25_scores(FACTS, query_texts), golds)
    hash_facts = np.stack([hash_vec(f) for f in FACTS])
    hash_queries = np.stack([hash_vec(q) for q in query_texts])
    result["hash_ngram512"] = rank_metrics(hash_queries @ hash_facts.T, golds)

    # 延迟:预热后单条(batch=1)逐条计时,含分词;再测整批
    for t in FACTS[:3]:
        emb.embed([t])
    singles = []
    for t in FACTS + query_texts:
        t0 = time.perf_counter()
        emb.embed([t])
        singles.append((time.perf_counter() - t0) * 1000)
    singles_sorted = sorted(singles)
    t0 = time.perf_counter()
    emb.embed(FACTS)
    batch_ms = (time.perf_counter() - t0) * 1000
    result["latency_single_ms"] = {
        "median": statistics.median(singles),
        "mean": statistics.mean(singles),
        "p95": singles_sorted[int(len(singles) * 0.95) - 1],
        "min": min(singles), "max": max(singles), "n": len(singles),
    }
    result["latency_batch36_ms"] = {"total": batch_ms, "per_item": batch_ms / len(FACTS)}

    # 逐查询明细(带指令版)
    q_vecs = emb.embed([QUERY_INSTRUCTION + q for q in query_texts])
    sims = q_vecs @ fact_vecs.T
    result["per_query"] = []
    for (q, gold), row in zip(QUERIES, sims):
        top5 = np.argsort(-row)[:5].tolist()
        result["per_query"].append({
            "query": q, "gold": gold, "gold_rank": int(np.where(np.argsort(-row) == gold)[0][0]) + 1,
            "top5": top5, "gold_sim": float(row[gold]), "top1_sim": float(row[top5[0]]),
        })

    print(json.dumps(result, ensure_ascii=False, indent=2))
    if args.out:
        with open(args.out, "w", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False, indent=2)


if __name__ == "__main__":
    main()
