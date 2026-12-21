# 后端架构与状态机席独立复评 R8（super-agent-mobile @ 652a217）

评审席：架构/状态机（换人复评，双席合同 ≥9.5，本席独立打分）。
方法：读 R7 架构席报告（9.4，两 P1 + P2 六组，复评条件两条）；
自写探针 /tmp/r8probe.mjs、r8probe2–5.mjs（未改仓内代码）跑
变体：桥无消费快流/读一块后停滞、done/error 先行、预 abort/
addListener 挂起期 abort/start 挂起期 abort/headers 后 abort、
二次消费/并发 read/探测变体 + Java 插件源码审；4000 墓碑/
3000 边 legacy 直导出与 merge 累积往返、2500 活条目导出、
CJK 字节舍弃、merge 活条目超额、墓碑异 id 同文四态、vu/hits；
correct/import 近重旁路变体、govern 巡检 2000 条耗时（写实/
模板/对抗簇）与误伤对、旧版 govern 同构造耗时归因；出站面
grep 对账。定向与全量测试自跑。

## 结论先行

**整体 9.4 / 10（R7 9.4 → 9.4），不回 9.5。** R7 复评条件
两条本身都真闭环了：①桥有界——JS 队列 2MiB 封顶超限
cancel 原生并明说、终态先行直接 settle、abort 先于 start
派发零请求零泄漏、Java 侧 cancel 墓碑/有界线程池/
readTimeout 300s 兜底/destroy 清理齐全，探针变体全过；
②备份往返不变量——saveDb 生命周期 prune 与入境上限同源、
存量超限库导出当场自检裁剪且计数进 meta/preview/audit、
4000 墓碑往返实测通。不回 9.5 的原因是修复新面回潮了
同一课：**govern 存量近重巡检的配对剪枝在预算前先做
无界常数的平方计数**——classify 预算 3 万对写在注释里，
但 shared gram 计数阶段没有任何预算：入境上限内构造
（2000 条、每条 400 字 CJK、payload 3.35MB 全量入境、
trimmed=0）桌面 Node govern 实测 6.0–12.2s（旧版同构造
245ms，巡检新增约 5.8s+），且条目不被处置、每次启动
预热与每次 import 都同步重跑一遍，手机 WebView 只会更
慢。这是「有界」锚点在新巡检面上的第三次回潮（R7 桥
队列、备份生命周期之后），无数据损坏、失败不静默，故
守 9.4 不再降；但 9.5 的有界口径守不住，复评条件见尾。

## 测试数字（本席实跑，非引用）

| 项 | 结果 |
|---|---|
| 定向（native-http/storage/governance/providers/llm/secretary） | **250/250 pass** |
| `node --test tests/*.test.mjs` | **611/611 pass**，与基线宣称一致 |
| `npm test` 全量 | **exit 0**（含 smoke、E2E 15 步、tap-render 七屏） |
| 对抗用例入仓 | R7 两 P1 已入仓：桥无界快流/边读边流/headers 前超限/预 abort/addListener 期 abort/done 先行/坏 base64 七组；备份 merge 累积 4000 墓碑/存量直导出/字节舍弃/lifecycle prune/version 重编号五组；近重 correct/import/误伤反例三组。本轮新抓（巡检计数耗时、trimmed UI 不上屏、并发 read 挂、reload 墓碑撞 id）均无用例覆盖 |

## R7 P1 复评判定（探针实测）

