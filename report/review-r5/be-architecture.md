# 后端架构与状态机席独立复评 R5（super-agent-mobile @ e456481）

评审席：架构/状态机（换人复评，双席合同 ≥9.5，本席独立打分）。
方法：读 R4 报告（整体 9.4 / providers 8.7 @ 027983f）必须改逐项
自写探针复跑（/tmp/r5probe.mjs，未改仓内代码）：key 绑定双向原形
+ origin 变体（:443/userinfo 伪装/尾点 host/http 同 host/同 origin
异 path）、保存路径换 origin（留空/掩码/未传/显式 typed 同 key/
confirmKeyReuse，localBase/localKey 同族）、私密 localKey、discover
代际（clear/_invalidateAfterClear/save/开私密在途）、取消（fetch
阶段/body 阶段/错误体阶段）、缓存指纹与 fetchedAt 毒化、import
墓碑 thash（同/异 id/标点/入境墓碑 vs 本地异 id 同文/无 thash 旧
墓碑/replace）；契约 providers 收录逐条核；`npm test` 自跑连跑
3 次查 flaky。

## 结论先行

**整体 9.4 / 10（R4 9.4，持平但成分全换），未达 9.5。
providers 8.7 → 9.4。** R4 一条 P0 + 三条 P1 本体全部切断，
且顺手清了 R4 五条 P2（缓存绑 key 指纹、fetchedAt 未来毒化、
redirect:'error'、本地免 key 发现口径、modelsUrl 纯层剥
userinfo/query、storage 头注释 v2）。key 绑定已成状态机不变量：
已存 key 只发已存 origin，换家未填不出站、typed 同 key 换 origin
拒绝、保存/测试双路同收口，origin 变体攻击全挡。压住 9.5 的是
本轮变体新抓一条 P1：**discover 的超时与取消只覆盖 fetch 头
阶段，body 阶段（res.json/res.text）无超时、无取消、无大小
上限**——上游慢滴/挂死 body 时发现请求永不 settle，契约出站面
清单登记的「signal 取消」与 10 秒超时明说在 body 阶段失实；
同模块 chat 有 total+idle 双计时覆盖 body，discover 是唯一漏的
出站面。修这一条 + 对抗用例入仓即可复评冲 9.5，其余新抓均为
P2 记账。

## 测试数字（本席实跑，非引用）

| 项 | 结果 |
|---|---|
| `npm test` 连跑 3 次 | **3/3 exit 0**（含 smoke、E2E 14 步 PASS），无 flaky；提交信息口径 503 测试 |
| 对抗用例入仓 | R4 四项均已入仓：providers.test R4 P0 key 绑定双向/代际/模型 id 过滤/指纹+毒化/可取消五组，storage.test R4 P1 import 墓碑同文组。本轮新抓 body 阶段取消/超时、入境墓碑清本地异 id 同文均无用例覆盖 |

## R4 必须改逐项复跑（探针实测）

