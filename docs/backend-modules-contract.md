# super-agent-mobile 后端模块契约（冻结版 v2，2026-12-21 R2 修订；R15 收口集成同步）

> **v2 修订（评审 R2 后，2026-12-21）**：R1 修复轮新语义（evidence_sources、
> undo-restore、秘书 M10、sync/import 入境钳制、私密闸、clearTraces 状态失效、
> drainNative/governNow 触发）此前只存在于代码注释，契约零 diff 被双席扣分。
> 本版把目标口径写回契约（§9 为 R2 修订总账，§1/§2/§3 同步增补）。
> **纪律：契约写目标口径；与当前实现仍有差距的条目标注「实现中（线 X）」，
> 不假称已落地。** 标注消失须以对应线代码+对抗测试入仓为准。
>
> **R10 文档同步（架构席 P2-2 销账动作）**：R9 修复波三件此前只在代码
> 注释/README——`readBodyCapped` 逐块帽（§4 M6/M11+出站面四闸表 body
> 帽列）、govern 收敛式契约/`governChanged`/patrol 残差计数（§4 M4）、
> scrub 分段归一化（§4 M11）——本波登记进契约；§5 依赖图补
> M9/M10/M12 与新边（llm→native-http、settings→providers 等）。
> sync/connect body 帽 R10-1 已于 R10 修复集成落地回核（逐块帽
> +timer 罩 body 全程，sync 帽 `SYNC_RESPONSE_MAX_BYTES` 2MiB 与
> connect `JSON_CAP` 同口径，dispatch 事件总帽 `SSE_EVENT_CAP`
> =`JSON_CAP` 2MiB 字符口径），「实现中」标注已摘除；未迁桥
> CORS 裂缝与当前包真机未验两账照旧，不因帽落地宣称已通。
>
> **R11 文档对账（架构席 P2 尾巴清零，基线 `a1d8f7f` 代码 grep
> 核实）**：§5 依赖图补 R10 修复波新增的 sync→providers(M11)、
> connect/http+connect/dispatch→providers(M11) 两条边（均只为
> `readBodyCapped`/`cancelResponseBody`）；`readBodyCapped`
> 外部消费者清单改五处实况（llm / settings-config / sync /
> connect/http / connect/dispatch，另 providers 本体内部自用）；
> scrub 与模型 id 碎片线已对齐（`ECHO_FRAGMENT_MIN=31`，§4 M11），
> 「未对齐」陈旧表述摘除；settings 私密 unknown 闸已闭环
> （四闸表 settings 行同步）。文档每处帽值/边/清单已与基线
> 代码逐项对账（帽值表见 §4 M11 登记节）。
>
> **R11 修复集成同步（四线落地，R12 复评实证真闭）**：R11-1 llm SSE
> 解析事件累积总帽+增量扫描（§4 M6）；R11-2 dispatch cards
> 留存有界——归一化 `raw` 字段移除、字段截断、`CARD_CAP=1000`、
> 超帽 `cards_dropped` 计数（四闸表 dispatch 行+connect 契约）；
> R11-3 P3：probe body 超时/取消/超帽三态不吞、dispatch 默认
> 总时限 1h、回显西里尔同形字折叠（§4 M11）、备份帽常量单源
> `BACKUP_MAX_OUTER_BYTES`（storage 定义、settings-backup 引用，
> §5 补 settings-backup→storage 边）、getJson 重试 sleep 罩
> abort。基线残差登记已同波摘除。
>
> **R12 修复集成同步（评审基线 `57e2f19`；四线落地，R13
> 复评实证真闭）**：R11-1/R11-2+R11-3 汇
> 五件经 R12 探针实证真闭。**R12-1（强 P3）已落地**：llm
> `SseParser` 与 connect dispatch `feed` 小 chunk 长行拼接
> 二次方 CPU（旧 `buf += chunk`+全量 `indexOf` 展平，llm
> 2MiB 长行桥上限 16KiB chunk 367ms、1KiB 6.5s；dispatch
> 250KiB 行 1KiB chunk 181ms）改为 providers 单源
> `SseLineBuffer`——parts 数组+只扫新到文本找换行（余串
> 已知无换行、每字符只扫一次）+凑齐行 join 一次+parts
> 几何合并（段数有界），两解析器同源、单行帽口径不变
> （登记处：§4 M6、四闸表 llm/dispatch 行、connect 契约
> §0/§4）。R12-2 边角 P3 同波落地：同形字扩表希腊/切罗基
> （§4 M11，字符类由映射表键单源生成）、卡 id 超长截断
> 全长哈希后缀+`cards_id_truncated` 计数、raw 事件收窄
> ≤500 字符 preview+`preview_truncated`、readOnlyUiView
> 非普通对象拒绝+descriptor/preventExtensions 收口
> （前端契约 §9）、dispatch 失败 partial 同带 dropped/
> id 截断/truncated 计数。基线残差登记已同波摘除。
>
> **R13 收口集成同步（评审基线 `99079f3`，架构席 9.5 守线/
> 安全席 9.49 未达，整体未达 9.5）**：R12-1 线性化与
> R12-2 五件经 R13 探针逐项实证真闭（llm 2MiB 长行
> 1KiB chunk 6.5s→6ms、dispatch 250KiB 行 256B chunk
> 1ms），架构席 R12 P3 三项全闭。R13 新抓 P3 批**已集成
> 落地、待 R14 复评，未复评不改分**：架构两项
> （`SseLineBuffer` 恰帽行 CRLF 跨 chunk 切分误拒、onLine
> 抛错丢同 chunk 余文口径明说）、安全三件（R13-1
> readOnlyUiView constructor.prototype 原型污染口收口、
> R13-2 NFKC 兼容字形回显折叠、R13-3 冻结嵌套读炸/CRLF
> 恰界/crafted-id 边角汇）。评审基线包 `0ccd4185…` 模拟器
> 原包全链复测已落地（`report/emu-verify-r13-20261221.md`，
> 安全席底线；真机仍未装、模拟器不冒充真机；收口新包
> `3899312e…` 仅 P3 批+气泡粗体增量待复测/真机验）。
> 安全席卡线账：E4 签名存量、真机设备证据为零、
> sync/connect 未迁原生桥（迁桥或双通道口径真机实证为
> 冲 9.5 条件）。
>
> **R14 收口集成同步（评审基线 `087d257`，架构席 9.5 守线/
> 安全席 9.49 未达，整体未达 9.5）**：R13 P3 批经 R14 探针
> 逐项实证真闭（恰帽 CRLF 切分矩阵、constructor 受控构造器、
> NFKC 兼容字形回显、冻结嵌套三态）。R14 新抓 P3 批**已集成
> 落地、待 R15 复评，未复评不改分**：架构两项
> （readOnlyUiView 深冻结 WeakSet 记忆+迭代遍历并抽独立共享
> 件 `read-only-view.js`、foldEchoChars ASCII 快路——纯 ASCII
> 直通、混合串只折非 ASCII，行为不变）；体验斜体边界与工程
> 五项残口见前端契约 §2.3/§9 与 README 分数账。评审基线包
> `3899312e…` 模拟器原包全链复测已落地
> （`report/emu-verify-r14-20261221.md`，含气泡粗体真渲染，
> 安全席底线；真机仍未装、模拟器不冒充真机；收口新包
> `913064b2…` 仅斜体边界+P3 批+抽件增量待复测/真机验）。
> 安全席卡线账原样：E4 签名存量、真机设备证据为零、
> sync/connect 未迁原生桥。
>
> **R15 收口集成同步（评审基线 `e88987a`，架构席 9.5 守线/
> 安全席 9.49 未达，整体未达 9.5）**：R14 P3 批经 R15 探针
> 逐项实证真闭（深冻结记忆记真不记假/5000 层迭代、斜体边界、
> foldEchoChars ASCII 快路等价性）。R15 新抓 P3 批**已集成
> 落地、待 R16 复评，未复评不改分**：计时型测试负载抖动
> （governance 簇构造/SSE 长行墙钟单跑阈值在并行负载下假红）
> 改中位数+相对基线口径——同规模 distinct 库/大 chunk 作
> 基线交错三跑，绝对线保留、比值线只救抖动、硬帽防真二次方
> 被洗白，判别力不放宽；体验富文本三处与工程转义整面见
> 前端契约 §2.3 与 README 分数账。评审基线包 `913064b2…`
> 模拟器原包全链复测已落地
> （`report/emu-verify-r15-20261221.md`，含气泡粗体+斜体
> 边界真渲染，安全席底线；真机仍未装、模拟器不冒充真机；
> 收口新包 `f71251dc…` App 内仅富文本 P3 增量待复测/
> 真机验）。安全席卡线账原样：E4 签名存量、真机设备证据
> 为零、sync/connect 未迁原生桥。
>
> **安全冲 9.5 迁桥波（基线 `ecd361c`，待复评，未复评不改
> 分）**：sync（M7 flush/tasks/recall）与 connect（M9
> probe/tasks/dispatch/pair）出站默认迁原生 HttpStream 桥，
> 与 llm/providers/settings 测试连接同通道，消「测试通≠
> 实际通」CORS 裂缝；注入 fetchImpl 优先不变，桥不可用
> （Web 环境）诚实回落全局 fetch 且 `health.transport`/
> `syncState.transport` 明说通道，connect 飞书 session
> 次选因桥无 cookie jar 保留 WebView fetch 明说降级。
> 逐块帽/timer 罩 body/私密闸/错误分类不回归（桥队列超限
> 映射 oversize、桥异常类名细分诊断、3xx 原样分类不跟随），
> 对抗套件 `tests/sync-connect-bridge.test.mjs`。上方 R10–
> R15 记录中「未迁桥」为当时账面，本波起以出站面四闸表
> 「sync/connect 已迁桥口径」为准。**真主机联调与真机仍
> 未做**，迁桥不等于已通；安全席三账余 E4 残差（旧包处置+离机托管，能清项已清）/真机两账，待 R16 复评。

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
  connect.js      # M9 连接 super-agent 主机：配对/探活/派单/健康度（契约 docs/connect-contract.md）
  connect/        # M9 子模块：constants/state-machine/endpoint/pairing/guide/
                  #   normalize/private-gate/http/dispatch（R2 拆分，导出面不变）
  secretary.js    # M10 贴身秘书：提醒/任务/确认/原生捕获 drain（口径见 §9.5）
  providers.js    # M11 供应商目录+模型自动发现纯逻辑（口径见 §4 M11，R4 收录；
                  #   readBodyCapped 逐块帽 helper 现寄居于此，外部消费者五处
                  #   （llm/settings-config/sync/connect-http/connect-dispatch），
                  #   边界气味记账见 §4 M11）
  native-http.js  # M12 原生 HTTP 流式桥 JS 侧（HttpStreamPlugin 适配 fetch 形态，
                  #   llm/providers/settings/sync/connect 共用；口径见出站面四闸表桥面专节）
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
  providers.test.mjs  # M11 供应商发现（含 R4 key 绑定/代际对抗用例）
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
  source: string,        // 'manual'|'chat-rule'|'llm-extract'|'dream'|'import'|'sync'|'test'|'undo-restore'
                         // （旧中文 source 迁移映射，见 M1；undo-restore 只认本机，入境降级见 §9.2）
  status: 'candidate'|'active'|'superseded'|'expired',   // forgotten 不落 item，只留墓碑
  confidence: number,    // 0..1，标定规则见 M4，禁止通胀
  verified: boolean,     // 用户面板确认或手动录入 = true
  cluster: string|null,  // 主题簇键（M4 提取），召回簇上限与去重用
  created: number, updated: number,        // ms epoch
  valid_from: number, valid_until: number|null,
  supersedes: string|null, superseded_by: string|null,
  conflict_with: string[],                 // 未裁决冲突对端 id
  evidence: number,      // 派生值 = 计入佐证的独立来源数（口径见 §9.1，非自报字段）
  evidence_sources: string[],              // 佐证来源枚举集（本机记账，入境不采信自报，§9.1/§9.3）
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
v2 增补码（集成收口已并入 errors.js 的 M9/M10/M5 码以 errors.js 为准）：
`connect/bad-transition`（M9 状态机非法转移，R2 新增，现定义于
`src/modules/connect/constants.js`，提议协调者并入 errors.js 冻结表，
字符串值冻结不变）；私密闸拒绝复用 `gov/rejected`
（detail=`private-mode-paused` 已确认开启 / `private-mode-unknown` 无法确认，§9.7）。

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
  export function govern(db, now): { expired, promoted, pruned, dangling_edges_removed, flagged,
                                     merged, near_dup_marked, patrol_skipped_pairs,
                                     patrol_skipped_grams, patrol_cos_unchecked_pairs }
  export const GOVERN_DISPOSITION_KEYS  // 冻结七项处置计数（单一真相源，见下）
  export function governChanged(counts): boolean  // 只认处置计数，残差不算变更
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
  stats 暴露 edges/dangling（生产记忆库悬空边 48.8% 教训，目标恒 0）。
