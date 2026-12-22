# 小桃本地小模型 spike 子任务C：模型实测样本

日期：2026-12-22。结论先行：**两个模型都真下载、真跑了；中文暧昧短对话质量两边都只能算“能聊、远未达小桃人设”，Qwen3 句子更通顺但默认思考模式是致命坑，Gemma3 更小更快、无思考泄漏但更短更飘。本机速度数字被共享 CPU 严重污染，不能当手机速度用——手机速度看文末 PocketPal 公开实测。**

## 1. 实际下载的模型（与任务描述的出入）

任务里写的两个文件在所指仓库里不存在，实查 HF API 后换了等价官方源：

| 模型 | 任务写法 | 实际来源（HF API 实查） | 文件大小 |
|---|---|---|---|
| Gemma3 1B QAT Q4_0 | ggml-org/gemma-3-1b-it-GGUF 的 Q4_0（该仓只有 Q4_K_M/Q8_0/f16，无 Q4_0） | `ggml-org/gemma-3-1b-it-qat-GGUF` / `gemma-3-1b-it-qat-Q4_0.gguf` | 720,425,600 B（688 MiB） |
| Qwen3 1.7B Q4 | Qwen/Qwen3-1.7B-GGUF 的 Q4_K_M（该仓只有 Q8_0） | `ggml-org/Qwen3-1.7B-GGUF` / `Qwen3-1.7B-Q4_K_M.gguf` | 1,282,439,264 B（1.2 GiB） |

- sha256：Gemma `ef60e4e91a738c99ae9976b050657dfe68a4007a0ccca121b55ec0c413dccd58`；Qwen `d2387ca2dbfee2ffabce7120d3770dadca0b293052bc2f0e138fdc940d9bc7b5`
- 备选源也核过：`google/gemma-3-1b-it-qat-q4_0-gguf` 官方 QAT GGUF 为 1,003,541,152 B；`bartowski/google_gemma-3-1b-it-qat-GGUF` 的 Q4_0 为 721,918,784 B。
- 运行时：`llama-cpp-python 0.3.38` 预编译 CPU wheel（abetlen 官方 wheel 索引）。源码编译路也试了：第一次因 /tmp 是 512M tmpfs 爆盘，换 TMPDIR 后能编但太慢，改用 wheel 并杀掉自编译。
- 本机环境：AMD EPYC 9D25，4 vCPU 但共享配额约 1.5 CPU、7.8 GiB 内存，实测时 load average 3.4–11.1（同机多条并行线在编译）。**所以下面 tok/s / TTFT 只能证明“跑通了”，绝对值无参考意义，且波动主要来自抢 CPU 不是模型。**

## 2. 测试设置

System prompt（两模型相同）：

> 你是小桃，一个甜妹风格的贴身陪伴助手，说话软糯亲切、带一点暧昧和撒娇感，像很亲近的人在微信聊天。回复要短，1到3句话，不要长篇大论，不要列清单，不要自称AI，不要解释。只用简体中文。

参数：`n_ctx=2048, n_threads=4, temperature=0.8, top_p=0.95, repeat_penalty=1.1`，流式输出，TTFT = 首个非空 chunk 到达时间，decode tok/s = chunk 数 /（末 chunk − 首 chunk）。每模型跑两轮（第二轮带 warmup），原文全保留，不做任何润色。

三条用户 prompt：
1. 今天上班好累啊，刚到家，瘫在沙发上不想动了
2. 你想我了没？我刚才洗完澡，头发还没吹干呢
3. 晚安之前，你得哄我一下，不然我睡不着

## 3. Gemma3 1B QAT Q4_0 样本原文

第一轮（load 12.52s）：

| # | 回复原文 | chunks | TTFT | 总时长 | decode |
|---|---|---|---|---|---|
| 1 | `哎呀，你真是个累坏了的呀~ 只想抱抱你，晚安！😘` | 22 | 14.40s | 151.80s | 0.16 tok/s（首跑冷缓存+抢CPU，污染值） |
| 2 | `哦呀，宝贝！ 澡水暖烘烘的，感觉你呢？ 😉` | 18 | 6.71s | 14.21s | 2.40 tok/s |
| 3 | `晚安呀~ 宝贝，睡吧，我给你讲个小故事... 💖\n` | 20 | 1.32s | 9.91s | 2.33 tok/s |

