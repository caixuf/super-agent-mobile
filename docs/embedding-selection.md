# Embedding 小模型选型实测（手机本地推理）

日期：2026-12-21。背景见 `super-agent-mobile-memory-design/TECH-SOLUTION.md`：独立 App、记忆引擎内置手机、bge-m3（2.3GB）上不了手机，embedding 换小模型 int8 量化本地推理，LLM 走用户自己的模型 API。

## 结论先行

**选 bge-small-zh-v1.5 的 ONNX 量化版（`Xenova/bge-small-zh-v1.5` 的 `onnx/model_quantized.onnx`），预装进 App。**

- 体积 **24.01 MB**（+ vocab.txt 0.11 MB），是四个候选里最小的，比第二名小约 5 倍、比 EmbeddingGemma 量化版小约 7 倍、比 Qwen3-Embedding-0.6B 量化版小约 24 倍。
- 中文个人记忆测试集（36 条事实 + 20 条口语/改写查询）实测：**recall@5 = 1.00（20/20），recall@1 = 0.95（19/20），MRR = 0.975**（查询带官方指令前缀）。
- 对比基线：纯 BM25（字 unigram+bigram）recall@5 = 0.95、recall@1 = 0.65；字 n-gram 哈希向量 recall@5 = 0.70、recall@1 = 0.45。小模型的主要增益在 recall@1（+30 个百分点 vs BM25），即「第一条就是对的」——这正是记忆召回喂给 LLM 时最值钱的。
- 本机 CPU 原生推理单条中位 **2.2 ms**（单线程，含分词；非真机，见下「未验项」）。这个量级意味着手机上即便慢 10–30 倍，单条查询 embedding 仍在几十毫秒内，不构成体验瓶颈；批量重建索引（千条）也是秒级。
- 维度 512，万条记忆 float32 向量占 20 MB、int8 量化向量占 5 MB，暴力余弦够用，不需要 ANN。

落地方案：App 内置该模型 + ONNX Runtime Mobile 原生插件推理；检索走 **FTS5/BM25 + 向量混合（RRF 融合）**——BM25 在本测试集 recall@5 已有 0.95 且对专有名词/数字更稳，向量补语义改写，两路互补；查询侧必须拼官方指令前缀 `为这个句子生成表示以用于检索相关文章：`（实测 recall@1 从 0.80 提升到 0.95），事实侧不拼；pooling 用 CLS（官方 `1_Pooling/config.json` 为 cls pooling），向量 L2 归一化后余弦。

升级路径（后置，不阻塞 v1）：若将来要多语言或更长上下文，把 EmbeddingGemma-300M q4f16（约 176 MB）做成「可选下载包」而非预装；Qwen3-Embedding-0.6B 量化后仍 567 MB+，不适合手机预装，留在主机侧。

## 实测方法

- 环境：本机 VM（AMD EPYC 9D25，共享 1.5 CPU），Node v24.22.1，Python 3.12.3，onnxruntime（Python 原生库）1.32.0。
- 模型下载到 `models/bge-small-zh-v1.5/`（`models/` 已加入 `.gitignore`，大文件不进 git，已用 `git check-ignore` 验证）。文件 sha256：
  - `onnx/model_quantized.onnx`（24,010,842 B）：`15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc`
  - `onnx/model_int8.onnx`（23,903,394 B）：`b9837c19ce154ff0726d398ee77abbc03a7faf0476c6f93016c84e531be7ebb5`
- 分词：自写 BERT WordPiece（vocab.txt，21128 词表），与模型配套；NFKC 归一化 + 小写 + CJK 单字切分。ONNX 输入 `input_ids/attention_mask/token_type_ids`，输出 `last_hidden_state [batch, seq, 512]`，取 CLS 向量归一化。
- 测试集：36 条中文个人记忆事实（住址/通勤/过敏/宠物/职业/偏好/健康/计划等，含猫毛过敏 vs 花生过敏、电瓶车 vs 电车等易混干扰项）+ 20 条查询，刻意口语化、同义改写、压低字面重叠（如「我哪门外语最拉胯？」→「我的英语比较弱…」）。完整测试集在 `scripts/embedding-bench.py` 的 `FACTS`/`QUERIES`，下文附表。
- 基线：① BM25（k1=1.5, b=0.75，字 unigram+bigram 切分，中文无分词时的常见做法）；② 字 2/3-gram 哈希向量（512 维，与 bge 同维，带符号哈希，余弦）。
- Node 真推理：`onnxruntime-node` 的原生二进制在本次环境下载两次均被连接重置（`ECONNRESET`，其 install 脚本拉取原生库失败），故 Node 侧改用 `onnxruntime-web` 1.31.1（WASM，单线程）在 Node 里跑同一 ONNX 文件验证 JS 运行时可跑通；原生 CPU 延迟用 Python onnxruntime（同为 ORT 原生库）测。手机端走 ORT Mobile 原生插件，不走 WASM。