- prune 顺序：expired → superseded>90d → candidate>45d → 低 conf×久未召回 active
  （verified/manual 永不自动 prune，超限时报错明说而非静默删用户确认记忆）。
- **收敛式契约（R9 明说，不称幂等）**：处置单调收敛——每跑只把条目
  推向终态/候选/合并，不回退；无残差时同 now 第二跑处置计数全 0，
  但巡检预算/代表配对残差下复跑可续处置（首跑合并大簇、复跑再合并
  残余），多跑收敛到不动点，残差计数每跑明说。任何文案/注释不得
  把 govern 称「幂等」。
- **处置/残差计数分离（单一真相源）**：`GOVERN_DISPOSITION_KEYS`
  冻结七项处置计数（expired/promoted/pruned/dangling_edges_removed/
  flagged/merged/near_dup_marked，真改了库）；`patrol_*` 三项为纯
  残差计数（没改库）。`governChanged(counts)` 只认处置：门面
  ensureDb 启动预热纯残差非零不触发全量 saveDb/入队（簇构造库
  每次启动多一次全量写的病灶已闭）；显式 governNow 仍无条件
  saveDb（用户/重试意志，口径有意不同）。新增 govern 计数先定性：
  处置进 `GOVERN_DISPOSITION_KEYS`，残差不触发落盘。
- **patrol 残差三计数口径**：`patrol_skipped_pairs`=因代表配对/
  classify 预算/对数上限未做 classify 的候选对数；
  `patrol_skipped_grams`=未全配对计数的 gram posting 数；
  `patrol_cos_unchecked_pairs`=语义 vec >250 时未进候选集、未做
  纯 cos 全配对兜底的语义对数（=语义对总数−已进候选集语义对；
  ≤250 全配对兜底、计数 0）。**cos 计数是下界不是上界**（R10
  架构席 P2-3 纠正方向）：已进候选集但被 classify 预算/对数上限
  跳过的语义对另计 `patrol_skipped_pairs`，真未巡检数 =
  cos 计数 + 该部分，两计数合看无静默；sim 极低的纯 cos 近重
  可能藏于未巡检对中，不冒充已巡检。代码注释（governance.js
  两处）已于 R10 集成改下界口径，与本条一致。
- **残差-only audit 持久性（明说）**：纯残差（处置全 0）时
  ensureDb 不落盘，govern 本跑追加的 audit 行与
  `meta.last_govern_at` 只在内存——无后续写则重启丢失（下次启动
  重跑 govern 重新计数明说，不假装留痕），有后续写则随该次落盘
  以本跑时间戳顺带持久。`stats.govern` 当次可见残差计数；
  「进 audit 明说」的持久性随下一次落盘，不得宣称残差-only
  audit 已落盘。patrol_* 计数不上屏为已知记账（只进
  counts/audit/stats.govern，UI 无呈现）。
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
- **响应 body 逐块帽（R9-1，helper 见 §4 M11）**：错误体 8KiB、
  非流式 JSON 与无流式兜底走 `readBodyCapped` 逐块计数（帽 =
  `maxResponseBytes` 默认 8MiB，content-length 预检超帽零读
  `cancelResponseBody` 断流、CL 撒谎报小逐块帽兜底、每块
  `onChunk` 重置 idle、总超时封顶慢滴）；流式正文累计双帽
  （字符 1,000,000 / 原始字节 8MiB）不变。禁止回潮
  `res.text()`/`res.json()` 整包读后判帽。**流式解析累积面
  有界（R11-1 已落地，R12 复评实证真闭）**：llm `SseParser` 事件
  累积总帽 2Mi 字符（`SSE_EVENT_MAX_CHARS=2*1024*1024`，与
  dispatch `SSE_EVENT_CAP` 同口径）、单行帽事件帽+1024，超帽
  明说拒绝（`detail='oversize-event'`）并由 consumeStream
  cancel 断流、保留已生成内容；多行 data 增量括号/字符串扫描
  （每字符只扫一次）只在括号归零时试 parse 一次，parse 失败
  标记本事件不再试凑——旧口径每行全量 join+试 parse 的二次方
  CPU（416KB 冻 25.6s）已消除（R12 原始攻击复跑 75ms）。
  **行拼接面线性化（R12-1 已落地，R13 复评探针实证真闭）**：旧
  `buf += chunk`+全量 `indexOf` 展平在小 chunk 喂长行时
  二次方放大（2MiB 长行 16KiB chunk 367ms、1KiB chunk
  6.5s）；现走 providers 单源 `SseLineBuffer`（parts
  数组+只扫新文本+凑齐 join 一次+几何合并），dispatch
  同源，不再两处各写行缓冲（见文首 R12 修复集成同步）。
- 双协议 + 模型预设（2026-12-21 核 CCP 注册表）：cfg 带 `protocol:'openai'|'anthropic'` 与
  `presetId`；`MODEL_PRESETS` 预填厂商/base/model（MiniMax-M3.1-Flash 默认秘书档、
  MiniMax-M4、deepseek-flash，均为 Anthropic 端点 api.minimax.cn/anthropic、
  api.deepseek.com/anthropic；自定义走 OpenAI 兼容），用户只填 key，预设不内置 key。
  Anthropic 请求走 `{base}/v1/messages` + `x-api-key`/`anthropic-version` 头，system 抽顶层、
  thinking 不混正文；402 余额不足人话分类。私密本地端点仍 OpenAI 口径。
- mock 边界明说：真 key 不索要不硬编码；验收用本地 mock 服务覆盖 401/429/500/断网/超时/半截流。
- 验收：六类错误分类准确、重试次数与退避可测（注入时钟）、partial 恢复、key 不出现在任何日志/导出中。

### M7 sync —— 可选同步
落点 `src/modules/sync.js`（门面 api.js 保持 `sync/fetchHostTasks/fetchHostRecall` 签名）。
- 现状明说：主机**无记忆同步端点**（已核实端点见旧 api.js 头注）；本模块交付客户端契约 + 合并引擎 + 离线队列，
  主机端点 `POST /api/memories/sync` 为**提案契约**（写进 docs，标注待主机实现，不假装已通）。
  口径（§9.10 后端零特供）：该端点是「任一持有本地记忆库的客户端与主机双向增量同步」的
  **通用能力提案，非 mobile 特供**；墓碑/version 裁决对所有客户端一致。游标未闭环明说：
  提案响应带 `server_lamport`，请求体未回传游标，补齐前不宣称增量游标同步已通。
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
- **响应 body 帽（R10-1 已落地，集成回核）**：
  `hostRequest` 禁止 `res.json()` 整包无帽——统一
  `readBodyCapped` 逐块帽，帽值 `SYNC_RESPONSE_MAX_BYTES`
  =2MiB（与 connect `JSON_CAP` 同口径），CL 预检超帽零读
  cancel；超时 timer 罩 headers+body 读取全程（共享 abort
  竞速，body 慢滴/挂死在 timeoutMs 内 settle 并分类报错，
  队列留存不假成功）；错误体不读、主动 cancel 断流；超帽
  明说 `oversize` 拒绝，不静默截断后当成功解析。无 reader
  的 fake/旧环境 `res.json()` 兜底序列化超帽仍拒绝，明说
  不冒充有界（生产 fetch 恒有 reader）。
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