| # | R7 P1 | R8 判定 |
|---|---|---|
| 1 | 原生桥无背压+终态先行永挂+cancel 竞态 | ✅ **闭环**。无消费 1000×16KiB：队列封顶恰 2097152B、cancel 原生 1 次、reader 排空后抛明说错误（A1）；读 1 块后停滞同封顶（A1b）；done 先于 headers 直接 reject 明说协议异常+cancel+摘 listener（A2），error 先行同 settle；预 abort 零 start/零 cancel/零 listener（A3a），addListener 挂起期 abort 零 start 且 listener 补摘（A3b），start 挂起不回时 abort 仍 settle 并 cancel（A3c），headers 后 abort 弃缓冲 reader 立刻抛 AbortError 不排空（A3d）。Java：start 同步登记占位、cancel 先行记 LRU 墓碑（256）且同锁关竞态窗、线程池 2–8+队列 32 满载明说拒绝、readTimeout 300s、destroy 断全部连接关池、错误只带类名固定文案。残差归 P2：队列超限错误排在 2MiB 缓冲之后才抛（慢消费者先排空才见错，llm 8MiB 累计上限/discover 1MiB 上限先行兜底）；reload 后 seq 复位撞墓碑（见新抓 P2-2） |
| 2 | 自家备份可导出不可导入 | ✅ **闭环（引擎面）**。BACKUP_LIMITS 与 STORAGE_LIMITS 同源；saveDb 每轮 pruneLifecycle（墓碑保最新 2000 按 version/at、边保最新、items 只丢非活、计数记 audit）；存量超限直导出自检裁剪：4000 墓碑/3000 边 legacy 库导出 preview 墓碑 2000/边 2000/trimmed=3000 分项齐全、replace 回空库通、最新墓碑保最旧裁（B1）；2500 活条目导出裁 500 且 live_items=500 明说（B2）；CJK 长文 2000 条字节舍弃序 audit→history→vec→边→墓碑→条目，payload 压到 3.93MB、replace 回导入通（B3）；version 超窗保序重编号入仓用例在。残差归 P2：export_trimmed 计数只进 meta/preview counts/audit，**UI 三处（导出句/导入预览/导入结果）均不上屏**——legacy 库首导出静默少 2000 墓碑/500 活条目，用户只看到裁后总数（P2-3） |

## R7 P2 逐项判定

| # | R7 P2 | R8 判定 |
|---|---|---|
| 1 | correct/import 近重旁路 | ⚠️ **功能闭环，巡检引入新 P1**。correct 改文按同一嫌疑档重算：嫌疑 candidate 改文仍近重不转 active、标记保留（C4a）；active 改成长文近重 sim 0.909 降 candidate 标记（C4c）；门面传新 vec 供语义判据。import 整包直落双 manual 近重：门面导入当场 govern 巡检，硬近重合并、嫌疑档降后记者 candidate 标记、near_dup_marked 进导入结果文案；巡检幂等（第二轮 near=0、不自动转正，语义对实测）。**但巡检配对计数无预算**（新抓 P1）。误伤面：不同事实对（妈妈/爸爸生日、周一/周二周会、猫/狗槽位）cos 0.8 不降；「林小满喜欢喝冰美式」vs「张小明喜欢喝冰美式」cos 0.8 被降 candidate——与 admit 同判据（C3c 实测 add 路同样降），是嫌疑档守卫的存量残差非巡检新增，归 P2-4 |
| 2 | preview merge 文案分叉 | ✅ **闭环**。countsSentence 按模式分口径：merge 明说 invalid 是替换口径、个别同 id 异文高 version 可能带回并清墓碑；previewSemantics 同步改口径不再宣称「忘掉的不会被带回来」；来源分布与总数对不上时明说统计口径。引擎注释同步写死 preview=replace 口径 |
| 3 | 墓碑不清异 id 同文；vu/hits 不钳 | ✅ **闭环**。入境墓碑 thash 清本地异 id 同文四态全清（active/candidate/superseded/规范化变体「用户 不吃 香菜。」同清，tombstoned=4，B5），同 id 仍 version 裁决，悬空 conflict 引用收口；valid_until 非 state 钳 now+5y（+10y 入境落 5.00y）、hits 钳 1e6（1e15→1000000，B6），导出侧同口径预钳、非法 vu fail-closed 按过期不洗永生 |
| 4 | sync/connect 未迁桥；契约表登记 | ⚠️ **登记闭环，迁桥未做（记账不变）**。契约表新增 HttpStream 行+桥面口径专节（任意 URL 原语/调用方限定/受信本地代码承重假设/key 去向/重定向等义）、sync/connect 未迁桥裂缝专节明说「测试通≠实际通」、语音行同步证据制口径、llm/providers/settings 行注桥语义。sync/connect 本身仍走 WebView fetch（grep 实查），裂缝照旧记账不阻塞 |
| 5 | 桥形态残差 | ⚠️ **部分**。坏 base64 chunk 明说错误不静默丢块 ✅；探测校验 cancel 在场 ✅（A5）；text() 缓存可重读 ✅。残留：json() 不走 text 缓存——text 后 json 裸抛 SyntaxError、json 后 text 回空串（A4a/b）；getReader 两次同一实例；**并发两次 read() 一方永挂**（单 waiter 被覆盖，A4c 实测 HANG，调用方现均为单 reader 循环故未触发）；isNativePlatform 缺失仍默认按原生（A5）；3xx 文案仍未点明「对方重定向已拒绝」 |
| 6 | R6 余项（cfg 镜像/via='merge'/bench/ORT wasm/keyFp/text 兜底后判） | 原样记账，本波未动，不重复扣分 |