## 实测结果

### 召回（36 事实 / 20 查询）

| 方法 | recall@1 | recall@5 | MRR |
|---|---|---|---|
| **bge-small-zh 量化 + 查询指令前缀** | **0.95（19/20）** | **1.00（20/20）** | **0.975** |
| bge-small-zh 量化，无指令前缀 | 0.80（16/20） | 1.00（20/20） | 0.900 |
| bge-small-zh int8 版 + 指令前缀 | 0.85（17/20） | 1.00（20/20） | 0.917 |
| BM25（字 1/2-gram） | 0.65（13/20） | 0.95（19/20） | 0.774 |
| 字 n-gram 哈希向量 512 维 | 0.45（9/20） | 0.70（14/20） | 0.562 |

说明与诚实边界：

- 样本只有 20 条查询，recall@5 的 1.00 vs 0.95 只差 1 条，不构成统计显著差异；recall@1 的 0.95 vs 0.65 差 6 条，增益方向可信但幅度需更大真实记忆集复核（真机验收时用真实记忆导出再测一轮）。
- 唯一 recall@1 失败：「我哪门外语最拉胯？」目标事实排第 2（相似度 0.377），被「左膝盖受过伤…」以 0.390 抢了第一——口语俚语「拉胯」是小模型的弱项，混合 BM25 也救不了这类（字面无重叠），靠 top-5 全喂 LLM 兜底。
- BM25 唯一 recall@5 失败：「我平时怎么锻炼身体？」目标排第 26（事实是「每周跑步三次…」，零字面重叠）——这正是向量路存在的理由。
- `model_quantized.onnx` 与 `model_int8.onnx` 体积接近（24.01 vs 23.90 MB），但前者 recall@1 更高（0.95 vs 0.85）且本机更快（见下），选前者。

### 延迟与体积（本机 CPU，非真机）

| 指标 | model_quantized | model_int8 |
|---|---|---|
| 模型文件 | 24.01 MB | 23.90 MB |
| 向量维度 | 512 | 512 |
| Session 加载 | 0.08 s | 0.08 s |
| 单条推理中位（batch=1，单线程，含分词，n=56，两轮复跑） | 2.21 / 2.24 ms | 3.06 / 2.90 ms |
| 单条 p95（同上） | 2.79 / 2.77 ms | 3.84 / 3.80 ms |
| 36 条整批（batch=36，单线程） | 104–114 ms（约 3 ms/条） | 175–179 ms（约 5 ms/条） |

- 默认多线程在本机共享 CPU 上抖动很大（单条中位约 2.0 ms 但 p95 冲到 4–63 ms、整批 200–375 ms 不等），单线程反而稳定；上表取单线程数。手机上线程数按真机调（大核 2–4 线程通常够）。
- Node + onnxruntime-web WASM 单线程：单条中位 87.2 ms（n=20）——只证明 JS 运行时能跑同一模型文件，**不代表手机原生延迟**（WASM 本就比原生慢一个量级，且本机是共享 CPU）。Node 与 Python 两路余弦对账接近但不完全一致（如「住址事实 vs 住哪查询」0.611 vs 0.618），系量化算子在 WASM 与 x86 原生内核的数值差异，不影响排序结论。
- 推算（量级参考，非实测）：千条记忆批量 embedding 按单线程约 3 ms/条 ≈ 3 s 本机量级；手机 SoC 单核通常弱于服务器核，预估仍在十秒内，适合首次导入/后台重建索引时跑，增量写入单条无感。

## 候选对比（HuggingFace 元数据核实，2026-12-21）

除 bge-small-zh 外其余候选未下载实测，体积/维度/语言/许可来自 HF API（`api/models/<repo>?blobs=true`）与各仓 config/README。