### M11 providers —— 供应商目录与模型自动发现（R4 收录，线 L 落地/线 N 硬化）

落点 `src/modules/providers.js`（纯逻辑：目录/URL/解析/分类/默认选中/
缓存策略，零配置 IO）+ `src/modules/llm.js` 接线（私密闸/缓存落盘/
key 绑定）+ settings 供应商区（选供应商+填 key 自动出列表点选）。

- **目录来源标注口径**：每条带 `source`（ccp/hermes/official/custom）+ `verified`
  布尔；溯源细节只写代码注释，**用户面 note 只留人话**（填哪家的 key、
  国内/国际不通用、未实测），禁止把 CCP/Hermes/profile/ping/OAuth 流等
  内部词倒给用户；目录共 16 家（命名 14 + 自定义 2，含 OpenCode Go、阿里云 Token Plan 与 OpenDesign 中国站
  Token Plan 专属预设——专属地址/key 与百炼按量不通用，个人版用途
  边界在 note 明说）：已实测 3 家
  （MiniMax 国内/DeepSeek/OpenDesign 中国站，`verified=true`），命名未实测 11 家目录
  按钮带「未实测」角标，自定义 2 家无角标（用户自填地址，无实测
  概念；`verified=false` 不等于带角标）。无内置 key；
  私人中转/需额外头的服务不进目录（走自定义，明说理由）。OAuth 登录流
  移动端未接，一律 API key，不假装支持。
- **发现同闸**：`llm.discoverModels` 与聊天同闸——未水合等确证、闸未知
  fail-closed、私密只走本地端点+localKey（远程 key 永不发本地）、无本地
  端点拒绝、公网 http 拒绝、本地端点可免 key（与 configured 口径一致）。
  纯 `providers.discoverModels` 自带端点安全闸（validateEndpoint+
  剥 userinfo/query），不靠调用方自觉。请求只带鉴权必需头，
  `credentials:'omit'`、`redirect:'error'`（跨源重定向不剥 x-api-key，
  key 只去用户选定的地址；聊天/测试连接出站同口径）。
- **key 绑定来源不变量（R4 P0）**：已存 key 只许发往已存 base 的
  origin。换供应商未填新 key 不自动发现、不复用旧 key（kind=no-key
  明说）；显式传入与已存相同的 key 而目标 origin 不同拒绝
  （kind=key-mismatch），除非显式 `confirmKeyReuse`（用户确认同一把
  通用，UI 不自动传）。保存路径同收口：换 origin 留空/掩码保存
  拒绝重新绑定，显式带 key（含同值重填）算当场配对意志；孤儿
  key（有 key 无 base）留空/透传同值两路都拒绝换绑。settings
  点供应商按钮不触发带旧 key 出站，为
  上一家填的 key 切家作废。双向探针（MiniMax key 不发 DeepSeek
  地址、反之）入仓 tests/providers.test.mjs。
- **代际+私密复检（R4 P0，R5 P0 落盘窗口）**：discover 发起捕获
  generation，完成/落盘前（队列内）/落盘后三复检——clear/清痕/
  换配置（代际已变，kind=aborted）或在途开私密且目标远程
  （kind=private）一律丢弃明说；校验通过前不 mutate 共享 cache、
  persist 用局部 snapshot，落盘 IPC 窗口内开私密/换配置的后续
  save 不继承远程 modelsCache，最终落盘与「没有保存」文案一致；
  清痕后 llm_cfg 不许以只剩 modelsCache 形态复活；过期缓存兜底
  同样不许在代际失效后上屏。`opts.signal` 与 `llm.cancelDiscovery()`
  可取消在途发现（base/key 编辑、切供应商、销毁时调用方须调）；
  自动发现传 `opts.boundOrigin`（typed key 填写时 origin），防抖
  窗口内改 base 到新 origin 不自动外发（kind=key-mismatch 零
  fetch），手动刷新不传。响应 body 与 fetch 头同罩总超时/取消，
  上限 1MiB（kind=too-large 明说）。
- **缓存策略**：24h 新鲜免请求须 **key 指纹一致**（条目只记指纹
  不记 key，换账号/换错 key 不吃新鲜缓存掩盖鉴权失败）；过期
  兜底与 `cachedModels` 展示同验指纹（有 key 上下文时不一致的
  旧账号列表不展示，防点选配错账号）；过期先展示+刷新失败保留
  旧列表 stale 明说；手动刷新强制重拉；`fetchedAt` 未来毒化条目
  丢弃、负 age 不算新鲜；sanitize 只留模型 id/时间戳/身份/指纹，
  条目/模型数双上限，sanitize 带当前 key 列表过滤存量嵌入/
  base64/hex/倒序回显 id。模型 id 过 secret 形态+含本次 key
  （含编码形态）过滤（服务端回显 key 不落缓存不上屏）；回显
  比对含变体口径（R8 E5）：key 本体与 base64/base64url/hex/
  倒序形态的大小写翻转、去横线、分隔符换 _/./斜杠、编码串
  插分隔符分段，一律按「小写+只留字母数字」归一化子串过滤；
  归一化后不足 8 的短 key 只做大小写不敏感精确匹配（防
  `claude-3` 类 key 误伤正常模型名，去分隔符回显明说取舍）。
  `cachedModels` 读路径永不抛（私密无本地返回 null），settings
  进屏/点供应商不炸、关私密恢复路径可达。
- **错误分类**：kind 九类+key-mismatch 明说，message 人话不拼上游
  英文原文（原文 scrub 后只进 `error.detail`），key 不进错误/URL/日志；
  scrub 与列表过滤同变体口径（R8 E5：大小写/去横线/换分隔符/
  编码变体回显一律抹除，不进 `error.detail`）。
- **scrub 分段归一化（R9-2）**：错误 detail 脱敏与列表过滤同
  变体口径之外，超长 key（归一化 norm >512，JWT 形长凭据可
  触界）不再回落精确匹配：锚点分段（norm 切 16 字符块、在
  detail 归一化投影里找块、双向扩张到最长连续命中、按原串
  下标映射抹整段含段内分隔符）；完整变体/截断前段/任意偏移
  ≥31 字符碎片必抹，<31 字符碎片可能漏（与短 key 取舍同族
  明说）；≤512 形态同样补分段一刀兜截断碎片。**模型 id 过滤
  与 scrub 碎片线已对齐（R10-2 已落地，R11 复评实证）**：
  id 侧 `ECHO_FRAGMENT_MIN=31`，31-gram 滑窗查归一化子串
  （任意偏移/带前后缀/分隔符/全角/编码形态碎片 ≥31 一律
  拒绝，id ≤200 字符有界），<31 碎片与 scrub 同取舍明说
  放行（secret 形态另由 isSecretLike 拦）——两面同线，
  旧「31–39 碎片可放行」表述作废。全角字母数字折半角进
  normalizeEcho/scrub 投影（R10-3），scrub 先截 8KiB
  （`SCRUB_INPUT_CAP=8192`）再抹、detail 终留 160，巨体
  不再全文投影。西里尔同形字变体（а/е/о/р/с/х 等大小写同形字）
  逐字 1:1 折叠进 normalizeEcho/scrub 投影（R11-3③ 已落地，
  R12 复评实证；保长不漂移下标映射，真西里尔词非同形字母不动）。希腊/切罗基同形字扩表（R12-2① 已落地，R13 复评实证）：α/ο/ρ/χ 等+大写同形、Ꭺ/Ꭼ/Ꮯ 等及小写形同口径 1:1 折叠，字符类由映射表键单源生成（加字只改表）；亚美尼亚等其它文字同形字未折，枚举边界明说；NFKC 兼容字形（数学粗体/圈字等）回显 R13-2 P3 已落地、R14 复评实证真闭（foldEchoChars 加 NFKC 按码点迭代保下标映射；R14 架构 P3 加 ASCII 快路：同形表无 ASCII 键、ASCII 的 NFKC 恒等，纯 ASCII 直通、混合串只折非 ASCII，已落地、R15 复评等价性机器核实真闭）；
  rot13 等未枚举变体仍属枚举边界，不宣称全防。
- **自动出站明说**：填 key 防抖约 1 秒自动向所选供应商地址拉列表，
  UI hint 必须明说（只带 key 不带对话）。

#### 生图适配（v1.1 线 B，image-gen.js）

落点 `src/modules/image-gen.js`（纯适配器，UI 集成归 A 线）+
目录每家 `imageGen:{supported, model?, note}` 标记（providers.js）。
已核通路只有 MiniMax 国内 H3-Image（官方文档 2026-12-21 查证）：
`POST https://api.minimax.cn/v1/images/generations`（文生图）与
`/v1/images/edits`（1~16 张参考图，JSON `images[].image_url`，
data URI/公网 URL 均可），OpenAI Images 兼容，同一把 key Bearer。
DeepSeek/Kimi 无生图接口；MiniMax 国际/OpenAI/百炼/Z.AI/方舟/
OpenRouter 未适配未实测，标记明说，不假装支持。

- **契约**：`imageGenCapability(providerOrCfg)` →
  `{supported, reason, costPerImageCny, providerId, model}`（入参认
  provider 对象/id/cfg，cfg 认 llm.cfg 形态 base/key/providerId
  与 baseUrl/apiKey 别名）；`generateAvatarImages({cfg, prompt,
  referenceImages=[], count=1, fetchImpl})` →
  `{images:[{dataUrl, mime}], costCny, model, transport}`，
  参考图非空走 edits（角色一致性多状态），空走 generations；
  `estimateAvatarSetCost(count)` 费用估算。单价单源
  `IMAGE_GEN_COST_PER_IMAGE_CNY=0.143`（1K/张，人民币）。
- **控费与非幂等**：`area` 钉死 `1K`（官方默认 4K）；端点非幂等，
  超时/断开后服务端仍可能完成并计费——零自动重试，超时/断网/
  5xx/空结果文案明说「可能已扣费」，重试由用户当场决定。
  客户端超时默认 600 秒（官方建议下限）。`count` 1~10、
  参考图 ≤16，出站前校验拒绝零 fetch。