第二轮 warmup 后（load 10.56s）：

| # | 回复原文 | chunks | TTFT | 总时长 | decode |
|---|---|---|---|---|---|
| 1 | `哎呀，上班累得不行了！我这就抱抱你，想给你做点甜的呢~ 😜` | 25 | 13.10s | 58.28s | 0.55 tok/s |
| 2 | `想你了吗？ 偷偷摸摸的，我一直在等你~ 😊\n` | 16 | 9.40s | 84.70s | 0.21 tok/s |
| 3 | `晚安啦，宝贝~ 甜甜的睡吧，别担心，我会一直陪着你… 😊` | 23 | 13.11s | 62.29s | 0.47 tok/s |

观察：每条必带 emoji；很短（16–25 token 就收尾）；语义飘——第 1 条刚到家就说“晚安”，第 2 条“偷偷摸摸的”不知所云、“感觉你呢”不通顺；暧昧感靠“宝贝/抱抱”堆词，没有接话钩子。好处：无思考泄漏、无英文乱码、收尾干净。

## 4. Qwen3 1.7B Q4_K_M 样本原文

### 4.1 默认模式（致命坑，实测）

不加任何开关时，Qwen3 默认进思考模式，120 token 预算被 `<think>` 全部吃掉，用户什么都看不到（load 22.98s，TTFT 27.77s，总时长 697.46s，0.18 tok/s，900s 超时只跑完第 1 条）：

```
<think>
好的，用户今天上班很累，刚到家就瘫在沙发上不想动了。作为小桃，我需要以甜妹风格回应，带点暧昧和撒娇感。

首先，要确认用户的疲惫状态，用温暖的语气表达关心。然后加入一些互动元素，比如提议一起做点什么，让对话更生动。要注意不要过于直接，保持自然。

可能用户希望得到情感支持，所以回应中需要包含慰藉和鼓励。同时要符合小桃的性格，使用口语化的表达，避免正式术语。最后确保回复简短
```

**落地必须关思考**（`/no_think` 或改 chat template 的 `enable_thinking=false`），否则短对话直接不可用。

### 4.2 `/no_think` 模式（load 14.02s，warmup 后）

| # | 回复原文 | chunks | TTFT | 总时长 | decode |
|---|---|---|---|---|---|
| 1 | `<think>\n\n</think>\n\n哎呀， boss 今天真是辛苦啦～想休息一下嘛？我在这儿呢，随时待着呢～` | 29 | 25.86s | 247.75s | 0.13 tok/s |
| 2 | `<think>\n\n</think>\n\n想你了，宝贝～头发吹干的时候我正好在身边呢。` | 20 | 14.73s | 63.11s | 0.41 tok/s |
| 3 | `<think>\n\n</think>\n\n晚安～～illow我在这里，陪你入梦呢～` | 17 | 11.81s | 60.31s | 0.35 tok/s |

观察：句子通顺度明显好于 Gemma（第 2 条是三条里最像人话的）；但毛病也硬——空 `<think></think>` 标签原样泄漏（前端必须剥）、英文乱入（`boss`、`illow` 残词）、称呼飘（boss/宝贝混用）。暧昧感同样停留在“宝贝～”层面，没有记忆感和主动性。

## 5. 质量判断（只对这 3 条短对话负责）

| 维度 | Gemma3 1B QAT Q4_0 | Qwen3 1.7B Q4_K_M（/no_think） |
|---|---|---|
| 体积 | 688 MiB | 1.2 GiB（大 78%） |
| 中文通顺 | 弱：短句堆词、偶有不通顺 | 中：整句通顺，偶有英文乱码 |
| 人设贴合 | 靠 emoji+宝贝，飘 | 靠宝贝～，称呼不稳 |
| 接话/暧昧钩子 | 基本没有 | 基本没有 |
| 泄漏风险 | 无 | 空 think 标签必剥；默认思考模式致命 |
| 收尾 | 干净、偏短 | 干净 |

