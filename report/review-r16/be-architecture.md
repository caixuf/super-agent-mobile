# 后端架构与状态机席独立复评 R16（super-agent-mobile @ 42eae2d）

评审席：架构/状态机（换人复评，双席合同 ≥9.5，本席独立打分）。
方法：读 R15 架构席报告（9.5 守线，P3 计时假红+记账延续）；
`git diff ecd361c..42eae2d` 后端面全量审（sync/connect/connect-http/
connect-dispatch/native-http、build.gradle、keystore 两脚本、
verify-apk、契约三份）；桥面五处调用方 grep 对账；import-graph
自跑；探针 /tmp/r16probe2.mjs（未配置 health.transport）；全量
测试自跑。未改源码、未碰设备。

## 结论先行

**整体 9.5 / 10（R15 9.5 → 9.5），守线达标。** 本轮增量两件
都做在架构正道上：① sync/connect 迁原生桥——新边三条
（sync→native-http、connect→native-http、connect/http+dispatch→
native-http 队列超限标记）同波登记后端契约 §5 依赖图+四闸表
「已迁桥口径」+connect 契约，R7 未迁桥 P2 账正式销账（历史
语境残留已标注）；通道按请求解析不被单例创建时间锁死、注入
优先不变、飞书 session cookie 例外明说不盲迁、transport 三值
（sync 另 none）诚实暴露回落，桥队列超限 detail 常量单源映射
回 oversize 同分类不误报。② E4 构建链——versionCode 提交数
派生+无 git 显式失败不回退 1、release 自用 signingConfig+
debuggable 显式、verify-apk 进 npm test 默认链末环 --require、
keystore 仓外加密备份+恢复演练登记，边界（自用非分发、离机
托管未闭、旧包处置未闭）docs 明说不冒充。无 P0/P1/P2、无一票
否决。必须改 **0 条**；新抓 P3 四项（transport 双判定源、
旧三调用方无 transport 明说、versionCode 派生脆弱面、secretary
组件头陈旧）+记账延续。

## 测试数字（本席实跑，非引用）

| 项 | 结果 |
|---|---|
| `node --test tests/*.test.mjs` | **813/813 pass**（51s），与基线宣称一致 |
| 增量子集 sync-connect-bridge+native-http+dom-e4 | 46/46 pass |
| `node scripts/import-graph.mjs` | exit 0，无环 |
| 本席探针 | 未配置（unpaired）health.transport='native-bridge'、configured=false（见 P3-1 附带） |

## 本轮增量判定

**sync/connect 迁桥** ✅：`resolveOutboundFetch` 落 M12 单源，
`defaultFetch` 改为其投影（旧三调用方零改动）；sync `outbound()`
注入>桥>Web 回落>none 四态齐全且无 fetch 环境保既有 no-fetch
分类；connect 工厂层解析、http/dispatch 子模块只多一条标记
常量边、ctx 注入面不变，状态机转移表未动。飞书例外判定在
fetchImpl 层按 `init.credentials==='include'`（fetchInit 单源
置位，probe/tasks/dispatch/pair 全经 fetchInit，grep 核实无
旁路），pair 旧飞书配置走例外、配对切 bearer 后走桥，契约
写明。3xx 由网络类改 http-3xx 明说、桥异常类名细分
refused/dns/tls/timeout/reset、oversize 四处映射同口径，
对抗套件 16 例覆盖选择/降级/灌入/挂死/取消/分类/私密闸
（私密开零桥 start 双面实证）。sync 经 M9 飞书 session 不带
cookie 的既有残差契约明说未被迁桥掩盖。

**桥面五处调用方** ✅ 登记与实现一致：llm（defaultFetch）、
providers 发现（defaultFetch）、settings 测试连接（defaultFetch）、
sync（resolveOutboundFetch）、connect（resolveOutboundFetch），
四闸表「调用方限定（现行，迁桥波更新）」五处与 grep 逐一对上，
无第六处生产调用方。受信边界/无注入点承重假设随调用面扩大
同波重申。

**E4 构建链** ✅：versionCode 派生失败显式抛 GradleException
不静默回退（降级洞不重开）；release 同证书保 install -r 数据、
debuggable=false 堵 run-as，自用边界三处明说；verify-apk
--require 进默认链消 SKIP 假绿，docs 明说验现存包证书不证
资产新鲜；keystore 备份口令 X25519 包裹不落明文、加密后内存
回读对 sha256、默认拒覆盖，恢复演练登记。dom-e4 6 例静态
对账+包裹往返/错钥/篡改必红。

**契约一致性** ✅：后端契约文首迁桥波段、四闸表四行+桥行、
已迁桥口径专节、§5 依赖图三新边、connect 契约 health 字段+
出站通道节，全部同波；「未迁桥」残留仅历史语境且标注以新
口径为准。连续第五波同波同步。

## 新抓清单

### P0/P1/P2

无。必须改条数：**0**。

### P3

1. **transport 双判定源**：health.transport 按 `cfg.auth===
   'feishu-session'` 判定，实际通道按 `init.credentials===
   'include'` 判定——当前等价只因 fetchInit 是唯一置位源；
   将来新增不经 fetchInit 的出站面或 pair 过渡态，两源可
   静默分叉（报 native-bridge 实走 web-fetch 或反之）。
   建议收敛为单一谓词（如通道解析函数同时产出 transport
   与 fetchImpl，sync outbound() 已是此形态，connect 对齐）。
   附带：未配置 unpaired 时 transport 报 native-bridge
   （本席探针实证），是「若出站将走的通道」而非当前通道，
   契约「当前出站通道」措辞与实现差一截，建议明说或未
   配置报 none。