- **资产口径**：`response_format=url` 链接 24 小时过期，返回后
  立即下载转 dataURL 落本地，URL 不当资产存；下载不带 key
  （签名链接去 CDN 域）；无透明背景（jpeg/png/webp 均无 alpha），
  UI 靠圆形裁切/背景融合，不承诺抠图。
- **通道与安全**：出站走 native-http 原生桥（绕 CORS），注入
  fetchImpl 明说 `transport='injected'`，缺省 resolveOutboundFetch
  与 llm/providers 同口径；`redirect:'error'`；key 只进
  Authorization 头，不进 URL/日志/错误（detail scrub 抹 key）；
  私密模式 fail-closed 拒绝（生图是远程出站）；公网 http 拒绝
  带 key 出站。错误 kind 人话分类：auth/balance/rate-limit/
  timeout/not-supported/private/no-key/bad-input/insecure/
  network/server/http/bad-shape/download/too-large/aborted。
- **探活（2026-12-21，家里 WSL CCP MiniMax Plan key，key 不落盘
  不记录）**：`generations` 1 张 1K 1:1 真调用 200，8.3 秒，
  1024×1024 jpeg 260KB，URL 域 media.cdn.minimax.cn 立即下载
  成功，图存 `report/avatar-v11/probe/probe-1k.jpg`。费用口径：
  Plan key 走 M Plan 配额（与文本共享 5 小时/周配额），按量价
  约 ¥0.143/张（1K）为目录估算口径，本次实际扣配额还是扣余额
  未从账单侧核（响应含 usage 字段，内容未记录）；edits 真调用
  未探（mock 覆盖请求形态），真机原生桥面未验。

#### readBodyCapped 逐块帽登记（R9-1 单一真相源，R10 补登记，R11 清单对账）

`readBodyCapped(res, capBytes, {race, onChunk})` +
`cancelResponseBody(res)`（现住 `providers.js`）：reader 逐块
按 UTF-8 字节计数，累计超 cap 只保留帽内前缀并 cancel 断流
（cancel 只发出不等 settle，挂死 cancel 不许反卡调用方）；
单块超帽只切帽内部分入账不整块拼接（字符串块先按字符切
room 再编码）；`race` 注入调用方超时/取消竞速，race 拒绝
触发 reader.cancel；`onChunk(bytes)` 每块入账后回调（llm
非流式重置 idle 用）。返回 `{text, bytes, truncated, source}`，
`truncated=true` 调用方按各自口径拒绝/摘要。无 reader 环境
（fake/旧 WebView）回落 text() 后立即裁帽：保留量有界，但
生产侧全量字符串已生成不可控——生产 fetch/原生桥恒有
getReader，此路径只作兼容兜底，明说不冒充有界；`source=
'none'`（无 reader/iterator/text）时各消费者兜底口径不一，
逐处明说（仅 fake/旧环境形态可达，生产 fetch/桥恒有
reader）：providers 发现、sync、connect `readJson` 回落
`res.json()` 后序列化超帽仍拒绝（但全量对象已生成，
不冒充有界）；settings 测试连接与 connect/dispatch 错误体
回落 `res.json()` 无序列化帽（只取分类/200 字符摘要）；
dispatch 无流式兜底遇 `source='none'` 得空串 feed 后可能
空文本成功（畸形 fake 形态假成功，架构席 R11 P3，生产
不可达，收口时与 sync bad-response / connect null 口径
一并明说）。多字节在帽界截断可多一个替换符
（text 字节数超 cap ≤2，bytes 记账 = cap，摘要/拒绝口径
无害，P3 记账）。

**消费者清单（R11 grep 对账，基线 `a1d8f7f`）**：外部消费者
五处——①llm（`src/modules/llm.js`）②settings-config
（`src/components/settings-config.js`，settings 组件面）
③sync（`src/modules/sync.js`，R10-1 新增边）④connect/http
（`src/modules/connect/http.js`，R10-1 新增边）⑤connect/
dispatch（`src/modules/connect/dispatch.js`，R10-1 新增边）；
另 providers 本体 `discoverModels` 内部自用一处（宿主，
不计外部消费者），合计六个调用文件。新增消费者先登记
本清单+§5 依赖图再上线。
现行收口面与帽值（逐项与代码常量对账）：llm 错误体 8KiB
（8192）/ 非流式 JSON 与无流式兜底 8MiB
（`maxResponseBytes` 默认 `8*1024*1024`，CL 预检零读断流；
流式正文累计字符 1,000,000 / 原始字节 8MiB 双帽，解析
累积事件总帽 2Mi 字符见 §4 M6 R11-1）、providers 发现 1MiB
（`MODELS_RESPONSE_MAX_BYTES=1024*1024`，CL 预检+timer 罩
fetch+body 全程）、settings 测试连接 1MiB（同
`MODELS_RESPONSE_MAX_BYTES`，CL 预检、错误体不读直接
cancel、timer/race 罩 body）、sync 主机响应 2MiB
（`SYNC_RESPONSE_MAX_BYTES=2*1024*1024`，R10-1）、connect
JSON/错误体 2MiB（`JSON_CAP=2*1024*1024`，R10-1）、connect
dispatch 错误体 2MiB（`JSON_CAP`）/ 无流式兜底 8MiB
（`SSE_FALLBACK_CAP=8*1024*1024`，与 llm 流式同口径）
逐块帽，流式事件累积总帽 `SSE_EVENT_CAP`=`JSON_CAP`
（2MiB 字符口径，单行帽 `SSE_LINE_CAP=256*1024` 之外
另设；dispatch 累计文本 `TEXT_CAP=200*1000` 字符、
事件数 `EVENT_CAP=10000`、cards 留存张数帽 `CARD_CAP=1000`
（归一化不留 `raw`、超帽 `cards_dropped` 计数，见四闸表
dispatch 行 R11-2））。桥队列界
`NATIVE_HTTP_QUEUE_MAX_BYTES=2*1024*1024` 是窗口界非
总量界；备份入境/UI 帽 16MiB 常量单源
`BACKUP_MAX_OUTER_BYTES=16*1024*1024`（storage 定义导出、
settings-backup UI 引用，R11-3④ 已落地、R12 复评实证）。
**新增整包读面必须走此 helper**（或其迁出后的归宿），
禁止新写手写 reader / 整包 text()/json() 后判帽。

**helper 寄居边界气味（P3 记账，R10 架构席，R11 更新）**：
通用传输件现住 M11 providers（契约定义为目录/发现纯逻辑），
外部消费者已扩至五处（llm / settings-config / sync /
connect-http / connect-dispatch，清单见上；另 providers
本体内部自用）——M11 已是事实上的传输件宿主，无环、
import-graph 绿，但自然归宿是 M12 native-http 或独立
http-body 件，迁出理由比 R10 更强；providers 现 949 行
（R14 收口集成终态实测：942→949，foldEchoChars ASCII 快路；R13 终态 905→942 为 R13-2 NFKC 折叠+R13-3 边角）。共享 abort 竞速样板亦复制多处（sync /
connect-http / connect-dispatch / providers / settings-
config），helper 迁出时连 race 工厂一并收口单源，避免
再复制。迁出时同步改 §5 依赖图、本节清单与 connect
契约 §7 依赖行，迁出前新调用方仍只许 import 此单源，
不许复制第二份。scrub 分段同在 M11 与回显过滤同域，
归位合理，不随 helper 迁出。

#### 出站面清单（新增出站面必须登记四闸，R4 P0 机制留痕，R5 补重定向列，R10 补 body 帽列）

凡新增/改动出站面，先在本表登记代际/私密/清痕/重定向四闸 +
响应 body 帽口径（逐块帽值/timer 是否罩 body 全程，R10 架构席
P2-2）再上线；未登记的出站面评审直接按漏闸处理。body 帽总口径：
整包 `text()`/`json()` 读后判帽不算有帽（判定前内存无界、
timer 只罩 headers 时 body 慢滴可无限挂死），须走
`readBodyCapped` 逐块帽（§4 M11 登记节）且 timer/取消罩
body 读取全程。重定向口径（R5 P1 E2）：JS fetch
面一律 `redirect:'error'`——主机/供应商是用户自选的、重定向目标
不是，307/308 会把 body（记忆明文/派单内容/配对码）原样转发
第三方，自定义鉴权头（x-api-key/X-CSRF-Token/Idempotency-Key）
跨源不剥；凭据只许去用户选定的地址。经原生桥 HttpStream 的面
（llm 聊天/发现、providers 发现、settings 测试连接、sync
flush/tasks/recall、connect probe/tasks/dispatch/pair——后两面
迁桥波接入）`redirect`/`credentials` 字段被桥忽略、原生
`setInstanceFollowRedirects(false)` 不跟随、3xx 原样回 JS 按
HTTP 错误分类（sync/connect detail `http-3xx`），与
`redirect:'error'` 等义（R7 安全席 N4 登记，桥面口径见表后
专节）。桥不可用回落全局 fetch 时 `redirect:'error'` 照常
生效；connect 飞书 session 次选保留 fetch 见已迁桥口径。

