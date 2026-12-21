# 后端架构与状态机席独立复评 R7（super-agent-mobile @ 695b914）

评审席：架构/状态机（换人复评，双席合同 ≥9.5，本席独立打分）。
方法：读 R6 架构席报告（9.5 达标，P2 账六组）+ 模拟器 CORS
实锤报告；自写探针 /tmp/r7probe.mjs、r7probe2.mjs（未改仓内
代码）逐项复跑 P2 变体：导入超限四路/嵌套无界、重复 id 平局、
edges 三口径、preview 与 replace/merge 双对账、墓碑复活两路、
未来时间、merge 累积后自家导出再导入；native-http 桥协议/
abort 竞态/无背压/3xx/二次消费/探测变体 + Java 插件源码审；
近重治理 candidate 标记/approve 合并/自动转正阻断/correct 与
import 旁路；出站面全清单 grep 对账（fetch/插件/契约四闸表）。
定向测试与全量 `npm test` 自跑。

## 结论先行

**整体 9.4 / 10（R6 9.5 → 9.4），本席不达门槛，降 0.1。**
先说守住的：R6 P2 账大半真闭环——导入入境四层上限+kind 化
拒绝、重复 id 去重保高 version 且计数对账、edges 三口径同
判法、preview 引擎单源（replace 口径逐字对账）、备份面登记
四闸表+UI 明文/私密/replace 复活警告落地、discover 变体五
条闭四条；native-http 桥的协议分层、重定向不跟随、key 只进
请求头、三调用方接线、浏览器回落口径都立得住，CORS 根治方
向正确。降分两条，都是「有界」一课在新面上的回潮：
①**原生桥无背压、JS 队列无界**——Java 以网速读、事件全量进
JS 队列，消费者读多少不回压原生；discover 的 1MiB 上限与
llm 的 maxResponseBytes 因此只剩「解析界」、不再是内存界
（探针 N2：消费者只读 1 块，1000×16KiB=16MiB 已全量排队），
旧 fetch 路径的 TCP 背压被新桥丢了；且 done 先于 headers 时
cleanup 摘掉 abort 监听，fetch 永挂、调用方超时也解不开
（N5b 实测 HANG）。②**自家合法备份可导出不可导入**——
tombstones/edges 在 DB 生命周期里无上限（forget/prune 只增
墓碑、merge 累积），入境却各限 2000 条整包拒绝；探针 S7/S9
实测 merge 累积 4000 墓碑/3000 边后 exportBackup 产出的备
份 preview/import 直接拒。R6 时超限必是伪造文件，现在超限
可以是自家真库——导出时不警告、恢复时才发现，是数据回迁
陷阱。两条均无数据损坏、当场失败显式，故不压到 9.3；但
9.5 的「入境/出站有界」锚点守不住，降 9.4，复评条件见尾。

## 测试数字（本席实跑，非引用）

| 项 | 结果 |
|---|---|
| 定向（storage/native-http/providers/governance/llm/secretary） | **226/226 pass** |
| `npm test` 全量 | **exit 0，566/566 pass**（含 smoke、E2E 14 步、tap-render 七屏），与基线宣称一致 |
| 对抗用例入仓 | R6 P2 已入仓：storage 超限/重复 id/edges/preview/未来钳五组、native-http 桥协议组、governance 近重组（含误伤反例集）、secretary 证据组+grep 守卫。本轮新抓（桥背压/done 先行 hang、自家备份超限、correct/import 近重旁路、preview merge 文案）均无用例覆盖 |

## R6 P2 逐项判定（探针实测）

