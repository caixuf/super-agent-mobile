# 记忆吸收 P0 · 召回质变

吸收 super-agent `hybrid_recall / synapse / plasticity / memory_temporal` 纯逻辑移植 JS 本地。

## 落地
- `src/modules/synapse.js`：ACT-R base-level activation（hits/last_recalled/created 近似）、plasticity 权重账本（成功强化/失败抑制、步长 0.08 封顶防刷）、共激活边（计数上限 20、边数上限 32 防悬空边膨胀）。
- `src/modules/recall.js`：RRF 倒数秩融合（cos/keyword/synapse 三通道，K=60，绝对相关性锚保阈值语义）、赫布 1-hop 扩散（种子 top5 沿共激活边加成；强边 ≥0.5 的零相关性 eligible 邻居以扩散分入选，封顶种子分一半）、双时态 `temporalScore`（valid 窗口临过期降权、event_time 与 recorded 分离）。
- `src/memory.js`：召回后 `reinforceCoactivation` 共激活强化接线。
- parts 可解释分量扩展：cos/keyword/confidence/recency/synapse/temporal/rrf/hebbian。

## 治理硬线（全带）
candidate 不进召回（资格闸 status=active，扩散通道同样过闸）；unverified 不 supersede（本波不触 supersede 路径，治理层原口径不变）；墓碑防复活（superseded/expired 高 synapse 零召回、candidate 不强化）；secret/harmful-suspect 零召回不变。

## 量化基准
`node scripts/recall-bench.mjs`（6 查询/24 事实，含共激活联想目标）：recall@5 旧公式 0.583 → P0 1.000，MRR 1.0 → 1.0。合成集，明说非真机语料。

## 证据边界
落地前对最新版后端复核 dream 门禁差异：家里 SSH 本轮被系统拦截（Operation not permitted），1cf034f0 未能直核；本波不吸收 dream/consolidate，门禁按吸收报告硬线全带，P3 前须补核。
