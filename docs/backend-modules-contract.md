# super-agent-mobile 后端模块契约（冻结版 v1，2026-12-21）

> 背景：用户 2026-12-21 15:09 组织变更「前端拆分组件，后端拆分为模块，全速并行」。
> 目标：后端架构与状态机 + 可靠性与安全双席 ≥9.5（实现者不自评）。
> 本文档是**并行派单的唯一契约**：模块边界、文件落点、API 签名、错误码、状态机、
> 依赖图、独立测试与验收、评分维度。契约变更须协调者批准并升版本号，模块线不得私改跨模块签名。

## 0. 现状审计基线（9f2f00f，2026-12-21 实测）

| 面 | 现状 | 病灶 |
|---|---|---|
| 存储 | `localStorage['sa_mem_v1']` 单 JSON 明文，`load()` 解析失败**静默返回空库** | 明文、无备份槽、损坏=全丢且不报错、无容量上限（WebView localStorage ~5MB，512 维 vec JSON ~3.6KB/条 → 约 1200 条爆仓）、无完整性校验 |
| 治理 | 只有 active/candidate 两态 + approve/forget；无 confidence 字段 | 家里 dream 放大器病灶全具备：同簇重复可无限 active（audit-20261221：秘书簇 10 份、视觉簇 10 份）、抽取无 conf 标定（家里 dream 0.9，建议 ≤0.6）、状态碎片无 valid_until、冲突无裁决、secret-like 可进召回注入 LLM |
| 召回 | 0.55·cos + 0.45·关键词，阈值 0.08 | 同簇可占满 top-k（audit Q3/Q5/Q6 top5 全同簇）；vec 维度不一致时 recall 内**全量重嵌**（卡顿）；hits 不回写 |
| embedding | ORT Web WASM（wasm 14.8MB，gzip 3.8MB）+ bge-small-zh 量化 24MB，numThreads=1 | 无缓存、无批量、加载失败只记 error 字符串、无延迟统计；模型失败降级哈希但**新旧 vec 混存**靠维度区分（256 vs 512），同维不同模型无法区分 |
| BYOK | key 明文存 localStorage；chatStream 无超时/重试/分类，错误只有 `模型 API 返回 ${status}` | key 明文、流式中断丢已生成内容、无 idle 超时、抽取失败静默 `[]` 不可观测 |
| 同步 | api.js 两个裸 fetch（tasks/recall），token 明文 localStorage | 无超时、无离线队列、墓碑只存 `{id,text,at}`（明文留存被忘内容！）、无版本裁决、无合并逻辑；主机无记忆同步端点（契约待主机侧实现） |
| 原生层 | MainActivity 裸 BridgeActivity；`allowBackup=true` | 记忆+key 可被云备份带走；无 Keystore、无原生插件 |
| 测试 | scripts/test-memory.mjs（哈希嵌入口径）、test-byok.mjs（本地 mock） | 无治理/迁移/墓碑/错误路径/合并测试；smoke 只查文件存在 |

量化锚点（本机实测）：APK 25,285,976 B；模型 24,010,842 B（gzip 16.3MB）；
ORT WASM 14,848,852 B（gzip 3.8MB）；onnxruntime-android AAR 27,867,924 B（全 ABI，Maven Central HEAD 实测）；
sqlcipher-android AAR 6,296,485 B（全 ABI）；工具链离线 Maven 约束见 `docs/apk-build.md`
（Java socket 被沙盒拦，依赖须 curl 预取进 `~/workspace/toolchain/maven-local`）。

## 1. 模块清单与文件落点