| # | R6 P2 | R7 判定 |
|---|---|---|
| 1 | 导入入境无界（15 万条 RangeError） | ✅ **闭环**。外层 16MiB 预解析/payload 4MiB/items·tombstones·edges 各 2000，超限 SaError(storage/import-invalid) 整包拒绝、本地不动（S1a/b）；嵌套 conflict_with/history 清洗截断（S1d：5 万→16/5）；lamport 改循环。**新残差**：上限与 DB 生命周期脱钩，自家库可长过上限（S7/S9，见新抓 P1-2） |
| 2 | 重复 id 破不变量、edges 两判法 | ✅ **闭环**。去重比 version→updated/at、全平保首条、dropped 计入 skipped/invalid（S2：preview invalid=3 与 replace skipped=3 逐字对账）；edges rel 白名单/禁自环/去重/悬空端点 replace·merge·preview 同判法（S3）。残差：merge 边可指向本地独有条目而 preview 不计（S3 mergeEdges 2 vs preview 1）——语义可辩护，但 preview「edges 上限」注释与 UI 不明说，归 P2-3 文案账 |
| 3 | 预览双源口径分叉 | ⚠️ **引擎单源闭环，merge 文案分叉残留**。previewBackup 与 import 共用 parseBackupFull+cleanIncomingBackup，replace 口径计数逐字相等（S4：invalid 4 = skipped 4，active/candidate/expired 分账齐）；门面带 localLamport 基准（S8 裸调用与带基准计数不同，UI 走门面正确）。但 preview 是 replace 落地口径，merge 实际可多落地：S4 备份内墓碑 id 撞异文高 version 条目 preview 计 invalid、merge 却落地并删墓碑（added 4 > preview items 3），UI 文案「另有 N 条无效导入时会被跳过/拒绝，不会进记忆库」+「你已经忘掉的不会被带回来」在 merge 模式下不成立（P2-3） |
| 4 | 备份面未登记四闸 | ✅ **闭环**。契约表新增导出/导入两行+「备份面口径」专节（明文出设备五路、私密显式放行、清痕不清导出文件、writePause 边界、replace 抹墓碑警告）；UI 明文警告常驻、私密口径与 replace 复活后果均当场明说（settings-backup 实查）。残差：契约表语音行仍写旧布尔 confirmOnlineSpeech 口径，未同步证据制（P2-6） |
| 5 | R5 P2 余项 | ⚠️ **部分**。created/updated/墓碑 at/edges created 未来钳 now+3h ✅（S6 created 钳 3h）；replace 抹墓碑复活 UI 已警告 ✅（S5 复活本身是 replace 语义，口径明说即闭环）；入境墓碑仍不清本地异 id 同文既存条目 ❌（S5b：墓碑与同文 active 共存、召回照出被忘文本）；valid_until 非 state 仍不钳（S6：+10 年 active 落库）、hits 无上限（1e15 照收）；cfg 镜像分叉/via='merge'/bench 未入仓/ORT wasm/keyFp 本波未动、原样记账 |
| 6 | discover 变体五条 | ✅ **闭四条**。预 abort 纯层自查不出站（D1 fetchCalled=0）；超时/超限调 reader.cancel（D2/D3 cancelled=1）；字符串 chunk 按 UTF-8 字节计数（D2）；raceAbort 共享单 promise 监听不累积。残差：无 reader 的 text() 兜底上限仍后判（D4）——但有机路径现走原生桥恒有 reader，旧 WebView 兜底才触发，降级为记账项 |

## native-http 架构审（新模块，CORS 根治）

立得住的：

- **分层与协议**：Java HttpStreamPlugin（HttpURLConnection、
  分块 base64 事件）+ JS createNativeFetch 适配 fetch 形态，
  191 行 JS/134 行 Java，协议面小（start/cancel/httpEvent
  四 kind）。选型论证写在头注释且与模拟器实锤对齐：
  CapacitorHttp 整包缓冲丢流式、换 Bearer 头救不了
  OpenAI/方舟预检，自有桥是根治而非绕路。MainActivity
  registerPlugin 在 super.onCreate 前，INTERNET 权限既有、
  无新增权限面。
- **key 去向**：只进请求头经桥传原生层，不进 URL/日志/事件
  回传；Java 错误信息只带异常类名+message（不带请求头），
  JS 侧 discover scrub、llm redactText 二次脱敏。重定向
  setInstanceFollowRedirects(false)，3xx 原样回 JS 分类
  （N3：discover 302→kind=http 明说、llm 302→BAD_RESPONSE
  不重试），key 不跨源转发，与 redirect:'error' 同义且
  分类更可读。
- **三调用方接线**：llm chat（defaultFetch，注入优先）、
  providers discover（同）、settings 测试连接+发现（共用
  fetchImpl）；authHeaders 单一真相源统一三处鉴权头
  （Anthropic 兼容默认 Bearer、官方端点保留 x-api-key+
  anthropic-version+直连头，N7 变体：子域名仿冒不命中、
  host 大小写归一、无 key 不发头）。浏览器回落口径明说：
  无插件/非原生回落全局 fetch+Bearer（MiniMax/DeepSeek
  预检实测放行），OpenAI/方舟 Web 兜底仍挂已在注释明说
  不假装。私密闸在调用方（llm 同闸/settings 当场操作），
  桥本身不做闸——分层正确。
- **abort/超时语义（主路径）**：signal abort→plugin.cancel
  →disconnect，headers 前拒绝、headers 后 reader 抛
  AbortError；connectTimeout 15s、readTimeout 交 JS 侧
  idle/总超时罩。reader.cancel 同样断原生。