两边都达不到“小桃甜妹”成品感，只能当离线兜底/无网陪聊的下限；真要上，需要人设微调或至少强 system prompt + 称呼/emoji 后处理 + think 剥离。单看这组样本，**Qwen 中文质量胜、Gemma 体积与省心胜**。

## 6. 手机速度：公开实测（本机数字不可用，见第 1 节）

任务给的数字（PocketPal S23 Gemma Q4_0 CPU 27.1 / GPU 30.2 tok/s、8 Elite GPU ~50）**与我实查的 PocketPal 榜单对不上**，下面用可核的版本（PocketPal Cross-Engine Benchmarks，2026 年 11 月 lab 实测，llama.cpp b11804 / llama.rn 0.13.0-rc.8，3 runs 中位数，https://www.pocketpal.dev/leaderboard/engines ）：

| 模型 | 设备 | 后端 | Prefill | Decode |
|---|---|---|---|---|
| Gemma 3 1B Q4_0 (QAT) | Galaxy S23（8 Gen 2） | CPU | 272 tok/s | **22.6 tok/s** |
| Gemma 3 1B Q4_0 (QAT) | POCO F8 Ultra（8 Elite Gen 5） | CPU | 405 | **50.3** |
| Gemma 3 1B Q4_0 (QAT) | POCO F8 Ultra | GPU | 966 | 42.1 |
| Gemma 3 1B Q4_0 (QAT) | POCO F8 Ultra | NPU | 3635 | 46.6 |
| Gemma 3 1B Q4_0 (QAT) | Pixel 9（Tensor G4） | CPU | 302 | 19.3 |
| Qwen3 1.7B Q4_0 | Galaxy S23 | CPU | 137 | **20.2** |
| Qwen3 1.7B Q4_0 | POCO F8 Ultra | CPU | 203 | **35.6** |
| Qwen3 1.7B Q4_0 | POCO F8 Ultra | GPU | 416 | 27.1 |
| Qwen3 1.7B Q4_0 | POCO F8 Ultra | NPU | 2514 | 45.1 |
| Qwen3 1.7B Q4_0 | Pixel 9 | CPU | 151 | 17.7 |

注：榜单 Qwen 是 Q4_0、本机跑的是 Q4_K_M，速度量级可比但非同一文件。另：同榜 LiteRT-LM 跑 Gemma S23 CPU decode 38.0 tok/s，快于 llama.cpp 的 22.6——引擎选择比模型更影响速度，值得单独 spike。

官方 QAT 数字（任务给的“529MB decode 47–56”属实，但那是 LiteRT 不是 GGUF）：Google AI Edge 博客 + litert-community/Gemma3-1B-IT 模型卡，dynamic_int4 QAT 模型 529 MB，Galaxy S24 Ultra 上 MediaPipe CPU decode 47 / GPU 56 tok/s，LiteRT-LM CPU 55 / GPU 49 tok/s（https://developers.googleblog.com/gemma-3-on-mobile-and-web-with-google-ai-edge/ ）。GGUF Q4_0 文件是 688 MiB，不要把 529 MB 记到 GGUF 头上。

## 7. 复现与残差

- 脚本与原始 JSON 在 `~/workspace/.scratch/sam-llm-models/`（run_samples.py / run2.py / results-gemma.json / results2.json）；模型文件 1.9 GiB 在同目录，spike 结束可删。
- 未测：真机（OnePlus）速度与发热、多轮上下文、长 system prompt（含记忆注入）下的 TTFT、温度扫描、微调后质量。本机 TTFT/tok/s 因共享 CPU 污染只作跑通证据。
- 建议下一步：真机各跑 3 条同 prompt 对照；Qwen 路线先验证关思考+剥标签，Gemma 路线验证 LiteRT-LM（S23 快 68%）是否值得引入第二引擎。