```
src/modules/
  storage.js      # M1 存储：SQLite(原生加密)/localStorage(浏览器) 双后端、迁移、备份、完整性、容量
  embedding.js    # M2 embedding：ORT WASM 推理、缓存、批量、诚实降级、延迟统计
  recall.js       # M3 混合检索排序：打分、簇上限、阈值、懒重嵌
  governance.js   # M4 治理：candidate 转正、confidence 标定、去重/supersede、冲突、过期、有害自检、图谱边
  extraction.js   # M5 抽取：规则层 + LLM 抽取、去重、质量闸门
  llm.js          # M6 BYOK：配置、流式、错误分类、重试、中断恢复
  sync.js         # M7 可选同步：鉴权、离线队列、墓碑传播、版本裁决合并
  security.js     # M8 安全：Keystore 桥、脱敏、secret 检测、URL 校验
  errors.js       # 共享：错误码枚举 + SaError（唯一跨模块共享文件，改动须协调者批）
src/memory.js     # 门面（facade）：保持现有导出签名，内部组装 M1+M3+M4，对前端零破坏
src/llm.js        # 门面：re-export M6（签名兼容）
src/api.js        # 门面：re-export M7（签名兼容）
src/embed.js      # 门面：re-export M2（签名兼容）
android/app/src/main/java/top/caixuf/superagent/
  MainActivity.java        # 注册原生插件（仅此文件 + Manifest 归 M8 线，其余模块不碰）
  SecureStorePlugin.java   # M1+M8 原生：SQLite + AES-256-GCM + Android Keystore
tests/
  storage.test.mjs  embedding.test.mjs  recall.test.mjs  governance.test.mjs
  extraction.test.mjs  llm.test.mjs  sync.test.mjs  security.test.mjs  facade.test.mjs
```

并行纪律：每条模块线只改自己模块文件 + 自己 tests 文件；门面文件（memory/llm/api/embed.js）
由协调者指定一条线（建议 M4 线，治理是组装核心）统一改；`errors.js` 先行冻结。
前端线并行改 index.html/style.css/app.js，后端任何线不碰。

## 2. 共享数据模型（冻结）

```js
// MemoryItem
{
  id: string,            // 'm' + base36 时间 + 随机，跨设备唯一（origin 前缀见 sync）
  text: string,          // ≤2000 字，超长截断并 flag 'truncated'
  kind: 'fact'|'preference'|'relation'|'state'|'rule',
  source: string,        // 'manual'|'chat-rule'|'llm-extract'|'dream'|'import'|'sync'|'test'（旧中文 source 迁移映射，见 M1）
  status: 'candidate'|'active'|'superseded'|'expired',   // forgotten 不落 item，只留墓碑
  confidence: number,    // 0..1，标定规则见 M4，禁止通胀
  verified: boolean,     // 用户面板确认或手动录入 = true
  cluster: string|null,  // 主题簇键（M4 提取），召回簇上限与去重用
  created: number, updated: number,        // ms epoch
  valid_from: number, valid_until: number|null,
  supersedes: string|null, superseded_by: string|null,
  conflict_with: string[],                 // 未裁决冲突对端 id
  evidence: number,      // 独立佐证次数（自动转正用）
  evidence_days: string[],                 // 佐证日期集（'YYYY-MM-DD'，去重）
  hits: number, last_recalled: number|null,
  vec: { model: string, dim: number, q: 'i8', d: string } | null,  // int8 量化 base64，512 维 ≈683 字符（旧 JSON 数组 ~3.6KB）
  flags: string[],       // 'secret-like'|'absolute-rule'|'state-fragment'|'truncated'|'harmful-suspect'
  history: [{ text, at, by }],             // correct() 留痕，上限 5
  version: number,       // Lamport 逻辑时钟，sync 裁决用
  origin: string,        // device_id
  hash: string,          // cyrb53(text+id) 完整性/墓碑比对（非密码学，明说）
}
// Tombstone —— 禁止存明文 text（旧版存了，迁移时抹除）
{ id, hash, at, version, origin }
// Edge（图谱）
{ from, to, rel: 'supersedes'|'conflicts'|'same-cluster'|'related', created }
// DB 信封
{ schema: 2, device_id, lamport, items: [], tombstones: [], edges: [],
  audit: [{ at, op, id, detail }],          // 治理审计，上限 200 滚动
  meta: { created_at, migrated_from, last_govern_at } }
```

## 3. 错误码（errors.js 冻结）