新抓（见清单）：无背压队列无界（P1-1）、done 先于 headers
永挂且 abort 解不开（P1-1 同族）、cancel 先于 start 注册
的竞态下原生仍发请求且可能挂死线程（N1：JS 已拒绝、
start 仍落地；readTimeout=0+无界 cachedThreadPool，挂死
连接永久占线程）、text 后 json 二次消费抛裸 SyntaxError、
getReader 两次返回同一 reader（fetch 形态不完全）、坏
base64 chunk 静默丢弃（数据面静默缺块，上层 SSE/JSON 解析
会报错但不定位）、nativeFetchOrNull 不校验 cancel 存在、
isNativePlatform 缺失默认按原生（N6）。另：sync/connect
两出站面仍走全局 fetch 未迁桥——settings 同步测试连接走
桥、sync 实际 flush 走 fetch，测试通≠实际通的口径裂缝
（主机若无 CORS 头，测试绿、同步挂）；契约四闸表未登记
HttpStream 行（按自家机制「未登记按漏闸处理」），表内
llm/providers/settings 行仍写 redirect:'error' 未注桥语义。

## 近重治理状态机审（governance 新面）

立得住的：嫌疑档判据有真模型标定数据入注释（cos 0.66–0.85
近义 vs 0.70–0.89 异事实不可分，故 cos≥0.75+文本锚+
distinctFactGuard 四守卫），不是拍脑袋阈值；candidate 标记
复用 conflict_with 既有持久化结构（不新增会被入境剥掉的
字段，架构意识对）；approve=合并取代旧条、forget=保留旧
条（G7 实测）；自动转正被 conflict_with 硬阻（G2/G4 中段
govern 不转正），且记账自洽规则挡 foreign trusted admit
拼凑转正；untrusted 嫌疑撞 candidate 吸收不攒副本；
hash 向量不触发嫌疑档；同义折叠（美式→咖啡）让原复现例
直接吸收。误伤反例集入仓且本席复跑通过。

旁路两条（P2-2）：①**correct() 绕面板**——嫌疑 candidate
在面板被 correct 改文即转 active 且清 conflict_with，旧
active 不 supersede，两条近重 active 静默并存（G1 实测
actives=2）；correct 只按 exact/conflict 重算关系，语义
近重不在其判据内。②**import 直落**——备份内两条 manual
语义近重 active 整包落地，govern 既不标记也不合并
（G3 实测），近重治理只覆盖 admit 入口，import/sync 存量
面无巡检。trusted 精确重述嫌疑 candidate 转正+取代旧条
（G5）是用户意志裁决，口径可辩护，不计缺陷。无戳 512
数组/unknown-512 模型戳均触发嫌疑档（G6）——入境 vec
模型戳自报可伪造语义身份，与既有 vec 信任边界同账。

## 出站面清单对账

grep 全仓 fetch/插件口：llm chat/discover、providers
discover、settings 测试/发现（桥+回落）、sync flush/
tasks/recall（全局 fetch）、connect probe/pair/dispatch
（全局 fetch）、extraction 经 llm、embedding 本地资产、
语音/TTS 系统委托、备份导出/导入——与契约四闸表逐行对：
备份两行本波补齐 ✅；**HttpStream 桥本身未登记**（新出站
通道：代际靠调用方 signal、私密靠调用方闸、清痕不适用、
重定向不跟随——四闸口径都现成，缺一行登记）；sync/connect
未迁桥与 settings 同步测试走桥的裂缝未登记；语音行
confirm 口径过期（证据制已落地、表未同步）。无表外野
出站口。

## 新抓清单

### P1（压分项，无 P0）

1. **原生桥无背压+终态先行永挂**：JS 队列无界、Java
   readTimeout=0+无界线程池、cancel-before-start 竞态漏
   断；discover/llm/settings 三处大小上限退化为解析界，
   快而无界的响应体（填错地址的服务/被劫持端点）可在
   总超时窗内把内存吃爆。done 先于 headers 时 cleanup
   摘 abort 监听，永挂且超时解不开（Java 单线程顺序
   emit 使其当前不可达，但桥协议状态机本身不设防，
   Capacitor 事件重排/插件改版即触发）。修法：桥层队列
   上限（超限 cancel 原生+reader 抛错明说）或 chunk
   确认回压；终态先行直接 settle；cancel 墓碑（start
   前 cancel 过的 id 不再发请求）；线程池有界。
2. **自家备份可导出不可导入**：tombstones/edges 生命周期
   无上限 vs 入境各 2000 整包拒绝（S7/S9 实测），导出
   不警告、恢复才发现。修法三选一并明说：DB 层墓碑/边
   生命周期上限（prune 策略）、导出时超限警告+分批、
   或入境上限对墓碑/边放宽到与信封 4MiB 相称并计数
   明说；对抗用例入仓（merge 累积后往返）。