2. **旧三调用方无 transport 明说**：llm/providers/settings
   仍走 defaultFetch 静默回落——真机桥插件失效时 settings
   测试连接回落 Web fetch 受 CORS 约束却不自报通道，
   「明说回落」只做了新迁两面，五处两口径。存量面本波
   不一致被放大，建议三处改 resolveOutboundFetch 并在
   测试连接结果/诊断面带 transport（不阻塞守线）。
3. **versionCode 派生脆弱面**：提交数单调只在线性无改写
   历史成立——rebase/squash/浅克隆后计数可倒退或碰撞，
   系统将拒装新包或同号异包；`SA_VERSION_CODE` 覆盖无
   正整数校验（非数字抛原始异常、0/负数直达 AGP）。
   另：出货包 versionCode 22 为提交前构建，基线提交
   42eae2d 重打得 23（HEAD 计数实测 23），「同提交重打
   可复现」成立但出货包本身不可由其提交复现，docs 未
   点破这一截。建议覆盖口校验+改写历史时的人工抬号
   口径落字。
4. **secretary/tasks 接缝陈旧与双真源**：components/
   secretary.js 头注仍写「M10 尚未落地（src/modules/ 无
   secretary.js）」，与现实（M10 已落地、门面 src/secretary.js
   组装注入）矛盾，接口假设声明已成误导文档。任务数据双
   真源延续：tasks 组件 sa_tasks_v1 localStorage 明文自有
   键 vs secretary kv（M1 加密后端）自有 tasks，靠
   app/counts.js 单源计数+localTaskItems 适配+勾选回写
   缝合——计数口径已收敛（needYou 单定义、角标对账），
   但明文/加密两档存储与双写面仍是架构债，建议头注
   更正随下波、双真源合并排期明说。

记账延续：providers 寄居 helper 三件（readBodyCapped/
cancelResponseBody/SseLineBuffer，949 行中约 180 行，五处
外部消费者边）——本波未往 providers 加传输件，R15 条件④
未触发；但迁桥波同批消费者已新增 native-http 边，本是
helper 迁 M12/独立件的最佳窗口而未用，下次再动这批
消费者时应一并迁出。oversize 映射文案四处复制（常量已
单源、文案未）。npm test 末环耦合仓根现存 APK：全新
克隆无包链红（设计内明说，防假绿代价，记账不扣）。
dispatch catch 零值噪声、source='none'、guard.dispose
手工契约、共享 abort 样板、patrol 上屏、cfg 镜像、
bench 未入仓、ORT 哈希、keyFp 碰撞、同形字枚举、scrub
投影重建、浅冻结补冻视图、import-graph 三份扫描器、
计时断言阈值（本波全量首跑即绿）延续。

## 模块逐件架构分（R15 → R16）

| # | 模块 | R15 | R16 | 判语 |
|---|---|---|---|---|
| M1 | storage.js (2155) | 9.5 | **9.5** | 本波未动 |
| M2 | embedding.js (617) | 9.4 | **9.4** | 本波未动，垫底之一 |
| M3 | recall.js (401) | 9.4 | **9.4** | 本波未动，垫底之一 |
| M4 | governance.js (2195) | 9.5 | **9.5** | 本波未动 |
| M5 | extraction.js (459) | 9.5 | **9.5** | 本波未动 |
| M6 | llm.js (1682) | 9.5 | **9.5** | 本波未动；transport 未明说记 P3-2 |
| M7 | sync.js (1315→1352) | 9.5 | **9.5** | 迁桥四态通道+oversize 映射+transport 明说，R7 账销 |
| M8 | security.js (1244) | 9.5 | **9.5** | 本波未动 |
| M9 | connect.js (845→881)+子模块 (dispatch 390/http 312 等) | 9.5 | **9.5** | 迁桥+飞书例外+类名细分，状态机未动；双判定源记 P3-1 |
| M10 | secretary.js (1346) | 9.5 | **9.5** | 本体未动；组件头陈旧/双真源记 P3-4 |
| M11 | providers.js (949) | 9.5 | **9.5** | 本波未动；helper 寄居记账延续（最佳迁出窗口未用） |
| M12 | native-http.js (318→343) + HttpStreamPlugin.java | 9.5 | **9.5** | resolveOutboundFetch 单源+超限标记，defaultFetch 投影化 |
| — | 构建链（build.gradle/keystore/verify-apk） | — | **9.5** | E4 能清项清、边界明说；派生脆弱面记 P3-3 |
| — | **整体** | 9.5 | **9.5** | **守线达门槛**，无 P0/P1/P2，必须改 0 条；R7 未迁桥账销账，新抓 P3 四项+记账延续 |

## 复评条件

本席 9.5，达双席合同线。后续波次守线条件（P3 不阻塞，
回潮才扣）：①契约同波同步保持（连续五波），新跨模块边
先登记 §5；②新增出站面必须登记四闸+transport 明说，
旧三调用方补明说后五处一口径；③transport 判定收敛单源
（P3-1），新增不经 fetchInit 的 connect 出站面先对齐；
④helper 寄居 M11：下次再动 sync/connect/llm/settings
任一消费者或往 providers 加传输件前先迁出，无评估续加
按架构债累积扣分；⑤versionCode 改写历史/覆盖口径落字
（P3-3）；⑥secretary 组件头更正、任务双真源合并排期
明说（P3-4）。已知残差明说：真机未验（当前包真机/模拟器
证据为零、桥路真机、cancel 时序）、真主机联调未做（迁桥
消通道裂缝≠主机已通，配对/同步端点提案未实现）、E4 旧包
处置+离机托管未闭、patrol 不上屏、耗时阈值宽松。