## 出站面清单对账

grep 全仓 fetch/插件口：llm chat/discover、providers
discover、settings 测试/发现（桥+回落）、sync flush/tasks/
recall（全局 fetch）、connect probe/pair/dispatch（全局
fetch）、extraction 经 llm、embedding 本地资产、语音/TTS
系统委托、备份导出/导入、HttpStream 桥——与契约四闸表
逐行对：桥行本波补齐 ✅、语音证据制口径同步 ✅、备份
两行在 ✅、sync/connect 未迁桥明说 ✅。无表外野出站口，
无新增调用方绕过 defaultFetch。

## 新抓清单

### P1（压分项，无 P0）

1. **govern 巡检配对计数无预算，入境上限内构造同步挂
   数秒且每次启动重跑**：巡检剪枝先建 gram 倒排再对每个
   gram 的 posting 两两计数 shared（字符串键 Map 自增），
   dfCap=max(32,n/20)=100 只限单 gram 列表长，不限总增量
   ——20 组×100 条、组内共享 400 个 gram 时增量约
   20×400×4950≈3960 万次字符串键 Map 操作，3 万对
   classify 预算在此之后才生效，等于没设防。实测（桌面
   Node，手机更慢）：len400 构造 payload 3.35MB、preview
   2000 条 trimmed=0 全量可入境，govern 6.0–12.2s（旧版
   同构造 245ms，r8probe5 归因巡检新增）；len120 亦
   1.7s vs 旧 76ms；条目因数值冲突判据不被合并/标记，
   第二轮 govern 10.6s 原样重跑——启动预热（ensureDb）
   与 import 当场巡检都是同步主线程，等于一份合规备份
   可让 App 每次启动挂数秒到十余秒。写实面亦不轻：
   2000 条带 vec 写实文本 govern 703/509ms（桌面），
   满库用户启动税明显。修法：shared 计数设总增量预算
   （超预算停计数、已得 pair 按 sim 降序先裁、残差计数
   明说）或数值 pair 键（i<<11|j）+ dfCap 收紧 +
   gram 采样；对抗用例入仓（簇构造 govern 耗时上限断言
   或增量计数断言）。

### P2（记账）

1. merge 活条目超额 preview 不预测：本地 1500 manual
   active + 备份 1500 distinct manual active merge，
   prune 保护 manual/verified 无可回收，saveDb 抛
   storage/quota 整包失败（本地不动、失败显式，B4）——
   但 preview merge 口径不提示容量，确认后才失败。
   preview 应带本地活条目数估算 merge 落地是否超
   2000 并明说，或导入结果文案区分容量失败。
2. 桥 id 跨 reload 撞墓碑静默不发：JS seq 模块级复位、
   Java 插件实例跨 WebView reload 存活，cancel-after-
   finish 记的墓碑（hsN）可撞 reload 后新请求的同 id，
   start resolve 但请求不发、无终态事件，靠调用方超时
   abort 才 settle 且报错误导为超时。修法：id 带会话
   随机前缀。duplicate id 跨 reload 则显式拒绝，无此问题。