### P2（记账）

1. correct() 与 import 两条近重旁路（G1/G3）：correct
   重算关系应含语义嫌疑或至少保留 conflict 标记交面板；
   govern 巡检存量语义近重对并标记 candidate（不自动
   合并）。
2. preview merge 口径文案分叉（S3/S4）：merge 模式预览
   须明说 invalid 为 replace 口径、异文高 version 可
   带回并删墓碑，或引擎出 merge dry-run 计数单源。
3. 入境墓碑不清本地异 id 同文既存（S5b，R6 延续）；
   valid_until 非 state 不钳未来、hits 无上限（S6）。
4. sync/connect 未迁原生桥 + settings 同步测试走桥的
   「测试通≠实际通」裂缝；契约表补 HttpStream 行、
   同步语音证据制口径。
5. 桥形态残差：二次消费裸抛、getReader 同一实例、坏
   chunk 静默丢、探测不校验 cancel、3xx 文案未点明
   「对方重定向已拒绝」（现报地址/协议不对，易误导
   排查）。
6. R6 余项原样：cfg 镜像分叉、via='merge'、recall
   bench 未入仓、ORT wasm 不在哈希清单、keyFp 碰撞面、
   text 兜底上限后判（有机路径已由桥覆盖）。

## 模块逐件架构分（R6 → R7）

| # | 模块 | R6 | R7 | 判语 |
|---|---|---|---|---|
| M1 | storage.js (1392→1658) | 9.4 | **9.4** | 入境硬化/preview 单源/白名单导出真闭环；扣自家备份超限陷阱（P1-2 一半）、墓碑不清异 id 同文、vu/hits 不钳 |
| M2 | embedding.js (617) | 9.4 | **9.4** | 本波未动 |
| M3 | recall.js (401) | 9.4 | **9.4** | 本波未动 |
| M4 | governance.js (1539→1639) | 9.5 | **9.4** | 近重嫌疑档判据有标定、标记/裁决/阻转正状态机立住；扣 correct/import 两旁路使新治理入口覆盖不全 |
| M5 | extraction.js (459) | 9.5 | **9.5** | 本波未动（经 llm 出站口径不变） |
| M6 | llm.js (1537→1594) | 9.5 | **9.5** | 桥接线/authHeaders 单源/discover 落盘回滚写（E1 下半场）扎实；内存界退化记桥模块账，不重复扣 |
| M7 | sync.js (1255) | 9.5 | **9.5** | 本波未动；未迁桥记出站面对账账 |
| M8 | security.js (1244) | 9.5 | **9.5** | 本波未动 |
| M9 | connect.js (836+子模块) | 9.5 | **9.5** | 本波未动；未迁桥同上 |
| M10 | secretary.js (1323→1346) | 9.5 | **9.5** | 语音确认证据制（60s 窗/一次性 WeakSet/未来戳容差/grep 守卫）是旁路收口的正确形状 |
| M11 | providers.js (556→601) | 9.5 | **9.5** | authHeaders 单源+discover 变体闭四条；302 分类明说 |
| M12 | native-http.js (191) + HttpStreamPlugin.java (134) | — | **9.3** | 新模块：分层/协议/key 去向/重定向/回落口径对；扣无背压队列无界、终态先行永挂、cancel 竞态、线程池无界 |
| — | 门面组装（settings 真拆/备份区） | 9.5 | **9.4** | settings 拆分与备份 UI 警告落地；扣 preview merge 文案分叉、同步测试走桥裂缝 |
| — | **整体** | 9.5 | **9.4** | **不达门槛**，无 P0，P1 两条（桥有界、自家备份往返） |

## 复评条件

本席 9.4，未达 9.5。复评前置（两条 P1 闭环即可回 9.5，
P2 不阻塞）：①桥层有界——队列上限或回压、终态先行
settle、cancel 墓碑，对抗用例入仓（无界快流不爆内存、
done 先行不挂、abort 先于 start 不发请求）；②自家备份
往返不变量——任意可达 DB 状态 export→import 必通或导出
当场明说不可恢复，对抗用例入仓（merge 累积墓碑/边往返）。
真机项仍欠（本席未验，不冒充）：新包模拟器/真机原包直连
MiniMax/DeepSeek（CORS 根治的最终证据，旧包实锤≠新包
已通）、OpenAI/方舟桥路真连、流式增量时延与 idle 超时
真机表现、DOCUMENTS/CACHE+Share 导出再导入往返。