```js
export class SaError extends Error { constructor(code, message, {retryable=false, cause, partial}={}) }
export const ERR = {
  STORAGE_CORRUPT:'storage/corrupt', STORAGE_QUOTA:'storage/quota',
  STORAGE_UNAVAILABLE:'storage/unavailable', MIGRATION_FAILED:'storage/migration-failed',
  IMPORT_INVALID:'storage/import-invalid',
  EMBED_LOAD_FAILED:'embed/load-failed', EMBED_INFER_FAILED:'embed/infer-failed',
  LLM_NOT_CONFIGURED:'llm/not-configured', LLM_AUTH:'llm/auth',          // 401/403
  LLM_RATE_LIMIT:'llm/rate-limit',                                       // 429，带 retryAfterMs
  LLM_SERVER:'llm/server',                                               // 5xx
  LLM_NETWORK:'llm/network', LLM_TIMEOUT:'llm/timeout', LLM_ABORTED:'llm/aborted',
  LLM_BAD_RESPONSE:'llm/bad-response', LLM_STREAM_BROKEN:'llm/stream-broken', // 带 partial
  SYNC_NOT_CONFIGURED:'sync/not-configured', SYNC_AUTH:'sync/auth',
  SYNC_OFFLINE:'sync/offline', SYNC_CONFLICT:'sync/conflict', SYNC_SERVER:'sync/server',
  GOV_REJECTED:'gov/rejected', SEC_INSECURE_URL:'security/insecure-url',
};
```
原则：错误显式、分类、可观测；禁止静默吞错返回空（旧 load()/extractByLLM 的病）。
降级允许，但必须在 state/stats 里明说降级原因。

## 4. 各模块契约

### M1 storage —— 存储与迁移
落点 `src/modules/storage.js` + 原生 `SecureStorePlugin.java`（与 M8 共写，M1 主责 Java 存储部分）。
- 后端选择：Capacitor 原生插件在场 → SQLite + 字段级 AES-256-GCM（Keystore 托管密钥）；
  浏览器/无插件 → localStorage（明说 `backend:'localstorage-plain'`，不假装加密）。
  取舍依据：SQLCipher AAR 6.3MB 全 ABI、离线预取成本高；本应用为单信封 JSON + KV，
  整包加密与页级加密的保密等价，残差仅 DB 元数据（行数/大小/时间戳）可见——写进 notes，不许含糊。
- API：
  ```js
  export const storage = {
    backend: 'sqlite-aesgcm-keystore'|'localstorage-plain'|'memory-test',
    ready: Promise<void>,                       // 原生水合完成；此前读走同步缓存
    get(key): string|null,                      // 同步读缓存（前端签名兼容的根基）
    set(key, value): Promise<void>,             // 写缓存 + 原生 write-through（防抖 300ms 合并）
    remove(key): Promise<void>,
    flush(): Promise<void>,                     // 强制落盘（切后台/测试用）
    stats(): { backend, bytes, keys, last_error: string|null },
  }
  export function loadDb(): DbEnvelope          // 校验 checksum；主槽坏→备份槽→v1 迁移→空库+显式 error 状态
  export function saveDb(db): void              // 双槽轮换（bak=上一版），quota 时触发 M4 prune 后重试一次，再失败抛 STORAGE_QUOTA
  export function exportBackup(db): string      // JSON + schema + checksum，不含 key/token
  export function importBackup(str, {mode:'merge'|'replace'}): {added, skipped, tombstoned}
  ```
- 迁移 v1→v2：`sa_mem_v1` items 补齐新字段（confidence 按 source 标定、vec 数组→int8 量化、
  中文 source 映射：手动→manual/聊天→chat-rule/自动抽取→llm-extract/test→test）；
  墓碑抹除明文 text 只留 hash；迁移前原样备份 `sa_mem_v1_backup`，迁移幂等，失败抛 MIGRATION_FAILED 且不毁原数据。
- 完整性：信封 checksum（cyrb53）+ item.hash；校验失败走备份槽并在 stats/audit 明说。
- 容量：items 上限 2000（active+candidate），信封软上限 4MB；超限由 M4 prune 策略回收（M1 只报 quota）。
- 原生插件契约（Java）：`get({key})→{value}`、`set({key,value})`、`remove({key})`、`info()→{backend,db_bytes}`；
  表 `kv(k TEXT PRIMARY KEY, v TEXT, updated INTEGER)`，v = base64(IV‖AES-GCM 密文)；
  Keystore alias `sa_store_key_v1`，密钥不可导出；解密失败（密钥失效/数据损坏）返回错误码不返回空串。
- 验收：迁移真数据样本（含墓碑明文抹除断言）、损坏主槽恢复、quota 注入、导出→导入往返、
  原生插件 APK 内存在且 JS 桥可达（真机加密落盘验证归设备线，标注未验直到真机证据）。