| # | R4 项 | R5 结果 |
|---|---|---|
| P0-1 | key 绑定来源（双向） | ✅ 切断：已存 MiniMax 换 DeepSeek 无 key → kind=no-key 明说、零出站；typed 已存 key 发新 origin → kind=key-mismatch 零出站；反向（DeepSeek 已存换 MiniMax）同挡；同 origin 复用合法出站。新填异 key 配显式 base 放行（用户当场意志，口径明说）。变体全挡：userinfo 伪装 `api.deepseek.com@evil.example.com` 无 key 扣住/typed 已存 key 拒绝、尾点 host 视为异 origin 扣住、http 同 host insecure 拒绝、:443 归一同 origin 合法复用、同 origin 异 path 复用（origin 粒度，契约明说）。settings 侧 currentKeyForDiscovery 同口径、切家清 typed key、占位文案明说旧 key 不带过去 |
| P0-1 同族 | 保存路径换 origin | ✅ 基本切断：换 base 掩码/未传 key 保存拒绝（gov/rejected 明说），settings validate 挡留空换 origin 且已存 secret 透传只在同 origin（保存+测试连接双路）。两处语义残差记 P2：① API 层显式 typed 与已存相同的 key 换 origin 放行保存，与 discover 的 typed 同 key 拒绝口径不对称（注释明说「显式带 key=当场配对意志、settings 不透传已存 secret」，有机路径安全，但同一不变量两入口两种判法）；② 显式传 `key:''` 换 origin 保存成功且把已存 key 清空（localKey 同）——不是泄漏是静默清 key，settings 层挡住、API 层语义未明说 |
| P1-2 | import 墓碑同文 thash | ✅ 切断：同 id 同文 manual 高 version、异 id 同文 dream、标点变体三路全挡 added=0、墓碑不删，与 sync 收紧对齐且异 id 同挡（比 sync 还严一格，契约/注释明说 source 不豁免）；replace 备份内同文过滤入仓用例覆盖。残差 P2：入境墓碑不清除本地已存在的异 id 同文条目（探针 8b：墓碑与同文条目共存，sync 同病——thash 只挡入境、不传播清除既存副本）；无 thash 旧墓碑异 id 同文仍复活（8c，旧数据无文本可算，信任边界需明说）；replace 整库恢复抹本机墓碑、旧备份可复活本机已忘内容（8d，replace 语义本身，但契约未明说此后果） |
| P1-3 | discover 代际 + 私密 cachedModels | ✅ 切断：fetch 在途 clear/_invalidateAfterClear → kind=aborted、cfg 空、安全区无 llm_cfg 残留（不以只剩 modelsCache 复活）；在途 save 新配置 → aborted 不覆盖； 在途开私密 → kind=private 丢弃。落盘队列代际守卫使排队旧写自动作废，与门面 clear 同口径。cachedModels 私密无本地返回 null 不抛，settings 两处另有 try/catch 兜底；私密发现传远程 base+远程 typed key 也只走 localBase+localKey（探针 4a 出站地址/头实锤），私密缓存键 providerId='local' 身份诚实 |
| P1-4 | providers 入契约 + 尾巴销账 | ✅ 落地且超额：契约 §4 M11 全节（目录标注口径含用户面禁溯源黑话、发现同闸、key 绑定不变量、代际+私密复检、缓存指纹、错误分类、自动出站明说）+ **出站面清单表**（八个出站面逐面登记代际/私密/清痕三闸，新增出站面未登记按漏闸处理——这是把 R4 教训变成机制，架构分加分项）；§9.11 尾巴更正、storage 头 v2。残差：M9 connect/M10 secretary 头注释仍无契约版本标注，契约已明说归各自模块线（记账不扣主分） |

## 变体攻击结果（本轮新增面）

- **保存路径换 origin**：见上表。localBase/localKey 同族同判
  （掩码/未传拒绝、显式 '' 清空、typed 同值放行），口径一致。
- **localKey**：私密态 discover 完全忽略入参 base/key/providerId，
  只用 localBase+localKey；远程 key 永不发本地、本地发现偷不走
  远程。非私密本地端点免 key 发现与 configured 口径已统一
  （R4 P2 销账）。
- **缓存指纹**：首拉落 keyFp（16 hex cyrb53，只记指纹不记 key，
  与 key 同住安全区不新增暴露面）；同 key 新鲜命中免请求、换 key
  不吃新鲜缓存强制重拉（探针 7a–7c）；fetchedAt 未来条目
  sanitize 丢弃、isCacheFresh 负 age 不算新鲜（7e/7f）。残差：
  指纹是 53 位非密码学哈希，碰撞构造可让换 key 吃旧缓存——
  攻击者须先能写 llm_cfg 安全区或找到碰撞 key 对，实际风险低，
  记 P2 不扣主分；过期缓存兜底在 keyWithheld 时仍展示旧列表
  （stale+error 明说，不出站，可接受）。
- **取消**：fetch 阶段 AbortSignal → kind=aborted ✅；**body
  阶段取消与超时双失效**（探针 6b/6c：res.json/res.text 挂死
  时 timeoutMs=100 与 signal.abort 均不 settle，600ms 仍挂）。
  根源：providers.discoverModels 的 timer 与 abort 监听在 fetch
  resolve 后 finally 清除，body 读取在保护圈外；且 res.json
  全量解析无大小上限（R4 P2 原样保留）。settings 侧 seq 守卫+
  cancelDiscovery 重启用按钮使 UI 不假死，但 llm 层 promise
  泄漏、重复触发累积挂死请求，代际复检也永远等不到。

## 新抓必须改（探针实锤）

### P1（9.5 前应修，无 P0）