3. export_trimmed UI 不上屏（见 P1-2 判定）：引擎计数
   齐全（meta/preview.counts.trimmed/audit），settings-
   backup 导出句/导入预览/导入结果三处均不读 trimmed，
   legacy 库首导出静默裁剪对用户不可见，与「导出当场
   明说」的精神差最后一公里。
4. 嫌疑档守卫残差：主体互换同偏好（林小满/张小明喜欢喝
   冰美式，cos 0.8）admit 与巡检同降 candidate，面板
   裁决只有合并/保留旧条、无「两者都真」出口；巡检降
   候选的 manual verified 条目 45 天确认窗内无人裁决
   即过期（实测 +60d expired），静默退出召回。守卫加
   主体/人名差异或面板加双保留出口，二选一明说。
5. 桥形态残差延续：json/text 二次消费不对称、getReader
   同一实例、并发 read 单 waiter 永挂、isNativePlatform
   缺失默认原生、3xx 文案未点明重定向已拒绝、队列超限
   错误排在 2MiB 缓冲后才抛。
6. R6/R7 记账延续：sync/connect 未迁桥、cfg 镜像分叉、
   via='merge'、recall bench 未入仓、ORT wasm 不在哈希
   清单、keyFp 碰撞面、text 兜底上限后判。

## 模块逐件架构分（R7 → R8）

| # | 模块 | R7 | R8 | 判语 |
|---|---|---|---|---|
| M1 | storage.js (1658→2153) | 9.4 | **9.5** | 生命周期 prune 与入境同源、导出自检裁剪计数、墓碑清异 id 同文、vu/hits 钳、导出值类型收口，往返不变量引擎面立住；trimmed UI 不上屏记门面账 |
| M2 | embedding.js (617) | 9.4 | **9.4** | 本波未动 |
| M3 | recall.js (401) | 9.4 | **9.4** | 本波未动 |
| M4 | governance.js (1639→1804) | 9.4 | **9.4** | correct/import 旁路功能闭环、巡检幂等不误伤大半；扣巡检计数无预算（新 P1）与守卫主体互换残差，不升 |
| M5 | extraction.js (459) | 9.5 | **9.5** | 本波未动 |
| M6 | llm.js (1594) | 9.5 | **9.5** | 本波未动（桥内存界已恢复，记桥账） |
| M7 | sync.js (1255) | 9.5 | **9.5** | 本波未动；未迁桥记账 |
| M8 | security.js (1244) | 9.5 | **9.5** | 本波未动 |
| M9 | connect.js (836+子模块) | 9.5 | **9.5** | 本波未动；未迁桥记账 |
| M10 | secretary.js (1346) | 9.5 | **9.5** | 本波未动 |
| M11 | providers.js (601) | 9.5 | **9.5** | 本波未动 |
| M12 | native-http.js (263) + HttpStreamPlugin.java (286) | 9.3 | **9.4** | 队列封顶/终态 settle/abort 零请求/Java 墓碑+有界池+readTimeout 全落地，P1 闭环；扣形态残差（并发 read 挂、json/text 不对称、reload 撞墓碑）不给 9.5 |
| — | 门面组装（settings-backup/memory） | 9.4 | **9.4** | preview merge 文案闭环、导入当场巡检接线；扣 trimmed 三处不上屏、merge 容量 preview 不预测 |
| — | **整体** | 9.4 | **9.4** | **不达门槛**，无 P0；R7 两 P1 闭环，新 P1 一条（巡检计数有界） |

## 复评条件

本席 9.4，未达 9.5。复评前置（一条新 P1 闭环即可回
9.5，P2 不阻塞）：govern 巡检计数阶段有界——shared
增量总预算或等效剪枝（数值键/dfCap 收紧/gram 采样），
入境上限内簇构造 govern 桌面耗时回到亚秒量级、超预算
残差计数明说，对抗用例入仓（簇构造耗时或增量断言）。
真机项仍欠（本席未验，不冒充）：新包模拟器/真机原包直连
MiniMax/DeepSeek、OpenAI/方舟桥路真连、流式增量时延与
idle 超时真机表现、DOCUMENTS/CACHE+Share 导出再导入
往返、满库（2000 条）真机启动 govern 耗时。