| 候选 | 最小可用量化 ONNX | 维度 | 层数/词表 | 中文 | 上下文 | 许可 | 备注 |
|---|---|---|---|---|---|---|---|
| **bge-small-zh-v1.5**（BAAI / Xenova ONNX） | **24.01 MB**（quantized）+ vocab 0.11 MB | 512 | 4 层 / 21128 | 中文专用 | 512 | MIT | CLS pooling；查询需指令前缀；英文弱 |
| multilingual-e5-small（intfloat / Xenova ONNX） | 118.3 MB（quantized）+ tokenizer.json 17.1 MB ≈ 135 MB | 384 | 12 层 / 250037 | 100 语言含中文 | 512 | MIT | mean pooling；需 `query:`/`passage:` 前缀；词表巨大是体积主因 |
| EmbeddingGemma-300M（google / onnx-community） | 175.4 MB（q4f16 外部数据）+ tokenizer 约 4.7–20.3 MB ≈ 180–196 MB | 768（MRL 可截 512/256/128） | 24 层 / 262144 | 100+ 语言 | 2048 | Gemma 许可（官方仓 gated=manual） | 质量上限更高，但体积 7 倍+、许可非 OSI、官方仓需申请 |
| Qwen3-Embedding-0.6B（Qwen / onnx-community） | 567.5 MB（q4f16）；int8/quantized 613.5 MB | 1024（MRL 32–1024） | 28 层 / 151669 | 100+ 语言，中文强 | 32768 | Apache-2.0 | last-token pooling；量化后仍半 GB 级，不适合预装 |

选型理由：

1. **体积决定预装可行性**。24 MB 可以直接打进 APK（或首启下载也无感）；135 MB 起就要认真考虑包体与下载转化，567 MB 直接出局。个人记忆场景中文为主，bge-small-zh 的中文专用小词表（21128）正是它小的根本原因，多语言词表（25 万/26 万）对中文用户是纯浪费。
2. **效果在本场景够用且已实测**。recall@5 满分、recall@1 0.95；更大模型在公开榜单（C-MTEB 等）确实更强，但个人记忆是短句事实 + 口语查询，差距会被 top-5 喂 LLM + BM25 混合抹平大半。为未实测的榜单差距付 5–24 倍体积，不划算。
3. **推理成本最低**。4 层 BERT vs 12/24/28 层，单条 2.2 ms 本机量级，手机上耗电与发热都可忽略；长上下文（2048/32768）对单条记忆事实（几十字）用不上。
4. **许可与集成最干净**。MIT、无 gated、ONNX 文件单文件自包含（无外部 `.onnx_data`）、WordPiece 分词可自写（本报告脚本已验证），ORT Mobile 直接加载。
5. 代价明说：英文/多语言弱（用户英文内容多时召回会降）、512 上下文上限（长文档要切块，本来记忆事实也该切块存）、俚语口语偶有失手（见失败例）。这些都可由混合检索 + top-k 兜底，或将来可选下载 EmbeddingGemma 包升级。

## 未验项（明说）

- **真机延迟/耗电未验**：以上延迟全部是本机 VM 共享 CPU 数据，只供量级参考。OnePlus 16 真机需实测：单条延迟、千条批量、冷启动加载、连续推理发热/耗电、ORT Mobile（NNAPI/XNNPACK EP）与纯 CPU EP 对比。
- 与主机 bge-m3 的 recall 差距未测（方案验收标准第 2 条）：需用同一真实记忆集在主机侧跑 bge-m3 对比。
- 测试集是构造的 36/20 小样本，非真实记忆导出；真实分布（更长事实、时间/人物实体、近义重复事实）下需复测。
- 其余三个候选只核了元数据，未下载跑同一测试集；若将来考虑可选下载包，再补 EmbeddingGemma q4f16 的同集实测。
- `onnxruntime-node` 原生版在本次环境下载失败（连接重置），Node 侧以 WASM 版验证；若 App 走 Capacitor + 原生插件，此项不阻塞。

## 复现命令

```bash
cd ~/workspace/projects/super-agent-mobile

# 1. 下载模型(models/ 已在 .gitignore,不进 git)
mkdir -p models/bge-small-zh-v1.5/onnx
base=https://huggingface.co/Xenova/bge-small-zh-v1.5/resolve/main
curl -L -o models/bge-small-zh-v1.5/onnx/model_quantized.onnx $base/onnx/model_quantized.onnx
curl -L -o models/bge-small-zh-v1.5/onnx/model_int8.onnx      $base/onnx/model_int8.onnx
curl -L -o models/bge-small-zh-v1.5/vocab.txt                  $base/vocab.txt
curl -L -o models/bge-small-zh-v1.5/config.json                $base/config.json

# 2. 原生推理实测(recall + 基线 + 延迟,JSON 输出)
python3 -m venv /tmp/emb-venv
/tmp/emb-venv/bin/pip install onnxruntime numpy
/tmp/emb-venv/bin/python scripts/embedding-bench.py --threads 1 \
  --model models/bge-small-zh-v1.5/onnx/model_quantized.onnx \
  --vocab models/bge-small-zh-v1.5/vocab.txt

# 3. Node 真推理验证(WASM)
mkdir -p /tmp/emb-node && cd /tmp/emb-node && npm init -y && npm i onnxruntime-web && cd -
ORT_WEB_PATH=/tmp/emb-node/node_modules/onnxruntime-web/dist/ort.all.min.mjs \
  node scripts/embedding-node-check.mjs
```