| 出站面 | 代际（在途失效） | 私密闸 | 清痕 | 重定向/凭据去向 | 响应 body 帽（R10 登记，R11 对账） |
|---|---|---|---|---|---|
| llm chatStream/chatComplete（M6，经原生桥） | 发起前确证；流中 clear 靠 partial/取消语义（残差明说） | 同闸 fail-closed，只走本地/拒绝 | clear 后 cfg 清、排队落盘失效 | ✅ 原生不跟随重定向（桥等义 `redirect:'error'`）；浏览器回落 fetch 时 `redirect:'error'`+`credentials:'omit'` | ✅ 流式累计双帽（字符 1,000,000/字节 8MiB）；错误体逐块帽 8KiB、非流式/无流式兜底逐块帽 8MiB+CL 预检零读断流（R9-1）；✅ SSE 解析事件累积总帽 2Mi 字符+单行帽+增量扫描试 parse 降频，超帽明说拒绝断流（R11-1 已落地、R12 复评实证真闭，见 §4 M6）；✅ 小 chunk 长行拼接线性化（R12-1 已落地、R13 复评实证真闭，providers 单源 `SseLineBuffer`，见 §4 M6；恰帽行 CRLF 跨 chunk 误拒 P3 已落地、R14 复评切分矩阵实证真闭） |
| llm discoverModels（M6+M11，经原生桥） | ✅ 捕获 generation，完成/落盘前/落盘后三复检丢弃（落盘窗口不 mutate 共享 cache，R5 P0）；⚠️ 杀进程窗口见下「E1 杀进程窗口」 | ✅ 同闸+完成复检 | ✅ 丢弃不落盘，llm_cfg 不复活 | ✅ 原生不跟随重定向（桥等义）；body 总超时/取消/1MiB 上限（R5 P1） | ✅ 逐块帽 1MiB+CL 预检，timer 罩 fetch+body 全程（R5/R9-1） |
| providers discoverModels 纯函数（默认经原生桥） | 调用方 signal + 本层 timer 罩 fetch+body 全程 | 自带 insecure 闸+boundOrigin 绑定；私密靠调用方 | 不落盘 | ✅ 原生不跟随重定向（桥等义）；注入 fetch 时 `redirect:'error'`+`credentials:'omit'` | ✅ 同左（本层 timer+race 罩 body，逐块帽 1MiB） |
| settings 测试连接（经原生桥） | inflight abort（销毁） | ✅ 私密态手动测试已拦截明说（R7 落地）；私密 unknown 态同拦 fail-closed（R10-3 已落地，R11 复评实证：settings-config/settings-provider 双面 `privateGate` 直读 `llm.privateModeUnknown` 真相源，文案区分 unknown/真私密，配置损坏/未水合时手动测试不带 typed key 出站） | 不落盘 | ✅ 原生不跟随重定向（桥等义） | ✅ 逐块帽 1MiB+CL 预检，错误体不读直接 cancel，timer/race 罩 body（R9-1） |
| sync flush/fetchHostTasks/fetchHostRecall（M7，**经原生桥**，迁桥波） | ✅ flush 在途 clear 丢弃 | assertRemoteAllowed 同闸（私密开/未知零桥 start，迁桥波对抗实证） | 队列键不写回 | ✅ 原生不跟随重定向（桥等义 `redirect:'error'`，3xx 原样 `http-3xx` 分类、记忆 body/token 不跨源转发）；Web 回落 fetch 时 hostRequest `redirect:'error'`+`credentials:'omit'`（R5 P1）且受主机 CORS 约束，`syncState.transport` 明说通道，见下「sync/connect 已迁桥」 | ✅ 逐块帽 `SYNC_RESPONSE_MAX_BYTES` 2MiB（与 `JSON_CAP` 同口径）+CL 预检+timer/race 罩 headers+body 全程，错误体不读 cancel（R10-1 已落地）；桥队列超限（生产者快过消费者 2MiB 窗口）映射 oversize 同口径、队列留存（迁桥波） |
| connect probe/tasks（M9，**经原生桥** bearer 主路径，迁桥波） | ✅ probe 过期闸 | private-gate | token 随 connect_cfg 清 | ✅ 原生不跟随重定向（桥等义，3xx 原样 `http-302` 分类）；Web 回落/飞书 session 例外走 fetch 时 fetchInit 强制 `redirect:'error'`（R5 P1）且受主机 CORS 约束，`health.transport` 明说通道，见下「sync/connect 已迁桥」 | ✅ `readJson`/错误体逐块帽 `JSON_CAP` 2MiB+CL 预检，guard timer/race 罩 headers+body 全程（R10-1 已落地）；probe body 阶段超时/取消/超帽三态不吞成 connected（取消原样上抛不清 lastError、超时/超帽明说状态，坏 JSON 仍不判死；R11-3① 已落地、R12 复评实证）；GET 重试 sleep 段罩 caller abort（R11-3⑤，R12 实证）；桥队列超限映射 oversize 同口径、桥异常类名细分 refused/dns/tls/reset 供诊断（迁桥波） |
| connect dispatch（M9，**经原生桥** bearer 主路径，迁桥波） | ✅ dispatch 代际丢弃 | private-gate（私密开零桥 start，迁桥波对抗实证） | 结果作废不保留 | ✅ 原生不跟随重定向（桥等义）；body/Idempotency-Key 不跨源转发；飞书 session 例外走 fetch 同 fetchInit | ✅ 错误体逐块帽 `JSON_CAP` 2MiB、无流式兜底逐块帽 8MiB（`SSE_FALLBACK_CAP`）+CL 预检，流式 `dataLines` 累积总帽 `SSE_EVENT_CAP`=`JSON_CAP`（2MiB 字符口径，单行 `SSE_LINE_CAP` 256KiB 之外），idle/总超时+abort 竞速罩 body（R10-1 已落地）；✅ cards 留存有界：`normalizeTask`/`normalizeRecallItem` 移除 `raw` 字段、id/status/时间戳等字段截断限型（单卡 ~1KB 量级），张数帽 `CARD_CAP=1000`，超帽新卡不留存+`truncated=true`+结果 `cards_dropped` 计数明说，已留存卡更新不受限；默认总时限 1h（`DISPATCH_DEFAULT_TIMEOUT_MS`，显式 `timeoutMs:0` 才无限）（R11-2/R11-3② 已落地、R12 复评实证真闭）；✅ dispatch 侧小 chunk 长行拼接同源线性化（R12-1 已落地、R13 复评实证真闭，`SseLineBuffer` 单源）；cards_dropped/`cards_id_truncated`/truncated 成功与失败（清痕作废除外）同带明说、raw 事件收窄 ≤500 字符 preview（R12-2 已落地、R13 实证）；桥队列超限映射 stream-broken `oversize-body` 带 partial、流中取消带 partial 同 fetch 路（迁桥波） |
| connect pair（M9，POST 一次性配对码，**经原生桥**，迁桥波） | 配对码一次性+过期闸 | private-gate | 失败 token 不落盘 | ✅ 原生不跟随重定向（桥等义）；配对码不跨源转发；旧配置为飞书 session 时 pair 随 `credentials:'include'` 走 fetch 例外路径（见已迁桥口径） | ✅ 同 probe/tasks 口径（经同一 readJson/rawRequest 路径，R10-1 一并收口） |
| extraction LLM 抽取（M5） | 经 llm 出站，同聊天口径 | 私密暂停信号停抽取落盘 | 不另存 | 经 llm ✅ | 经 llm ✅（同聊天行） |
| embedding 模型文件 fetch（M2） | 本地资产加载，无凭据 | 不出设备（包内资产） | 不适用 | 本地资产，无凭据 | 本地资产 arrayBuffer+完整性校验，非网络面 |
| 原生语音识别 recognizeSpeech（M10+SecretaryPlugin） | 系统弹窗委托，无在途状态 | ✅ secretary 私密闸：私密开/未知拒绝明说（当场确认走证据绑定：新鲜证据对象才放行、布尔/过期/重放全拒，R7 架构席 P2-6 同步） | 识别文本只入捕获流程 | 系统服务委托：`EXTRA_PREFER_OFFLINE=true`（偏好非保证，无离线包仍可能联网，故私密硬闸在 JS 层） | 不适用（系统委托，无 HTTP body） |
| 原生 TTS speak（M10+SecretaryPlugin） | 无在途状态 | ✅ 同语音识别私密闸 | 不落盘 | 系统 TTS 引擎委托，可能联网取声，私密拒绝明说 | 不适用（系统委托，无 HTTP body） |
| 备份导出（M1 exportBackup + settings 备份区，Filesystem/Share/下载/复制文本） | 用户当场显式触发，无自动/在途出站；生成即明文快照，之后与库内状态脱钩 | ⚠️ 显式操作放行：私密开/闸未知不拦截导出（见下「备份面口径」），放行前提是明文警告当场明说 | ⚠️ 导出文件在 App 外，清痕不清导出文件（见下） | 无网络；**明文出设备**：`sa-memory-backup` schema 2 JSON + checksum（checksum 只检损坏/篡改，不是加密），拿到文件即可读全部记忆 | 不适用（本地生成；信封软上限 4MB 口径见 M1） |
| 备份导入（M1 importBackup，入境写入面，同表登记） | 预览→确认两段，确认才落库；门面 generation bump 作废在途旧 store | ⚠️ 不受 writePause 拦截（见下「备份面口径」）：显式导入是用户意志操作，与日常写入暂停分开 | 导入写入的记忆此后属清痕范围；备份源文件在 App 外，清痕不清源文件 | 无网络；不导入凭据/连接配置/聊天/秘书/日程，入境钳制同 §9.3（verified 不入境、conf 钳制、墓碑防复活） | 入境外层 16MiB 字节帽+逐条清洗（UI 粘贴/文件帽已统一 16MiB，R10 收口） |
| **原生桥 HttpStream**（`HttpStreamPlugin` start/cancel + `native-http.js`，R7 安全席 N4 登记） | 桥本身无代际概念：取消靠调用方 signal→cancel，代际/私密复检全在 JS 调用方（llm/providers/settings/sync/connect 各行口径）；在途请求被 cancel 后响应事件丢弃 | ⚠️ 桥本身无私密闸：私密/boundOrigin/redirect 策略全靠 JS 调用方，桥是任意 URL 出站原语（见下「桥面口径」受信边界） | 不落盘、不写日志；清痕不适用（在途请求靠调用方 abort，JS 已死时靠插件 destroy 清理） | ✅ 原生 `setInstanceFollowRedirects(false)` 不跟随，3xx 原样回 JS 分类，key 不跨源转发；只收 http/https，明文 http 被 network_security_config 拦（仅 localhost 放行） | 桥队列 2MiB 是在途窗口界非总量界；总量帽靠 JS 调用方逐块帽（上表各行），桥本身不设 body 总帽；队列超限错误带 detail 标记供 sync/connect 映射 oversize（迁桥波） |

**桥面口径（R7 安全席 N4 / 架构席 P2 登记，写死）**：