### M2 embedding —— 本地推理与降级
落点 `src/modules/embedding.js`（门面 embed.js 保持 `embedLocal/embedState/warmupEmbed` 签名）。
- API：
  ```js
  export const embedState = { ready, loading, error, backend:'ort-wasm'|'hash-fallback',
                              model:'bge-small-zh-v1.5-quantized'|'hash-256', dim,
                              calls, cache_hits, avg_ms, last_ms };
  export async function embedLocal(text, isQuery=false): Promise<number[]|null>  // 失败 null + state 明说
  export async function embedBatch(texts, isQuery=false): Promise<(number[]|null)[]>  // 去重+缓存+让出主线程
  export function hashEmbed(text): number[]       // 零模型兜底（自 memory.js 迁入）
  export function warmupEmbed(): Promise<boolean>
  export function quantizeVec(v): {model,dim,q:'i8',d} ; export function dequantizeVec(qv): number[]
  ```
- LRU 缓存 256 条（key=hash(text+isQuery)）；加载失败退避重试 1 次后定格降级（不无限重试烧电）；
  查询侧指令前缀、CLS pooling、L2 归一化口径不变（recall@1 0.95 实测口径，见 docs/embedding-selection.md）。
- 原生推理评估（本模块交付评估结论，不默认落地）：onnxruntime-android AAR 27.9MB 全 ABI，
  arm64-only 约 +7–9MB .so，替换 WASM gzip 3.8MB → APK 净增约 +4–6MB；
  收益为原生 SIMD/多线程延迟（真机未测，不许编数字）；成本为 Java tokenizer+session 桥、ABI 管理、离线预取。
  落地触发条件：真机 WASM 单条嵌入 p50 >150ms 或启动加载 >3s。未触发前优化 WASM 路径（缓存/批量/懒重嵌）。
- 验收：缓存命中率、批量等价单条、模型缺失时诚实降级且 state 可见、量化往返余弦误差 <0.01、
  Node 侧真模型召回回归（scripts/embedding-node-check.mjs 口径 recall@5 不降）。

### M3 recall —— 混合检索排序
落点 `src/modules/recall.js`，纯函数为主（可独立测，不碰存储）。
- API：
  ```js
  export function rankItems(items, query, queryVec, {limit=5, now=Date.now()}={}): ScoredItem[]
  // ScoredItem = item & { score, parts:{cos, keyword, confidence, recency} }
  export function keywordScore(q, text): number
  export function cosine(a,b): number
  ```
- 打分：`0.50·cos + 0.30·keyword + 0.10·confidence + 0.10·recency_decay`，阈值 0.08（调参须附回归数据）；
  只召回 status=active、未过期、非 secret-like；**同 cluster 上限 2 条进 top-k**（audit 同簇占满教训）；
  vec 模型不匹配条目只走 keyword 分并标记 `stale_vec:true`，由门面懒重嵌（每轮 recall 上限 20 条，防卡顿）。
- 验收：36 事实/20 查询金标准 recall@5 ≥ 现口径（哈希口径 ≥6/8、真模型 1.00）；
  同簇 10 条注入时 top5 同簇 ≤2；secret-like/过期/candidate/superseded 零召回；打分 parts 可解释。

### M4 governance —— 记忆治理（核心，防 dream 放大器）
落点 `src/modules/governance.js` + 门面 memory.js 组装。
- 状态机（冻结）：
  ```
  add ──trusted──▶ active ──supersede──▶ superseded ──prune(>90d)──▶ (删除,边清理)
    │                │  └─valid_until 到期─▶ expired ──prune(>30d)──▶ (删除)
    └──untrusted──▶ candidate ──approve(面板)──▶ active(verified,conf≥0.85)
                      │  ├─自动转正(佐证≥3 且 ≥2 天 且 conf≥0.6 且无冲突/无有害 flag)─▶ active(conf=0.7)
                      │  ├─45d 未确认─▶ expired
                      │  └─被 trusted 同簇新条取代─▶ superseded
    任意态 ──forget──▶ 墓碑（item 删除，边清理，墓碑永久保留 id+hash）
  ```