1. **discover body 阶段无超时/取消/大小上限**
   `src/modules/providers.js:357-440`。timer+abort 只罩 fetch
   头阶段，`res.text()`（错误体）与 `res.json()`（成功体）在
   finally 清除保护后裸读：上游慢滴/挂死 body → 发现永不
   settle，10 秒超时与 signal 取消明说失实，契约出站面清单
   「providers 纯函数：调用方负责 signal 取消」登记与实现不符
   （调用方传了 signal 也取消不掉 body）。同模块 chat 有
   total+idle 双计时罩全程，discover 是唯一漏面。修法：body
   读取留在 timer/abort 保护圈内（或 reader 分片读+上限字节
   数截断明说），超时/取消落 kind=timeout/aborted；大 payload
   上限一并收口。对抗用例入仓（body 挂死+超时、body 阶段
   abort、超大 body）。

### P2（记账）

2. 入境墓碑不清除本地异 id 同文既存条目（import/sync 同病，
   thash 只挡入境不传播清除）；无 thash 旧墓碑异 id 同文可
   复活；replace 抹本机墓碑后果契约未明说。
3. save 显式 typed 同 key 换 origin 放行 vs discover 拒绝，
   同一不变量两判法；显式 `key:''` 换 origin 静默清已存 key
   语义未明说（settings 均已挡，API 层口径补明说即可）。
4. cfg providerId/presetId 镜像分叉仍在（只改 presetId 且已有
   providerId 时不跟随，normalizeCfg 未动）；via='merge' 仍无
   有机写入者却计 trusted；recall bench 数据未入仓；ORT wasm
   不在哈希清单；import created 未来不钳——R4 P2 余项原样，
   本波未动，不重复扣分但账还在。
5. keyFp 53 位非密码学指纹碰撞面（实际风险低，见上）。

## 十模块 + providers 逐件架构分（R4 → R5）

| # | 模块 | R4 | R5 | 判语 |
|---|---|---|---|---|
| M1 | storage.js (1392) | 9.4 | **9.4** | import 墓碑 thash 与 sync 对齐且异 id 同挡、头注释 v2；扣入境墓碑不清本地异 id 同文、replace 抹墓碑未明说 |
| M2 | embedding.js (617) | 9.4 | **9.4** | 本波未动，模型哈希校验口径维持；ORT wasm 未校验记账 |
| M3 | recall.js (401) | 9.4 | **9.4** | 本波未动；bench 数据未入仓记账 |
| M4 | governance.js (1539) | 9.5 | **9.5** | 本波未动，thash 绑文本+存量自洽维持；via=merge 记账 |
| M5 | extraction.js (459) | 9.5 | **9.5** | 本波未动 |
| M6 | llm.js (1471) | 9.2 | **9.4** | key 绑定不变量+代际/私密复检+缓存指纹接线全部落地，R4 P0 本体切断；扣 body 阶段超时/取消漏面（与 M11 共担）、save typed 判法不对称、cfg 镜像分叉 |
| M7 | sync.js (1250) | 9.4 | **9.4** | 本波未动；墓碑不清异 id 同文与 import 同病记账 |
| M8 | security.js (1244) | 9.5 | **9.5** | 本波未动，判据单源维持；providers 纯层自带端点闸复用单源 |
| M9 | connect.js (836+子模块) | 9.5 | **9.5** | 本波未动；头注释无契约版本标注记账 |
| M10 | secretary.js (1290) | 9.4 | **9.4** | 本波未动；头注释版本标注记账 |
| M11 | providers.js (430) | 8.7 | **9.4** | 纯层自带端点闸/剥 userinfo/redirect 拒绝/指纹/毒化清洗/模型 id 过滤，契约 M11+出站面清单收录；扣 body 阶段无超时取消无大小上限（P1 本体） |
| — | 门面组装（settings 接线） | 9.4 | **9.5** | 切家清 typed key、占位/hint 明说、currentKeyForDiscovery 同口径、validate 保存/测试双挡、cachedModels 双层不炸、cancelDiscovery+seq 守卫 |
| — | **整体** | 9.4 | **9.4** | 未达 9.5，差一条 P1 |

## 复评条件

P1-1（discover body 阶段超时/取消/大小上限 + 对抗用例入仓）
修复后可复评，届时 M6/M11 有望 9.5、整体摸 9.5。R4 的账
还清了：key 绑供应商与背书绑文本同一课，这次接线层把不变量
做进了状态机，还沉淀出出站面清单机制——以后新增出站面先登记
三闸，这条机制本身值分。剩下的是同一出站面的最后一公里：
请求发出去之后，body 也要有人管。