- **任意 URL 原语**：HttpStream 只导出 start/cancel 两方法（面窄），
  但参数全任意——任意 http/https URL、任意 method/headers/body、
  响应全量可读，绕过 WebView CORS。此前裸 fetch 受 CORS 预检 +
  跨源不可读约束；桥落地后，任一 WebView 脚本执行点即可绕过
  JS 层私密闸/boundOrigin/redirect 策略，读任意跨源与
  LAN/localhost 服务（明文 http 仍被 network_security_config
  拦、仅 localhost 放行）。这是为根治供应商 CORS 预检
  （x-api-key/Authorization 头不放行）付出的信任边界扩大，
  明说不藏。
- **调用方限定（现行，迁桥波更新）**：生产调用方五处，经
  `native-http.js` 的 `defaultFetch()`/`resolveOutboundFetch()`
  ——llm 聊天/发现、providers 发现、settings 测试连接/发现、
  sync flush/tasks/recall、connect probe/tasks/dispatch/pair
  （bearer 主路径）。新增调用方先在本表登记四闸。
- **受信本地代码口径**：桥的安全前提是 WebView 内只有 App 自有
  代码在跑——动态文本全走 textContent、innerHTML 仅静态图标/
  esc() 构建器（R7 安全席 grep 属实），当前无已知注入点。
  一旦出现脚本注入（XSS/远程内容执行），桥即成为绕闸出站
  通道，JS 层四闸全部失效；故「无注入点」是桥的承重假设，
  新增 innerHTML/远程脚本面须按改动出站面评审。
- **key 去向**：key/token/配对码只进请求头或 body 经桥传原生
  层，只去调用方选定的地址；不进 URL、不进原生日志（Java 无
  Log 调用）、不进事件回传（事件只带 status/响应头/chunk/
  错误类名与固定文案）。响应头全量回 JS（含 set-cookie 类）
  属受信面。桥无 cookie jar：依赖 cookie 的鉴权（connect
  飞书 session）不走桥，见下已迁桥口径例外。
- **重定向**：原生不跟随，3xx 原样回 JS——providers 分类为
  http 错误、llm 分类为 bad-response 不重试、sync/connect
  分类为 detail `http-3xx`（sync 队列留存、connect 不报
  connected），key/token/记忆 body/派单内容/配对码不跨源
  转发，与 `redirect:'error'` 等义。调用方传的
  `redirect`/`credentials` 字段被桥忽略，不得据此宣称桥面
  另有策略。

**sync/connect 已迁桥口径（迁桥波，取代 R7 未迁桥口径）**：
M7 sync（flush/fetchHostTasks/fetchHostRecall）与 M9 connect
（probe/tasks/dispatch/pair）默认出站走原生 HttpStream 桥，
与 settings 测试连接同通道、不受主机 CORS 头约束——「测试
通≠实际通」裂缝在 bearer 主路径已消。通道按请求解析
（注入 fetchImpl 优先不变；桥晚注入不被单例创建时间锁死），
`health.transport`/`syncState.transport` 明说当前通道
（`native-bridge`/`web-fetch`/`injected`/`none`；connect 未
配置报 `none`，判定单源 `outbound(init)`+`buildFetchInit`
同链，R16 P3）。旧三调用方同口径明说（R16 P3 五处一口径）：
llm `llm.transport` getter + 错误 `err.transport`、providers
发现结果/错误 `transport`（缓存命中未出站为 `null`）、settings
测试连接结果与发现 meta 带 `transportLabel` 人话标签；连接
中心健康卡呈现 connect 通道。桥与 fetch 皆无时
`resolveOutboundFetch` 报 `none` 且 fetchImpl rejected 明说，
不报 web-fetch 假绿。
两条例外明说不藏：① 桥不可用（Web 环境/插件未注册/非原生
平台）诚实回落全局 fetch，该面受主机 CORS 约束、transport
报 `web-fetch`，不得拿 Web 环境测试通过宣称真机桥面已通；
② connect 飞书 session 次选靠 WebView cookie jar、桥无
cookie 存储且忽略 `credentials`，该模式保留全局 fetch
（`credentials:'include'`，仍受 CORS 约束，transport 报
`web-fetch`），推荐改 token；sync 经 M9 飞书 session 时
既有口径本就不带 cookie（只取 CSRF 头），迁桥不改变此残差。
逐块帽/timer 罩 body/私密闸/错误分类语义不回归：桥队列
超限映射 oversize、挂死/取消经 abort→cancel 原生同口径
settle、桥异常类名细分 refused/dns/tls/reset 供诊断、401/
404/3xx 分类同 fetch 路（3xx detail 由网络类改为 `http-3xx`
明说）。对抗套件 `tests/sync-connect-bridge.test.mjs` 覆盖
选择/降级/灌入/挂死/取消/分类/私密闸。**真主机联调与
真机仍未做**：迁桥消的是通道裂缝，不等于主机已通，联调
须单独验 sync/connect 两面真链路。

**sync/connect body 帽口径（R10-1，已落地，集成回核）**：
两面响应 body 统一收口 `readBodyCapped` 逐块帽（sync
`SYNC_RESPONSE_MAX_BYTES` 2MiB、connect `JSON_CAP` 2MiB，
同口径；dispatch 错误体 2MiB、无流式兜底 8MiB）+ 超时
timer/共享 abort 竞速罩 headers+body 读取全程（headers 后
不清 timer，body 慢滴/挂死在 timeout 内 settle 并分类
报错）；connect dispatch 流式 `dataLines` 累积总帽
`SSE_EVENT_CAP`=`JSON_CAP`（2MiB 字符口径，单行帽
`SSE_LINE_CAP` 256KiB 不等于事件总长帽，超限明说拒绝
带 partial）。主机为用户配对受信端不豁免（填错地址/主机
被攻陷/LAN 中间人与 R9-1 同威胁模型）。迁桥波帽口径未
回潮（桥队列 2MiB 窗口界与逐块帽同值、超限映射 oversize
同分类，对抗套件实证）；帽与迁桥落地均不等于真主机已通，
真主机联调/真机未验照旧记账。

**E1 杀进程窗口（R7 安全席 P2 明说）**：discover 落盘的回滚写
覆盖取消/私密复合与回滚写自身失败，但覆盖不了进程死亡——
杀进程恰落在 discover 列表已落盘（set 完成）与私密 save/
回滚写之间时，重启后可能出现「私密关 + 这次拉到的远程模型
列表在盘上」的组合，事后无自动纠正。窗口为原生 IPC 量级
（毫秒级），概率低但不为零；用户侧恢复路径是重新保存一次
模型配置/重新开私密。此窗口真机时序未验，照旧记账，不宣称
落盘窗口已全闭环。

**备份面口径（R6 架构席 P2-4 / 安全席 E3 登记，写死）**：

- **导出是明文出设备面**：五路去向——原生 Filesystem DOCUMENTS（公共
  目录，文件名 `super-agent-memory-backup-<日期时间>.json` 可预测）、
  CACHE+原生 Share（用户存到 App 外）、Web Share、浏览器下载、复制
  备份文本（进剪贴板）。任一路成功即记忆明文离开 App 保护范围；
  分享取消/全失败必须明说还没导出，文本兜底常驻，不假报已保存。
- **私密口径**：导出/导入是用户当场显式操作，私密模式开/闸状态未知
  都不拦截（与语音当场确认证据放行同属当场意志操作），但放行
  前提是当场明说明文警告：备份是明文、拿到文件可读全部记忆、妥善
  保管、存到 App 外才算数。**现状残差**：基线 `3d1683a` 的 UI 尚无
  明文警告文案（R6 安全席 E3），「不含 API Key」文案亦未加边界——
  stripSecrets 剔凭据字段、墓碑抹明文，但记忆原文照录，用户把 key
  记进记忆则原文随导出；R6 起白名单导出+stripSecrets 纵深，`device_id`/origin 不随备份外发，
  UI 明文警告已落地（集成回核）。
- **清痕口径**：clearTraces（session/all 两档）只清 App 内数据，
  **不清已导出的备份文件**（DOCUMENTS/分享目标/下载目录/云盘/剪贴板
  里的副本都不在清痕范围，须用户自行删除）；CACHE 兜底副本在 App
  缓存区、随卸载/系统清缓存消失，清痕不承诺删它。清痕报告与隐私
  文案不得让用户以为清痕后备份也消失。
- **导入写入面与 writePause 边界**：writePause（私密开/闸未知）暂停
  的是日常写入——`add/correct/approve` 不落记忆；`exportBackup/
  importBackup` 不查 writePause，私密态下显式导入照常写库。这是
  有意边界（用户当场意志操作 vs 自动/日常写入），不是漏闸；但 UI
  须明说「私密暂停期间导入仍会写入」，不得让「记忆写入已暂停」文案
  与导入结果自相矛盾。UI 已明说此边界（R6 集成回核）。replace 导入整库替换且抹本机墓碑（已忘内容可能随
  备份复活），UI 替换语义须警告此后果（R5 记账延续）。


## 5. 模块间依赖图（无环，箭头=依赖）