- 信任分级与 confidence 标定（引擎强制，调用方传什么都不许越级）：
  | source | 初始态 | conf 上限 |
  |---|---|---|
  | manual（用户手动/面板确认） | active, verified | 0.95 |
  | chat-rule（用户原话「记住/我喜欢」） | active | 0.85 |
  | import（备份导入，未确认） | candidate | 0.70 |
  | llm-extract / dream / sync-remote-dream | candidate（**永不直达 active**） | **0.60** |
  | 未知 source | candidate | 0.50 |
- API：
  ```js
  export function admit(db, draft, now): { item, action:'added'|'deduped'|'superseded-old'|'candidate'|'rejected', reason }
  export function approve(db, id, now): boolean
  export function forget(db, id, now): boolean          // 写墓碑、清边、audit
  export function correct(db, id, text, now): boolean   // 同 id、history 留痕、version++、conf→0.95、verified
  export function govern(db, now): { expired, promoted, pruned, dangling_edges_removed, flagged }
  export function harmfulScan(item): string[]           // 返回 flags
  export function clusterKey(text): string|null         // 「我的X是Y/我喜欢Y/X叫Y」等主题提取
  export function prune(db, {maxItems, maxBytes}): { removed }
  ```
- 去重/supersede：规范化文本全等 → 合并 evidence；近重复（cos≥0.92 或 bigram Jaccard≥0.85）→
  新 candidate 撞 active：丢弃新条、active evidence+1（**dream 同簇再蒸馏到此为止，不再攒副本**）；
  新 trusted 撞 active 同簇且内容不同 → 旧 superseded、新 active、写边；
  冲突检测（同 cluster 且否定词/反义/数值不同）：trusted 新条 supersede 旧条；
  candidate 新条只标 conflict_with 进面板裁决，**不自动覆盖 active**。
- 时效：文本含 今天/今晚/明天/这周 → valid_until 自动设定期末；state-fragment
  （PID/进程/当前模型/版本号 vX.Y）→ kind=state、candidate、valid_until=+7d、conf≤0.6。
- 有害自检：secret-like（sk-/api[_-]?key/密码/token 形态）→ flag + **永不进召回注入**；
  absolute-rule（必须/永远/不许/禁止/只能 + untrusted 来源）→ flag + conf≤0.5 + 禁自动转正；
  govern() 全量复扫，flag 变化写 audit。
- 图谱边：supersede/conflict/same-cluster 建边；govern 清理悬空边（端点不存在/已 prune），
  stats 暴露 edges/dangling（guanguan 悬空边 48.8% 教训，目标恒 0）。
- prune 顺序：expired → superseded>90d → candidate>45d → 低 conf×久未召回 active
  （verified/manual 永不自动 prune，超限时报错明说而非静默删用户确认记忆）。
- 验收：dream 放大器回归剧本——同簇 10 条 llm-extract 连续 admit 后 active 增量 =0、candidate ≤1；
  conf 越级注入（传 conf=1.0 的 dream）被钳到 0.6；冲突/过期/有害/悬空边/自动转正各有独立用例；
  audit 轨迹完整。

### M5 extraction —— 抽取
落点 `src/modules/extraction.js`（规则层自 memory.js 迁入，LLM 层调 M6）。
- API：
  ```js
  export function extractByRules(text): string[]                    // 签名兼容
  export async function extractByLLM(userText, assistantText): Promise<string[]>  // 签名兼容，失败 [] 但 lastError 可观测
  export async function extractDetailed(userText, assistantText): Promise<{text, confidence}[]>  // conf≤0.6
  export const extractionState = { last_error: SaError|null, last_count, dropped: {dup, too_long, secret, trivial} }
  ```
- 质量闸门：单批 ≤5 条、单条 ≤200 字、批内去重、与已有 active 近重复预过滤（调 M4 判据）、
  一次性闲聊/疑问句/助手自述不抽（prompt 约束 + 本地过滤双层）；secret-like 直接丢弃计数。
- 验收：mock LLM 返回脏 JSON/超长/重复/含 secret 时输出干净且 dropped 计数正确；规则层原用例不回归。

### M6 llm —— BYOK 接入
落点 `src/modules/llm.js`（门面保持 `llm/chatStream/extractByLLM` 签名，extractByLLM 转 M5）。
- API：
  ```js
  export const llm = { cfg, configured, storageBackend, ready: Promise<void>,
                       save(cfg): Promise<void>, clear(): Promise<void>, lastError }
  export async function chatStream(messages, onDelta, {signal, timeoutMs=60000, idleTimeoutMs=30000, retries=2}={}): Promise<string>
  export function classifyHttpError(status, headers): SaError
  ```