脚本：`scripts/embedding-bench.py`（测试集、BM25/哈希基线、延迟统计都在里面）、`scripts/embedding-node-check.mjs`（Node WASM 推理 + 余弦对账）。

## 附：测试集（36 事实 / 20 查询）

事实（下标:内容）：

0 我住在上海嘉定安亭，每天骑电瓶车上班，通勤大概四公里。｜1 我的伴侣叫小敏，她对猫毛过敏，家里打扫要勤一点。｜2 我自己对花生过敏，吃东西之前要看配料表。｜3 家里养了一只橘猫，名字叫年糕，特别爱睡在键盘上。｜4 我开的是一辆纯电小车，平时在小区地库充电。｜5 我在一家智能驾驶公司做仿真平台研发，主要写 C++。｜6 我手头的主力项目是一个自研的 Agent 系统，带长期记忆功能。｜7 我的英语比较弱，看英文文档要借助翻译工具。｜8 我计划明年报考电子信息方向的研究生，边工作边备考。｜9 我的老家在河南，爸妈还住在县城里。｜10 我每天早上要喝一杯美式咖啡，不加糖不加奶。｜11 我习惯凌晨一点左右睡觉，早上八点起床。｜12 我每周跑步三次，每次五公里，在小区旁边的公园跑。｜13 我的手机是一加的，屏幕大，充电很快。｜14 家里的路由器放在客厅电视柜上，卧室信号有点弱。｜15 我家电脑的显卡是 AMD 的，没有英伟达显卡，跑不了 CUDA。｜16 我写代码用 VS Code，字体调得比较大，护眼。｜17 我喜欢听周杰伦的老歌，写代码的时候当背景音乐。｜18 我不吃香菜，点外卖的时候都要备注去掉。｜19 我的生日是三月十五号，身份证上也是这一天。｜20 我每半年去洗一次牙，上次洗牙是今年六月份。｜21 我租的房子月租三千五，房东人不错，不怎么涨租。｜22 我打算过两年搬去重庆，在那边买房定居。｜23 我最近在看《三体》，刚看到第二部黑暗森林。｜24 我最喜欢的电影是《肖申克的救赎》，看了不下五遍。｜25 我的主力编程语言是 C++，最近也在学 Rust。｜26 我用的键盘是机械键盘，青轴，打字声音比较大。｜27 我的显示器是 27 寸 4K 的，放在书桌正中间。｜28 我的重要文件都备份在移动硬盘和云盘里，双份保险。｜29 我的左膝盖受过伤，阴雨天会隐隐作痛，不能跑马拉松。｜30 我的鞋码是 42 码，买鞋基本不用试。｜31 我穿衣服一般穿 L 码，冬天外套会买大一号。｜32 我的直属领导姓王，每周一下午开项目例会。｜33 公司食堂的红烧肉很好吃，我每周至少吃两次。｜34 我晕车，坐长途大巴要提前吃晕车药。｜35 我的血型是 O 型，献过两次血。

查询（→目标事实下标，bge+指令版名次）：

我住哪儿来着，上班怎么去的？→0（第1）｜小敏对什么东西过敏？→1（第1）｜我吃东西有什么忌口，过敏那种？→2（第1）｜我家那只猫叫啥名，什么颜色的？→3（第1）｜我的车是烧油的还是用电的，在哪充电？→4（第1）｜我是干哪一行的，平时写什么代码？→5（第1）｜我自己在搞的那个带记忆的项目是干嘛的？→6（第1）｜我哪门外语最拉胯？→7（第2）｜我明年有什么升学打算？→8（第1）｜我老家是哪的，爸妈在哪住？→9（第1）｜我早上起来必喝什么？→10（第1）｜我一般几点睡几点起？→11（第1）｜我平时怎么锻炼身体？→12（第1）｜我用的啥牌子手机？→13（第1）｜家里无线网哪个房间信号不好？→14（第1）｜我家显卡是哪家的，能跑 CUDA 吗？→15（第1）｜我打算以后去哪个城市定居买房？→22（第1）｜我最近在读什么小说？→23（第1）｜我膝盖有什么老毛病？→29（第1）｜我穿多大码的鞋？→30（第1）
