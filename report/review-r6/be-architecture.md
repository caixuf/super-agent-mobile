# 后端架构与状态机席独立复评 R6（super-agent-mobile @ 3d1683a）

评审席：架构/状态机（换人复评，双席合同 ≥9.5，本席独立打分）。
方法：读 R5 报告（整体 9.4，唯一 P1 = discover body 阶段无超时/
取消/上限）自写探针复跑原形 + 变体（/tmp/r6probe.mjs、
r6probe2/3.mjs，未改仓内代码）：reader/text/错误体挂死、body
阶段 abort、content-length 声明/谎报、流式超限、text 兜底超限、
慢滴分片、预 abort、timeoutMs NaN/0、maxBodyBytes 0、字符串
chunk 多字节计数、超时/超限后 reader.cancel；导出/导入引擎与
UI 接线架构审（settings 备份区、props 注入、memory 门面、
storage 引擎、契约出站面清单对账）+ 引擎变体探针（重复 id、
replace 复活、入境墓碑、edges 白名单、预览口径分叉、15 万条
大备份、超容量、created 未来）；插件补装影响核（package.json、
gradle、capacitor.plugins.json、Manifest、file_paths、插件
Java 源码）；`npm test` 自跑连跑 3 次查 flaky。

## 结论先行

**整体 9.5 / 10（R5 9.4 → 9.5），达门槛。** R5 唯一 P1 本体
切断且变体面守住：body 全程罩在 timer/abort 保护圈内、1MiB
上限流式截断明说（kind=too-large），对抗用例已入仓。本波另三
件架构事都立住了：①导出/导入 UI 接线是诚实失败设计——文本
兜底先亮、五路保存逐路明说、分享取消不假报已保存、导入预览
+合并/替换语义明说+替换二段确认，引擎清洗/墓碑/配额 fail-
closed 不被 UI 绕过；②redirect:'error' 从 llm/providers 推广
到 sync/connect 全出站面，契约出站面清单升四闸并登记语音/
TTS 私密闸——R4 的机制在自己生长；③Filesystem/Share 插件补
装干净：版本与 Capacitor 6 对齐、注册三件套齐、插件空
Manifest 无新增权限面、FileProvider 只放行 memory-backup/
子目录。新抓无 P0/P1，均为 P2：最重一条是**导入入境面无条
数/大小上限**（5MB 最小条目备份 15 万条在 UI 20MB 文件限内
打崩 RangeError，粘贴路无上限、引擎无上限）——discover body
刚补的「入境有界」一课还没推广到 import；失败显式、不丢数
据、合法备份（≤2000 条）不可能触发，故 P2 不压 9.5，但应
是下一波第一顺位。

## 测试数字（本席实跑，非引用）

| 项 | 结果 |
|---|---|
| `npm test` 连跑 3 次 | **3/3 exit 0，524/524 pass**（含 smoke、E2E 14 步 PASS），无 flaky |
| 对抗用例入仓 | R5 P1 已入仓：providers.test body 挂死超时/取消/超限组、boundOrigin/cancelDiscovery/孤儿 key 组；dom-r5r 导出/导入 UI 全链 4 组（真引擎往返、原生路、分享取消、替换二段确认），dom-r5t DOCUMENTS 失败→CACHE+Share 兜底。本轮新抓（导入条数上限、重复 id、预览分叉）无用例覆盖 |

## R5 P1 复跑（探针实测）

| 面 | 结果 |
|---|---|
| body 挂死超时 | ✅ reader 挂死/text() 挂死/错误体（401）挂死三路 timeoutMs=100 均 settle kind=timeout，不再永挂 |
| body 阶段取消 | ✅ 外部 signal 在 body 阶段 abort → kind=aborted；llm.cancelDiscovery() 注册表汇外部 signal+编辑/切家/销毁取消，落盘前/后复检 aborted 不落缓存（入仓用例覆盖） |
| 大小上限 | ✅ content-length 声明超限零读拒绝、谎报小流式计数照样截断、reader 流式超限 kind=too-large 明说、text/json 兜底超限拒绝；错误体超限不掩盖状态分类（401 仍 kind=auth，合理取舍）；慢滴分片正常完成，总超时罩全程 |
| 落盘窗口（R5 另一 P0 顺带） | ✅ 校验通过前不 mutate 共享 cache、队列内复检、commit 在复检后——「已丢弃没有保存」与最终落盘一致，契约已登记 |

变体残差（P2）：①预 abort + 忽略 signal 的 fetchImpl 快返回
时纯层照常返回模型列表——纯层不自查 signal.aborted，取消契
约靠 fetchImpl 守约（真 fetch 必拒，有机路径安全）；②超时/
字符串 chunk 超限后不调 reader.cancel()（只 ctrl.abort，真
fetch 靠 signal 断流，fake reader 泄漏）；③无 reader 的
text()/json() 兜底上限在全量读完后才判，内存已吃下（旧
WebView 无 Response.body 时是真路径，上限只剩明说价值）；
④字符串 chunk 按字符数而非字节数计数，多字节 payload 可
超字节上限通过（探针 2e2：29 字符/47 字节 cap=40 字符串路
通过、字节路 too-large；真 fetch 给字节 chunk，影响面小）；
⑤raceAbort 每 chunk 挂一个 abort 监听不摘除，慢滴多 chunk
监听累积；timeoutMs=NaN 落 setTimeout 1ms（fail-closed 方
向，不扣分）。