- key 存储：经 M8 安全区（原生 Keystore 加密 / 浏览器明说 plain）；localStorage 旧 key 迁移后**抹除**；
  cfg 同步读走内存缓存（前端 `llm.cfg.key` 掩码逻辑兼容），水合完成前 configured 以缓存为准。
- 流式：SSE 解析容忍 \r\n/多行 data/keepalive；首 delta 前 429/5xx/网络错误指数退避重试
  （尊重 Retry-After）；**首 delta 后中断不自动重发**（防重复生成），抛 LLM_STREAM_BROKEN 带 partial 供 UI 恢复；
  idle 超时与总超时分离；AbortSignal 透传。
- 日志脱敏：任何 console/error 不得含 key/token（M8 redact 兜底）；错误信息面向用户中文可读 + code 可查。
- mock 边界明说：真 key 不索要不硬编码；验收用本地 mock 服务覆盖 401/429/500/断网/超时/半截流。
- 验收：六类错误分类准确、重试次数与退避可测（注入时钟）、partial 恢复、key 不出现在任何日志/导出中。

### M7 sync —— 可选同步
落点 `src/modules/sync.js`（门面 api.js 保持 `sync/fetchHostTasks/fetchHostRecall` 签名）。
- 现状明说：主机**无记忆同步端点**（已核实端点见旧 api.js 头注）；本模块交付客户端契约 + 合并引擎 + 离线队列，
  主机端点 `POST /api/memories/sync` 为**提案契约**（写进 docs，标注待主机实现，不假装已通）。
- API：
  ```js
  export const sync = { cfg, configured, storageBackend, ready, save, clear, queueLength }
  export async function fetchHostTasks(): Promise<any>     // 超时 10s + 错误分类（签名兼容）
  export async function fetchHostRecall(q): Promise<any>
  export function enqueueOp(op): void                      // {type:'upsert'|'forget', item?/tombstone, version, at}
  export async function flushSync(): Promise<{sent, remaining, error}>  // 离线/失败留队，退避
  export function mergeRemote(db, payload, now): {added, updated, tombstoned, conflicts, skipped}
  ```
- 合并裁决（纯函数，独立可测）：同 id 比 version（Lamport），高者胜；同 version 比 updated，
  再比 origin 字典序（确定性）；墓碑 version ≥ item version → item 删除且**永不复活**
  （低 version upsert 到达直接 skipped）；remote candidate 不覆盖 local active；
  remote dream/llm 来源 conf 钳 ≤0.6 且强制 candidate（跨设备也不许放大）；
  冲突无法自动裁决 → conflict_with 标记进面板，不静默丢弃。
- 鉴权：Bearer token 经 M8 安全区；401 → SYNC_AUTH 且停队（不无限重试）；队列持久化（加密后端同 M1）。
- 验收：墓碑防复活、版本裁决确定性、离线队列断网留存/恢复发送、401 停队、remote 放大器注入被钳制。

### M8 security —— 安全区与脱敏
落点 `src/modules/security.js` + 原生插件 Keystore 部分 + AndroidManifest。
- API：
  ```js
  export const secureStore = { backend, ready, get(k), set(k,v), remove(k) }  // M1/M6/M7 共用桥
  export function redact(text): string              // sk-…/Bearer …/api_key=… 掩码
  export function isSecretLike(text): boolean
  export function validateEndpoint(url): {ok, warnings[]}   // https 要求；http 仅 localhost/局域网且 warning
  ```
- AndroidManifest：`allowBackup=false` + backup/dataExtraction rules 排除 db 与 shared_prefs；
  cleartext 仅 localhost（networkSecurityConfig），其余 http 端点在 JS 层 warning 明说。
- 验收：redact 覆盖常见形态、validateEndpoint 矩阵、Manifest 断言（脚本 grep）、
  全仓 grep 无硬编码 key/token、导出备份不含凭据。

## 5. 模块间依赖图（无环，箭头=依赖）