```
errors.js ◀── M1/M2/M4/M5/M6/M7/M8/M9/M10（M3/M11/M12 不直接依赖）
security(M8) ──▶ errors
storage(M1) ──▶ errors, security(桥+判据单源)
embedding(M2) ──▶ errors
recall(M3) ──▶ security(isSecretLike)        （纯函数，零 IO）
governance(M4) ──▶ errors, security(判据单源), storage(cyrb53/itemHash/Lamport 顶)
llm(M6) ──▶ errors, security, providers(M11 目录/发现/readBodyCapped/SseLineBuffer R12-1), native-http(M12 defaultFetch)
providers(M11) ──▶ security(isSecretLike/validateEndpoint 单源), native-http(M12 defaultFetch)
native-http(M12) ──▶ （无模块依赖；Capacitor HttpStream 桥/回落全局 fetch）
extraction(M5) ──▶ errors, security, llm（chat 经 configureExtraction 注入组装）
sync(M7) ──▶ errors, security, governance(thash/lamportHealth), storage(队列/口径单源),
             providers(M11 readBodyCapped/cancelResponseBody，R10-1 新增边、R11 登记),
             native-http(M12 resolveOutboundFetch/队列超限标记，迁桥波新增边)
             ┄▶ connect(M9) 仅运行时注入 configureSync({connection})，非 import 边
connect(M9) ──▶ errors, security, connect/ 九子模块,
                native-http(M12 resolveOutboundFetch，迁桥波新增边；工厂组装层解析通道)
  connect/* ──▶ errors, security, connect/constants 与彼此纯函数层（无环）；
                其中 connect/http、connect/dispatch 另 ──▶ providers(M11
                readBodyCapped/cancelResponseBody，R10-1 新增边、R11 登记；
                dispatch 另用 SseLineBuffer，R12-1 同边扩面、无新边)，
                并 ──▶ native-http(M12 队列超限标记，迁桥波新增边)
secretary(M10) ──▶ errors, security
settings 组件 ──▶ llm 门面, providers(M11：settings-config 用
                  readBodyCapped/cancelResponseBody/authHeaders、
                  settings-provider 用 discoverModelsPure/providerById),
                  native-http(M12 defaultFetch), security, sync 门面,
                  storage(M1：settings-backup 用 BACKUP_MAX_OUTER_BYTES
                  备份帽常量单源，R11-3④ 新增边、集成登记)
门面 memory.js ──▶ storage, embedding, recall, governance, extraction,
                  llm(私密信号/chat 注入), security, sync(入队)
门面 llm.js ──▶ modules/llm + modules/extraction re-export
门面 api.js ──▶ modules/sync re-export，另组装 configureSync 注入
                  connect+storage+security
门面 embed.js ──▶ modules/embedding re-export
门面 secretary.js ──▶ modules/secretary + storage + memory 门面组装
```
依赖图与实现对账口径（R10 补齐，R11 全对账）：以 `node scripts/import-graph.mjs` 无环 + 各文件 import 头为准（R11 已逐文件 grep 核实，基线 `a1d8f7f`），新增跨模块边先登记本图再上线。`readBodyCapped` 寄居 M11 使五处外部消费者各多一条 providers 边——llm→providers、settings（settings-config/settings-provider）→providers、sync→providers、connect/http→providers、connect/dispatch→providers（后三条为 R10 修复波新增、R11 补登记，连续第二波差一截后本波清零）；llm/providers/settings→native-http 为已登记边（`defaultFetch` 三处调用方 grep 属实）；迁桥波新增 sync→native-http、connect→native-http、connect/http+dispatch→native-http（队列超限标记）三边，本图同波登记，`resolveOutboundFetch` 调用方 sync/connect 两处。helper 迁 M12/独立件时本图与 §4 M11 清单同步改（P3 记账见 §4 M11）。R12-1 `SseLineBuffer` 同寄居 M11、消费者 llm+connect/dispatch 两处，均为既有 providers 边扩面、无新跨模块边，本图已同波登记。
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

## 9. R2/R3 修订口径（v2 新增、R3 销账；「实现中」= 尚未落地，不得宣称已通）

### 9.1 佐证渠道与自动转正（M4 governance）

- `evidence` 是**派生值**：等于计入佐证的独立来源数，由本机记账的
  `evidence_sources`/`evidence_days` 推出；条目自报的 evidence 数值不采信。
- **传输渠道不计独立佐证**：`import`/`sync` 是同一内容换管道回来（导出再
  导入、主机回声、分享捕获），`test` 是测试渠道，三者都不是认识论独立
  来源，**不得计入 evidence_sources 的独立计数**。同一句原话/同一个模型
  幻觉经 dream 蒸馏、llm-extract、import 三条管道回来仍是一份证据。
- **自动转正须 trusted 参与**：candidate 自动转正除佐证数/天数/conf/无冲突/
  无有害 flag 外，还须佐证中至少含一次 trusted 来源（manual/chat-rule/
  本机 undo-restore），或等价地不可信认识论来源（dream/llm-extract）合计
  只算一类。零 trusted 的不可信拼凑永不自动转正，只能进面板人工 approve。
- 同源重复零增益：同一来源同文重复 admit 不增加 evidence、不刷佐证日；
  未知来源一律折叠为 unknown，不靠换名刷独立性。
- 状态：**已落地销账**（R3 复评探针切断：dream+llm/import/sync/test
  任意拼凑跨天永不转正，正路 dream+manual 跨天吸收转正正常；对抗用例
  入仓 governance/sync tests）。R3 追加背书绑文本与存量自洽校验，
  见 §9.11。

### 9.2 undo-restore 来源与入境降级

- `undo-restore` 是**本机用户意志**枚举：用户在本机撤销 forget/纠正恢复时
  由本机 admit 路径产生，属 trusted。
- **入境一律降级**：sync/import 远端 payload 自报 `source:'undo-restore'`
  按不可信处理——强制 candidate、verified=false、conf 钳不可信上限，
  且**不删墓碑、不复活已忘条目**（墓碑碰撞只认本机 origin）。
- 状态：**已落地销账**（R3 复评：sync/import-merge/import-replace 三路
  undo-restore 入境复活墓碑全切断，对抗用例入仓）。

### 9.3 sync/import 入境钳制（M7 sync + M1 storage 同口径）

入境（sync mergeRemote、storage importBackup）统一钳制，两个入口同口径、
不许一处钳一处漏：

| 面 | 口径 |
|---|---|
| 不可信来源（dream/llm-extract/import/sync/unknown/undo-restore） | 强制 candidate、conf ≤0.6、无转正形状豁免（evidence/佐证日/来源自报不豁免） |
| evidence | **钳 1**；evidence_sources 只记条目自身来源、evidence_days ≤1（入境日），自报佐证全丢弃 |
| version（Lamport） | 相对窗上限：超过本地 lamport + 1e6 拒绝/钳制并计数明说；import 与 sync 同窗；持续贴上限棘轮须有绝对上限或速率约束（目标口径） |
| verified | **不随远端自报**：远端条目 verified 一律 false，本机面板确认后才 verified（manual 跨设备保真也不例外） |
| flags | 入境重算（secret-like/absolute-rule/harmful-suspect），manual 冒充+secret 文本同样降级 |
| id/vec | id 长度上限、vec.d 长度与 dim 一致性校验，超限拒绝计数（防存储 DoS） |
| 墓碑同文 thash（R4 P1） | sync 与 import 同口径：入境条目文本 thash 撞墓碑一律挡、不删墓碑（import 异 id 同文同挡、不分 source；sync 同 id 挡，异 id 同文 manual 仍放行=已明说信任边界，见 §9.11）；异文高 version 才算墓碑后新建并清墓碑 |
| valid_until | state-fragment 钳 created+7d（admit/sync/import/govern 四处同口径）；已过期入境即 expired；非法值（0/负/字符串/NaN）在场按已过期处理（sync 记 0、import 记入境时刻，均为过期标记），不洗成 null 永生；缺失/null 才无过期（state 除外） |

状态：**已落地销账**（R3 复评：import version 毒化拒绝计数、verified
不随远端、Lamport 绝对顶 1e8、`sanitizeRemoteItem` 无免钳制开关均切断；
R3 线 H/I 补 valid_until 三入口同钳，对抗用例入仓 sync/governance/
storage tests）。棘轮仍可贴窗推进至绝对顶，饱和降级口径见 §9.11。

### 9.4 远程 trusted 冒充的信任边界（明说，不假装防住）

- 跨设备保真靠 `source` 自报：远端自报 `manual`/`chat-rule` 当前可直达
  active。这是**已接受的信任边界**：配对主机被攻陷 = 该通道失守，客户端
  无法区分「真主机转发的用户原话」与「攻陷主机伪造的 manual」。
- 边界内的硬约束：① verified 不随远端（§9.3，面板确认才 verified）；
  ② undo-restore 不在保真集内（§9.2 入境降级）；③ secret/absolute/harmful
  flags 入境重算，冒充 manual 的有害文本仍被 flag 拦召回/转正；
  ④ token 只发用户自配主机，公网形态强 token+https（M9 契约 §1）。
- 任何文案/汇报不得把本边界说成「已防远程注入」；防的是不可信来源
  放大器（dream/llm/import/sync），不是已配对主机的完全攻陷。

### 9.5 M10 secretary 章节（v2 补齐，此前契约无 M10）

落点 `src/modules/secretary.js` + 原生 `android/.../secretary/*`。
职责：提醒/任务/确认队列/通知与分享捕获/小组件与快捷动作的本机秘书层；
记忆写入经门面 sink 分级（分享 note 按 import 候选，不直达 active）。

- **水合守卫**：未 load 先写一律显式抛错（createReminder/Task/captureText/
  enqueueConfirmation/setNotificationPrefs/ingestNotifications 全覆盖），
  不许以空状态覆盖持久化；load 损坏后写抛 store-corrupt 且原文保留；
  tick 未 load 返回 warning 不执行。`syncNativeAlarms`/`tickTasks` 同守卫
  （未 load 不得下发空闹钟表清掉原生闹钟）——R3 复评守卫全枚举切断，
  **已落地销账**；未 load 抛错码 `secretary/not-loaded`（R3 P2 语义
  修正，errors.js 枚举并入待协调者，值已冻结）。flush 未 load 静默
  OK 且不覆盖旧数据（R3 实测），口径明说于此。
- **落盘诚实**：flush 失败 reject 明说未保存，不假成功；drainNative 两阶段
  ack（落盘成功才 ack 原生捕获，失败保留待重试）。
- **分享上限**：captures ≤500、单批 ≤10 张、单图 ≤20MB、单批 ≤50MB、
  附件总量门槛 200MB（按批后总量判定为目标口径），超限整批拒绝并明说；
  图片 note 长度截断与文本分享同口径（4000）。保险箱 RMW 走事务锁。
- **原生入口限频**：SecretaryActionActivity 只认自家四动作
  （capture/voice/photo/today 白名单），未知动作不拉起 MainActivity；
  1.5s 限频防任意 App 反复前台劫持/灌 captures（代码已落地、
  **真机未验**，不冒充已通，见 §9.8 同批验收）。
- schema 版本化：不认识的 schema 隔离不毁原文，并预留 migrate 路径
  （当前无迁移路径为已知残差，升级锁死风险明说）。

### 9.6 clearTraces scope=all 状态失效口径（M8 security + 装配层）