## 导出/导入引擎与 UI 接线架构审

立得住的：

- **分层正确**：引擎（storage exportBackup/importBackup：深剔
  凭据字段+全字符串 redact+墓碑抹明文、checksum、入境白名单
  清洗/conf 钳制/verified 不入境/墓碑 thash/配额 fail-
  closed）与 UI（settings 备份区只做接线）不串层；props 注
  入 memory + onBackupImported=refreshAll，导入后计数/记忆
  屏同源刷新；memory 门面 import 后 generation bump + 缓存
  失效，在途旧 store 作废。
- **诚实失败**：导出文本兜底先于任何保存路亮出；DOCUMENTS
  落盘/原生分享/CACHE+分享/Web 分享/下载五路逐路文案与真
  实状态对齐（分享 resolve 只报「已打开分享请存好」、取消
  明说还没导出、下载报 warn 请确认）；导入坏文件预览阶段人
  话拒绝不进确认区，替换二段确认+模式切换自动解除武装，
  导入计数（added/skipped/tombstoned/rejected）全明说。
- **超容量不半落**：3000 条 merge（上限 2000）prune 回收后
  仍超限 → SaError storage/quota 显式抛、落盘前拒绝，本地
  库不动（探针 3i/3i2）。

新抓（P2，见下清单）：导入入境无界、重复 id 破不变量、预览
与引擎双份解析逻辑且口径分叉、备份出站面未登记四闸表、
replace 抹墓碑后果 UI 语义未明说（R5 记账延续，现 UI 已上
线更该补一句）。

## 插件补装影响

- **注册齐**：package.json `@capacitor/filesystem`/`share`
  ^6.0.4 与 core/android/cli 6.x 对齐；capacitor.settings.
  gradle + capacitor.build.gradle 依赖 + assets/capacitor.
  plugins.json 两插件 classpath 齐（cap sync 生成物入仓，
  不是手写假注册）；JS 侧不 import 插件、走 Capacitor.
  Plugins 全局，Web 构建零影响，插件缺席时 UI 逐路降级到
  分享/下载/复制文本。
- **权限面最小**：两插件 Manifest 均空，无合并新增权限；
  App 侧 READ/WRITE_EXTERNAL_STORAGE 均 maxSdkVersion=28，
  不申请 MANAGE_EXTERNAL_STORAGE。API 29 上权限未声明→插件
  publicStorage 请求自动拒→DOCUMENTS 写失败走 CACHE+Share
  兜底；API 30+ 分区存储 DOCUMENTS 直写大概率被拒，同样
  兜底——兜底路是主路的认知在代码注释与文案里都诚实。
- **FileProvider 耦合明说**：Share 插件 Java 硬编码
  `<package>.fileprovider` authority，复用 App 自声明的
  provider；file_paths 只放行 secretary-photos/、
  memory-backup/、secretary-attachments/ 三子目录，
  DOCUMENTS 文件不在放行根内→落盘后分享必抛
  IllegalArgumentException，被 settings 捕获、savedHow 保持
  native 只报已保存（设计如此，注释已明说）。残差：App
  provider 若被删 Share 静默全坏，无守卫测试钉 authority
  对齐（secretary.test 只守 file_paths 不暴露外部存储）。

## 新抓清单（无 P0/P1）

### P2（记账，下一波顺位）

1. **导入入境面无条数/大小上限**：引擎 parseBackup/
   importBackup 无 payload 大小、items/tombstones/edges 条
   数上限；UI 文件路 20MB 上限挡不住最小条目构造（探针
   3g2：5.04MB/15 万条最小备份 merge 抛 RangeError:
   Maximum call stack size exceeded，源于 db.lamport 的
   Math.max(...items.map) 展开，1 秒内崩、非 SaError、UI
   只报通用失败）；粘贴路连 20MB 都没有。合法备份 ≤2000
   条/4MB 信封，超限必是伪造/损坏文件，失败显式且本地不
   动，故 P2；修法与 discover 同课：引擎层条数+字节上限
   明说拒绝（kind 化）、lamport 改 reduce。对抗用例入仓。
2. **重复 id 破信封不变量**：replace 导入同 id 两条全落库
   （探针 3a：added=2、库内两条 dup、重复墓碑同），merge
   added 计数含被同批覆盖者（3b：added=2 落地 1 条）；
   edges replace 不过 rel 白名单/不去重/自环照收（3e），
   merge 侧却有白名单——同一入境面两判法。伪造文件才触
   发，下游 itemById 折叠不崩，但计数与库态撒谎。