```
errors.js ◀── 全部模块
security(M8) ──▶ errors
storage(M1) ──▶ errors, security(桥)
embedding(M2) ──▶ errors
governance(M4) ──▶ errors, embedding(近重复判据的 vec 由调用方传入，M4 不直接调推理)
recall(M3) ──▶ errors            （纯函数，零 IO）
llm(M6) ──▶ errors, security, storage(配置落盘)
extraction(M5) ──▶ errors, llm, governance(判据复用)
sync(M7) ──▶ errors, security, storage(队列), governance(merge 规则)
门面 memory.js ──▶ storage, embedding, recall, governance
门面 llm.js/api.js/embed.js ──▶ 各自模块 re-export
```
并行派单建议波次：波1 errors+security+storage+embedding（地基）→ 波2 governance+recall+llm →
波3 extraction+sync+门面组装 → 波4 全量测试/APK/浏览器链路回归。
每波合并前跑该模块 tests + facade.test.mjs（签名兼容）。

## 6. 前端兼容面（冻结，不得破坏）

```js
import { memory, extractByRules, embedState } from './memory.js';
// memory.add(text,{kind,source,status}) / list(status) / recall(q,limit) /
// forget(id) / correct(id,text) / approve(id) / stats()→{active,candidate,tombstones,bytes,...可加字段}
import { warmupEmbed } from './embed.js';
import { llm, chatStream, extractByLLM } from './llm.js';   // llm.cfg/configured/save/clear
import { sync } from './api.js';                            // sync.cfg/configured/save/clear
```
旧中文 source（手动/聊天/自动抽取）门面层映射到新枚举；stats 只许加字段不许删改。
新增能力（exportBackup/importBackup/govern/mergeRemote 等）以新导出暴露，前端按需接。

## 7. 测试与验收总则

- 框架：Node 内置 `node --test tests/`（零依赖）；每模块独立 tests 文件，模块线自带用例，
  覆盖正常/边界/错误路径；量化回报：用例数、通过数、关键指标（recall@5、缓存命中、合并裁决表）。
- 回归基线：scripts/test-memory.mjs、test-byok.mjs 升级后全绿；浏览器真渲染链路
  （记住→面板→语义召回→reload 持久）不回归——本机无 Chromium，归协调者用云浏览器/设备线验，标注未验不冒充。
- 构建：`npm run build && npx cap sync android && ~/workspace/toolchain/build-apk-loop.sh`
  （docs/apk-build.md）；回报 APK 路径/字节数/与基线 25,285,976 B 的差值及构成。
- 缺陷账：各模块线把审计缺陷与修复写 `docs/backend-polish-notes.md` 对应章节（协调者汇总）。
- 诚实条款：真机延迟/耗电/Keystore 真落盘/真 key 聊天，未经真机证据一律标「未验」；
  mock 覆盖到哪写到哪；不自评 9.5。

## 8. 双席 9.5 评分维度（评审者用，实现者对照自检）

席一 · 架构与状态机：
| 维度 | 9.5 锚点 |
|---|---|
| 模块边界 | 依赖图无环、纯函数与 IO 分离、门面签名零破坏、跨模块只经契约 |
| 状态机完备 | candidate/active/superseded/expired/墓碑全转移有守卫与 audit，无非法态（如 dream 直达 active） |
| 治理有效性 | 放大器剧本 active 增量 0、conf 标定不可越级、冲突/过期/有害/悬空边恒清 |
| 数据模型 | schema 版本化、迁移幂等不毁数据、vec 量化与模型标记、Lamport 版本 |
| 可扩展 | 同步/原生推理/新抽取源接入不改既有模块签名 |

席二 · 可靠性与安全：
| 维度 | 9.5 锚点 |
|---|---|
| 存储可靠性 | 双槽备份+checksum、损坏显式恢复、quota 策略、崩溃后一致（write-through+flush） |
| 凭据安全 | key/token 进 Keystore 加密区、旧明文迁移抹除、allowBackup 关、日志/导出零泄漏 |
| 错误处理 | 全路径分类错误码、重试有界、流式中断带 partial、降级明说不假成功 |
| 同步安全 | 墓碑防复活、裁决确定性、remote 注入钳制、401 停队 |
| 测试证据 | 每模块独立测试全绿数字、错误路径覆盖、APK 可复现构建、未验项明说 |

任一维度出现「静默吞错/假成功/明文凭据/dream 直达 active」直接判不达标，不看平均分。