- `clearTraces({scope:'all', confirm:true})` 必须真清：记忆库、秘书数据、
  附件、API Key/token、连接配置、同步队列、未知未来键（原生+localStorage
  双面），报告三本账（清了什么/残差什么/verified 回读结果），
  keys() 不可用或秘书清理缺失时 verified=false 明说。
- **状态失效是完成条件**：清后全部内存态（memory db 单例、llm cfg 缓存、
  secretary state、connect/sync 配置、storage/secureStore 缓存与 pending
  队列）必须失效，或强制重启 App 后才可报 verified；否则切后台 flush
  会把已清数据写回——那是假成功。设置页对 scope=all 不得走「只清聊天」
  的 removed 分支报 ok。
- 状态：装配层真接线+状态失效**已落地销账**（R3 复评探针+读码属实：
  props 透传 scope、assembly 先失效内存态再后端全清、flush 复扫）。
  R3 残差（清痕在途写代际、原生 clearAll 通知/小组件/闹钟账目）归
  R3 修复线另行收口，真机全清验收未做，不冒充已通。clearAll 删
  Keystore 密钥+WAL checkpoint 为纵深项，残差明说。

### 9.7 私密闸 fail-closed（全仓同口径）

- 单一真相源 `llm_cfg.privateMode`（M6 落盘）。出站面：M6 chat 远程发送、
  M7 sync flush、M9 connect dispatch/recallHost，同一闸。
- **失败方向为关**：解析失败/未水合/水合失败/读抛错/配置形状非法时，
  出站一律**拒绝并明说**（`gov/rejected`，detail=`private-mode-unknown`，
  原因可读），绝不默认放行；确认开启 detail=`private-mode-paused`；
  只有确认关闭（已水合+可解析+privateMode≠true）才放行。
- M9 `connection.privateMode` 对 unknown 返回 true，M7 sync 同闸暂停
  （队列留存）；health 明说 private_mode_paused/unknown/reason。
- 状态：**全仓已落地销账**（R3 复评：M6/M7/M9/M8 私密闸 fail-closed
  全线探针切断，解析失败/未水合/读抛错一律 unknown 拒绝出站）。
- LAN http 本地端点同口径明说：Android cleartext 仅放行 localhost，
  局域网 http 真机大概率被原生层直接拦截；M6 本地端点与 M9 连接 warning
  文案一致，解决路径 HTTPS（tailscale serve）/Tailscale 地址。
  M9/M6 两侧文案均已落地销账（R3 复评确认）。

### 9.8 drainNative / governNow 触发口径（装配层）

- `secretary.drainNative()` 必须有 app 层触发：secretaryReady 后 +
  回前台各 drain 一次并刷新计数；分享/小组件/通知原生捕获只进不出
  （死信箱）与 R1 sync 队列未接线同型，按 P0 记账。
- `governNow()` 周期触发：启动预热 govern 之外，须有周期/回前台触发，
  或在契约明说「只靠启动预热」并接受候选过期/转正延迟——二选一，
  不许无触发又不声明。
- 状态：**已落地销账**（R3 复评：secretaryReady 后 drain、回前台
  drain+tick、app 启动 drain、governNow 6h 周期双触发均真接线，
  drain 失败明说保留重试）。

### 9.9 M9 connect 拆分与状态机（指针）

M9 细节以 `docs/connect-contract.md` 为准（v2 同步）：1524 行单文件拆为
工厂组装 + `connect/` 九子模块，导出 API 不变；状态转移显式转移表 +
守卫（非法转移 `connect/bad-transition` 拒绝明说，异步回写拒绝计数）；
私密闸 fail-closed（§9.7）；LAN http 明说（§9.7）。

### 9.10 连接口径：后端零特供（2026-12-21 16:07 用户拍板，指针）

- super-agent 后端**不为 mobile 搞专用适配层**：M7 sync / M9 connect
  直接复用 Workbench 前端同一套 API（`POST /api/chat/stream`、
  `GET /api/tasks`、`GET /api/tasks/pending`、`GET /api/memories/recall`，
  已核实存在，401 鉴权 admin token/飞书 session）；不新增
  `/api/mobile/*` 特供路径、不为 mobile 分叉响应形状，差异在 App 侧
  归一化。端点逐项盘点（调用方/分类/现状/鉴权）见 connect 契约 §0.1。
- 只补通用缺口且做成任何第三方客户端可用的通用能力，共四项：
  ① 设备配对 token（`POST /api/pair` 提案，替代借用 admin token/
  飞书 session；一客户端一凭据、作用域最小化、可单独吊销、有过期，
  同走 Bearer 头、现有端点零改动）；② 服务绑定与 Tailscale 可达
  （家里 Workbench 绑 `127.0.0.1:8765` 为部署卡点，改绑+鉴权或
  `tailscale serve`，对所有客户端通用）；③ 推送唤醒（提案，未定
  端点名，App 零调用，现轮询降级明说）；④ 记忆增量同步游标/墓碑
  （`POST /api/memories/sync` 提案，见 M7 节，游标未闭环明说）。
- 未实现一律标「提案」：App 侧 404 明说留队/引导手动兜底，不假成功。
  路线图口径（双层产品不变、四项缺口与部署三档关系）见
  `docs/capability-roadmap-muse-benchmark.md`「连接层口径」节。

### 9.11 R3 修订口径（信任最后一公里，线 H 落地）

- **背书绑文本不绑 id**：`evidence_ledger` 每条记账带
  `thash=memoryTextHash(被背书文本)`（M4 导出单源）。文本变更后
  thash 不符的记账作废：correct 改文当场清除旧记账、只留新文本
  correct 记账；sync merge 胜出换文不继承本地 ledger/evidence_days，
  按 `via=sync` 重种子（同文才保留且只留 thash 相符者）；govern
  合并副本只并入 thash 与胜者文本一致的记账。correct 精确合并到
  candidate 时该条转 active+verified，不留
  candidate+verified+conf0.95 不一致态；存量不一致态 govern 收口
  （摘 verified、conf 钳回来源 cap）。
- **存量自报自洽校验**：govern/normalize 对 ledger 与 verified 做
  状态机自洽校验——candidate 挂 foreign trusted admit 或
  approve/correct 记账、非 manual 的 approve/correct、foreign 来源
  的 import/sync/migrate/legacy 种子、未来/非法日期记账一律丢弃；
  verified 豁免须 active 且有绑当前文本的 manual
  approve/correct 记账（或 foreign manual admit 吸收确认、或 manual
  本人条目 migrate/legacy 种子且无强制候选 flag），无佐证摘
  verified 后按未 verified 钳 conf/降非法 active。secret-like
  manual 自报 verified 无 approve/correct 记账降 candidate。
- **本机文件信任边界（明说，不假装防住）**：自洽伪造（active +
  manual/approve 全套形状齐全的 ledger）与真记账在本机 db 文件内
  不可区分；本机加密库文件被攻陷 = 该面失守，与 §9.4 远程 trusted
  冒充同级。防的是不一致自报与跨渠道/换文借背书，不是文件级攻陷。
- **manual/chat-rule 撞墓碑收紧（二选一落地口径）**：sync 入境
  version 严格大于墓碑且文本 thash 与墓碑不同才算墓碑后新建；
  同文高 version 一律挡且不删墓碑（source 自报冒充不了用户重述，
  本机重述走本机 admit）。墓碑无 thash（expired 自然过期）只比
  version。undo-restore 入境仍一律不复活（§9.2）。**R4 补齐
  import 同口径**（此前 import merge 只比 version，同 id 同文
  manual/dream 高 version 经备份复活且与墓碑共存）：import 入境
  条目撞任一墓碑 thash（同/异 id、不分 source）一律挡，异文高
  version 清墓碑；replace 同过滤。选边明说：sync 异 id 同文
  manual 撞墓碑仍放行（跨设备保真信任边界 §9.4），import 更严
  （备份文件无保真理由）；本机已 active 的同文条目不因导入墓碑
  异 id 删除（本机用户意志优先）。
- **判据单源**：ABSOLUTE/INJECTION/STATE 三正则与 secret 补充表
  （证件/银行卡/验证码/长随机串/短标签值）单源在 M8 security
  （`ABSOLUTE_RULE_RE`/`INJECTION_RE`/`STATE_FRAGMENT_RE`/
  `SECRET_SUPPLEMENT_RES`），governance/sync/storage/extraction/
  secretary 引用之，不再持镜像。STATE 取原 M4 超集版（多拦
  「运行中…版本/模型/进程」「监听/占用端口」）。extraction 情绪
  状态 trivial 判据与 secretary redactSensitive 打码表是不同判据/
  用途，明说保留本地。
- **Lamport 饱和降级明说**：时钟到绝对顶 1e8 饱和不回绕，新写
  version 不再递增，裁决退化 updated→origin tie-break；墓碑与
  item 同 version 共存时墓碑胜（防复活优先），同 version 异文走
  影子 candidate 面板裁决。`lamportHealth(db)`（M4 导出、M7
  re-export）暴露 `{lamport, lamport_max, lamport_saturated}`，
  门面 stats/health 应透传明说（装配侧接线为残差）。
- **sync 二次 configure 水合竞态**：水合本地累积+代际守卫，旧水合
  不覆盖新状态，水合期缓冲 op 由新轮重放不丢；save/clear/flush
  等当前轮水合完成再执行。
- **M5 转发/引用降档**：转发/引用/转述前缀的规则抽取降 import 档
  （`extractByRulesDetailed` 返回 `[{text, source}]`，旧签名
  `extractByRules` 只返回 chat-rule 档不冒充用户原话）；LLM 抽取
  转发整段候选带 `source='import'`。装配层切 detailed 并按档 admit
  为残差（切前转发内容不落记忆，安全方向）。
- 模块头注释冻结 v1→v2：M1–M8 已全部改 v2（R4 核：M2/M3/M6 此前
  已改、本条旧述「仍标 v1」已反向过期，storage 头本波改 v2）；
  M9 connect/M10 secretary 头注释尚无契约版本标注，归各自模块线
  收口（残差明说）。
- **providers 收录（R4）**：M11 节+出站面清单见 §4 M11；key 绑定
  来源与 discover 代际/私密复检为 P0 不变量，对抗用例入仓
  tests/providers.test.mjs。