3. **预览与引擎双份解析、口径分叉**：settings
   parseBackupPreview 重写一份 kind/schema/checksum/payload
   校验（与 storage parseBackup 两真相源，schema 升版必
   漂移）；预览按 raw 计数（expired/superseded 计入「已记
   住」、invalid/超上限条目计入总数），引擎实际 added 可
   显著更少（探针 3f：预览 5 条 vs 落地 3 条+rejected 1），
   预览不预告将跳过/拒绝数；checksum 动态 import 失败时
   预览静默跳过校验仍呈现「已解析」。修法：引擎暴露只读
   preview（dry-run 清洗计数）单源。
4. **备份出站面未登记四闸表**：导出 Share/Filesystem 是记
   忆明文出设备面、导入是写入面，契约出站面清单未登记
   （按自家机制「未登记按漏闸处理」）；私密模式下导出/
   导入无闸无明说——用户当场显式操作可放行，但口径须登
   记（私密开时导出明文分享、导入绕 writePause 写记忆，
   与「暂停记忆写入」文案的边界要明说二选一）。
5. R5 P2 余项原样：入境墓碑不清本地异 id 同文既存条目
   （探针 3d 复跑仍共存）、replace 抹本机墓碑复活已忘内
   容（3c 复跑：已忘内容 active 回库，UI 替换语义未警告
   此后果）、created/updated 未来不钳（3h：+10 年 active
   落库）、cfg providerId/presetId 镜像分叉、via='merge'
   无有机写入者计 trusted、recall bench 未入仓、ORT wasm
   不在哈希清单、keyFp 53 位指纹碰撞面。
6. discover 变体残差五条（见复跑节）：预 abort 靠
   fetchImpl 守约、reader.cancel 不调、text 兜底上限后
   判、字符串 chunk 字符计数、raceAbort 监听累积。

## 十模块 + providers 逐件架构分（R5 → R6）

| # | 模块 | R5 | R6 | 判语 |
|---|---|---|---|---|
| M1 | storage.js (1392) | 9.4 | **9.4** | 导出/导入引擎本体扎实（清洗/墓碑/配额 fail-closed），UI 接线不绕闸；扣导入入境无界（RangeError）、重复 id/edges 两判法、预览双真相源的一半 |
| M2 | embedding.js (617) | 9.4 | **9.4** | 本波未动；ORT wasm 未校验记账 |
| M3 | recall.js (401) | 9.4 | **9.4** | 本波未动；bench 数据未入仓记账 |
| M4 | governance.js (1539) | 9.5 | **9.5** | 本波未动 |
| M5 | extraction.js (459) | 9.5 | **9.5** | 本波未动 |
| M6 | llm.js (1471→1537) | 9.4 | **9.5** | body 罩全程+cancelDiscovery 注册表+boundOrigin+落盘窗口三复检+缓存指纹展示同验，R5 P1 与同族 P2 一并收口；残差均为 fake 路径 P2 |
| M7 | sync.js (1250→1255) | 9.4 | **9.5** | hostRequest redirect:'error'+credentials omit 收口，出站面四闸登记；墓碑不清异 id 同文记账不压分 |
| M8 | security.js (1244) | 9.5 | **9.5** | 私密闸单源被 secretary 语音/TTS 复用，判据单源维持 |
| M9 | connect.js (836+子模块) | 9.5 | **9.5** | fetchInit 强制 redirect:'error' 且 extra 不许覆盖，pair/dispatch body 不跨源转发 |
| M10 | secretary.js (1290→1323) | 9.4 | **9.5** | 语音/TTS 私密闸 fail-closed+preferOffline 明说偏好非保证，出站面登记；头注释版本标注记账 |
| M11 | providers.js (430→556) | 9.4 | **9.5** | body 超时/取消/1MiB 上限+boundOrigin+编码回显过滤（base64/hex/倒序），契约与实现对齐；变体残差 P2 |
| — | 门面组装（settings/props 接线） | 9.5 | **9.5** | 导出/导入 UI 诚实失败五路+预览二段确认、props 签名含暂停态；扣预览双解析、备份面未登记四闸 |
| — | **整体** | 9.4 | **9.5** | **达门槛**，无 P0/P1，P2 账见上 |

## 复评条件

本席 9.5 达标，无复评前置。下一波若动导入面，建议顺位：
P2-1 引擎入境上限+lamport reduce、P2-3 引擎只读 preview
单源、P2-4 备份面登记四闸+私密口径明说，三件同属「入境/
出站面有界且登记」一课，补齐后 M1 可摸 9.5。真机项仍欠
（本席未验，不冒充）：DOCUMENTS/CACHE+Share 真机导出、
插件 authority 对齐真机分享、Android 9/10/11+ 三档权限
路径——APK 验签与代码证据不能替代真机点一遍导出再导入
回来。
