# 后端架构与状态机席独立复评 R4（super-agent-mobile @ 027983f）

评审席：架构/状态机（换人复评，双席合同 ≥9.5，本席独立打分）。
方法：读 R3 报告（整体 9.3 @ 2658aa0）必须改逐项对抗复跑自写探针
（/tmp，未改仓内代码）：ledger 绑 thash 原始换文剧本+标点变体+候选本地
换文、correct 改文/合并中间态、govern 同文合并并入、clear 在途
add/recall/correct/syncNow/import 变体、valid_until admit/sync/import
三入口全形态（+365d/0/负/字符串/null/缺失/已过期）、存量自报十种
形状、契约销账同版逐条核、判据单源全仓 grep；providers 架构审
（目录来源标注、发现 URL/协议抽象、缓存策略、默认选中、私密闸接线、
cfg providerId 迁移、换供应商 key 绑定、clear 在途发现）；embedding
模型哈希与仓内/dist/android 三处文件 sha256sum 实测；recall 阈值
评估结论核数据来源与地板数学；`npm test` 自跑连跑 3 次查 flaky。
产品口径：后端零特供、mobile 复用 Workbench API、通用缺口四项为
提案——本波未见 mobile 特供路径，认可（providers 是 BYOK 上游目录，
与连接口径无关）。

## 结论先行

**整体 9.4 / 10（R3 9.3，+0.1），未达 9.5。providers 单列 8.7。**
R3 一条 P0 + 六条 P1 本体全部切断且切得干净：背书绑 thash 后换文
重种子、correct 合并直接转 active 不留中间态、clear 在途四路丢弃
记账、valid_until 三入口同钳、存量自报自洽校验、契约 §9 销账、
判据三正则+secret 补充表收敛 M8 单源。压住 9.5 的是本波新模块
providers 的接线层新抓一条 P0 与两条同族 P1：① **换供应商自动把
已存 key 发给新供应商**——设置页点供应商按钮改 base 后用已存 key
自动发现（settings.js:377-378 + currentKeyForDiscovery 回退
store.cfg.key），llm 层 resolveDiscoveryTarget 同样不绑 key 与
provider/base 来源（llm.js:371-378），探针双向实锤 MiniMax key 发
DeepSeek 地址、DeepSeek key 发 MiniMax 地址；② import 墓碑同文
复活没跟上 sync 的 thash 收紧（同 id 同文 manual/dream 高 version
经备份导入复活且与墓碑共存）；③ 发现请求在途 clear 后完成会把
只剩 modelsCache 的 llm_cfg 写回安全区（清痕复活），且私密态
cachedModels 抛错、设置页两处无 try/catch 进屏即炸。providers 纯
逻辑层（目录标注/URL/解析/分类/默认选中/缓存清洗）质量高，病在
接线层没把「key 属于哪家」做成状态机不变量。

## 测试数字（本席实跑，非引用）

| 项 | 结果 |
|---|---|
| `npm test` 连跑 3 次 | **487/487 ×3 全绿**（含 smoke PASS、E2E 9 步 PASS），无 flaky |
| 对抗用例入仓 | R3 换文剧本/clear 在途/valid_until/二次 configure 均已入仓（sync/governance/facade tests）；本轮新抓的 key 跨供应商、import 墓碑同文、发现 clear 复活、私密 cachedModels 抛错均无用例覆盖 |

## R3 必须改逐项复跑（探针实测）

| # | R3 项 | R4 结果 |
|---|---|---|
| P0-1 | ledger 绑 thash + sync 换文不继承 + correct 中间态 | ✅ 切断三路：原始剧本 correct 合并后 A 直接 active+verified+conf0.95（中间态消除），远端 dream candidate 换文撞 active 只生成影子 candidate 不覆盖；本地候选带 trusted ledger 时远端换文胜出 ledger 重种子 via=sync、govern 不转正；标点变体（thash 相同、文本不同）同样重种子（安全方向）；correct 改文当场只留新文本 correct 记账；govern 同文合并只并 thash 相符记账且同轮转正（有机路径成立） |
| P1-2 | clear 在途竞态 | ✅ 切断：add/recall/correct/syncNow 清前发起清后完成全丢弃+stats.clear_discard_last 记账，cleared 不被解除；变体 import 在途 add 同样丢弃、清后新 add 正常解除、stats 透传 lamport_saturated。残差在 providers 发现路径（新抓 P1-3），门面本体干净 |
| P1-3 | valid_until 三入口 | ✅ 同钳：state-fragment +365d 经 admit/sync/import 全钳 created+7d；0/负/字符串三入口全按已过期 expired 不洗永生；null/缺失 state 补 +7d、非 state 保持 null；已过期 manual import 入境即 expired（窗口期撒谎消除）。残差：import created 未来 10 年不钳（sync 钳），dream 候选 govern+100d 仍不 stale 过期（P2） |
| P1-4 | 存量 ledger/verified 自报 | ✅ 基本：dream 候选+foreign manual admit/approve 记账丢弃不转正；dream active+verified 无记账摘 verified 降 candidate conf 钳 0.6；secret manual 自报 verified+admit 降 candidate。形状自洽的伪造（active+manual correct 全套、secret+approve）保留，与契约 §9.11 本机文件信任边界明说一致，不算回归。扣：via='merge' 无任何有机写入者（govern 合并并入保留原 via），却在 LOCAL_LEDGER_VIAS 计 trusted、入仓测试还拿它当合法候选 fixture——词表里有一个没人写的 trusted 印章，自洽校验口径言过其实（P2） |
| P1-5 | 契约同版收口 | ⚠️ 大半：§9 十处「实现中」全销账、§9.11 新增 R3 口径（绑文本/存量自洽/墓碑收紧/判据单源/饱和明说/二次 configure/转发降档）。残差三处反向过期：§9.11 尾巴说 M2/M3/M6 头注释仍 v1，实测三者已 v2；storage.js 头注释仍「冻结版 v1」契约未提；**providers 新模块契约零收录**（全文 grep 无 providers/供应商/discoverModels），目录/缓存/私密同闸口径只在代码注释与 README，契约纪律下新模块无契约面（P1-4） |
| P1-6 | 判据镜像收敛 | ✅ 切断：ABSOLUTE/INJECTION/STATE 三正则只在 security.js 定义，governance/sync/storage/extraction 全引用；secret 补充表并入 M8 SECRET_SUPPLEMENT_RES，extraction/secretary 不再自持；STATE 取超集（含运行中版本/监听端口）。残余：storage 迁移墓碑 thash 持一份 normalizeText 正则镜像（注释明说须逐字一致+集成测试守卫）、embedding/secretary 各持 cyrb53 变体（缓存键/去重键，非判据）——记 P2 不扣主分 |
| P2 | 二次 configure/饱和明说/秘书错误码/connect 转移表 | ✅ 四项全落地：hydrate 代际守卫+缓冲重放（入仓对抗用例）、stats 透传 lamport_saturated、secretary/not-loaded 入冻结枚举、pairing 不直达 connected 表内禁止 |

## providers 架构审（新模块单列）

**目录数据来源标注：优。** 13 条逐条 source（ccp/hermes/custom）+
verified 布尔+note 明说未实测/OAuth 未接/key 不通用；私人中转与需
额外头的 opencode 明确不进目录并说明理由；fallbackModels 只给有
依据的条目。目录是纯数据+纯函数（357 行零 IO），私密闸/落盘在
llm 接线层，分层正确。

**发现 URL/协议抽象：基本扎实。** modelsUrl 处理 /vN 结尾、完整
endpoint 粘贴剥后缀、/models 直达；双协议鉴权头正确（Anthropic
x-api-key+version / OpenAI Bearer），只带必需头、credentials omit、
key 不进 URL、错误 scrub key（401 回显探针实测打码）、错误分类
九类明说+手动兜底。扣：响应体无大小上限（res.json 全量解析后才
截 500 条，恶意/故障上游大 payload 直进内存）；fetch 未设
redirect 策略，跨源重定向时 x-api-key 自定义头去向靠浏览器默认；
modelsUrl 纯层不剥 query/userinfo（llm 层 normalized 兜住，纯层
直调 settings fake-store 兜底路径无此保护）；非私密本地端点
（Ollama）无 key 发现被拒，与 configured「本地可免 key」口径
不一致。

**缓存策略：策略对、绑定缺。** 24h 新鲜免请求、过期先展示+刷新
失败保留旧列表 stale 明说、手动强制重拉、sanitize 只留
id/时间戳/身份（探针：带 key 字段被剥）、条目/模型数双上限。
扣：缓存键不绑账号——同 provider/base 换错 key 仍命中新鲜缓存
免请求返回旧列表（探针实锤，鉴权失败被缓存掩盖 24h）；fetchedAt
未来时间戳 isCacheFresh 恒真（存量毒化可让缓存永生）。

**默认选中：优。** current 保留 > 便宜档（flash/mini/haiku/lite/
nano，mini 正则正确排除 minimax/ministral，探针验证）且便宜档内
优先目录推荐档（MiniMax 上游供 DeepSeek-Flash 时不误选）> fallback
> 首个，reason 明说。不自动改已保存 model，点选走 selectModel。

**私密闸接线：出站同闸对、读路径炸。** 未水合等确证、gateUnknown
fail-closed、私密无本地拒绝、私密有本地只走 localBase+localKey
（远程 key 不外发，探针实锤）、公网 http 拒绝带 key。扣：
cachedModels 在私密无本地时抛 DiscoveryError 而非返回 null，
settings.js:377/1205 两处调用无 try/catch——私密模式进设置页/
点供应商直接抛错断 handler；private 态缓存键 providerId 仍是
远程供应商 id 与本地 base 拼键，身份标注误导。

**cfg providerId 迁移：能读旧、镜像会分叉。** 旧 presetId 经别名表
正确迁移 providerId（minimax-flash→minimax-cn 探针实锤）；但
normalizeCfg 镜像不对称：只改 presetId 时 providerId 不跟随
（preset=deepseek-flash / provider=minimax-cn 分叉，resolve 以
providerId 为准）；清 providerId='' 时 presetId 残留；改 providerId
把 presetId 写成 provider id（preset 语义被污染，settings 靠
providerId||presetId 读法兜住）。设置页恒双传所以有机路径不爆，
API 层状态机不变量不成立。

## embedding 哈希 / recall 阈值核数据

- **模型哈希校验：真落地。** MODEL_FILE_SHA256 两文件与仓内
  models/、dist/models/、android assets 三处 sha256sum 实测全等；
  fetch 后校验通过才建 session，不符/无 subtle 拒绝加载降级 hash
  并明说；入仓测试含篡改拒绝+真文件哈希对账。扣：ORT wasm vendor
  不在校验清单；哈希钉在同包代码里防的是损坏/替换模型文件，不是
  供应链签名——口径注释已明说来源，不假装，记 P2。
- **recall 阈值评估：结论数学成立、数据不可复现。** 地板验算：
  conf0.85×0.10+recency1×0.10=0.185，bge 无关 cos~0.3×0.50=0.15，
  总分天然 >0.33，单阈值抬到 0.37 必误杀陈旧/keyword-only/hash
  降级召回——「不调阈值、另案 cos 分档闸」判断成立。但 36 事实/
  20+20 查询的 bench 脚本与原始数据未入仓，数字只活在 recall.js
  注释里，本席无法复跑核数；无关查询恒 20/20 误召回注入是已知
  残差，阈值 0.08 实际只防尾巴。证据纪律上记 P2：bench 入仓
  或数字降格为估算明说。

## 新抓必须改（探针实锤）

### P0（不修不达标）

1. **换供应商自动把已存 key 发给新供应商（key 不绑来源）**
   `src/components/settings.js:372-378,405-409` +
   `src/modules/llm.js:371-378`。有机路径：已保存 MiniMax 配置，
   在设置页点 DeepSeek/OpenAI 供应商按钮 → base 被改成新供应商、
   key 输入框为空 → currentKeyForDiscovery 回退已存 MiniMax key →
   自动 runDiscovery 把 MiniMax key 发到新供应商地址，无确认无
   提示。API 层同病双向实锤：discoverModels({providerId:'deepseek',
   base:deepseek}) 不传 key 用已存 MiniMax key 出站；
   discoverModels({providerId:'deepseek',key:deepseekKey}) 不传
   base 把 DeepSeek key 发到已存 MiniMax 地址（provider/base/key
   三者各自回退、互不校验）。修法：key 绑定来源不变量——已存 key
   只许发往已存 base 的 origin（或同 provider），目标 origin 变化
   必须用户新填 key 或显式确认；resolveDiscoveryTarget 对
   provider/base/protocol/key 做一致性校验，不一致拒绝明说而非
   拼凑出站。保存路径同族：换 base 后留空 key 保存会把旧 key
   重新绑定到新供应商，一并收口。

### P1（9.5 前应修）

2. **import 墓碑同文复活，入口与 sync 不一致**
   `src/modules/storage.js:1325-1328`。sync 已收紧（同 id 同文
   高 version 挡、墓碑不删），import merge 只比 version：同 id
   同文 manual/dream 高 version 经备份导入全部复活入 active/
   candidate 且与墓碑共存（探针三组全中）。被忘内容换管道回来
   正是 thash 防线要堵的，import 须同口径：thash 相同一律挡
   （不分 source），异文高 version 才算新建且清墓碑。sync 异 id
   同文 manual 撞墓碑 thash 仍放行（manual 保真信任边界与 thash
   收紧口径互相矛盾，至少契约明说选哪边）。
3. **发现请求 clear 在途复活 llm_cfg + 私密 cachedModels 抛错**
   `src/modules/llm.js:592-610,404-410`。发现 fetch 在途时
   _invalidateAfterClear 清空 cfg，fetch 完成后 cache=
   {modelsCache} 并落盘安全区——清痕后 llm_cfg 以只剩模型缓存的
   形态复活，cachePersisted 还报 true。发现完成须查代际（与门面
   clear 在途同口径），代际已变丢弃不落盘。cachedModels 私密无
   本地抛错改返回 null/明说态，settings 两处调用不许裸抛断屏。
4. **providers 入契约 + 契约尾巴销账** `docs/backend-modules-
   contract.md`：新增 providers 节（目录来源标注口径、发现同闸、
   缓存策略、key 绑定不变量、OAuth 未接明说）；§9.11 尾巴
   M2/M3/M6 已 v2 更正，storage 头注释 v1→v2，secretary/connect
   头注释补版本标注。契约与实现同版纪律对新模块同样适用。

### P2（记账）

5. cfg providerId/presetId 镜像分叉（只改 preset 不跟随、清
   provider 残留 preset）；缓存不绑账号+fetchedAt 未来永生；
   import created 未来不钳 evade 候选 TTL；via='merge' 无写入者
   却计 trusted（要么 govern 并入时真写 merge 记账，要么词表
   移除）；发现响应体无大小上限/redirect 策略未定；非私密本地
   无 key 发现与 configured 口径不一致；recall bench 数据未入仓；
   ORT wasm 不在哈希清单；storage 迁移 thash 规范化镜像；
   modelsUrl 纯层 query/userinfo 不剥。

## 十模块 + providers 逐件架构分（R3 → R4）

| # | 模块 | R3 | R4 | 判语 |
|---|---|---|---|---|
| M1 | storage.js (1363) | 9.4 | **9.4** | valid_until 入境同钳、换文重种子；扣 import 墓碑同文复活、created 未来不钳、头注释仍 v1 |
| M2 | embedding.js (617) | 9.2 | **9.4** | 模型文件 SHA-256 校验真落地三处实测全等；扣 ORT wasm 未校验、主线程推理照旧 |
| M3 | recall.js (401) | 9.4 | **9.4** | 阈值评估结论数学成立；扣 bench 数据未入仓不可复现、无关误召回残差 |
| M4 | governance.js (1539) | 9.3 | **9.5** | thash 绑文本+存量自洽+correct 中间态消除，佐证模型最后一公里补齐；扣 via=merge 无写入者 |
| M5 | extraction.js (459) | 9.3 | **9.5** | 判据全单源、转发/引用降 import 档且装配真接线按档 admit |
| M6 | llm.js (1336) | 9.3 | **9.2** | 私密同闸/错误 scrub 扎实；扣 providers 接线 key 不绑来源（P0 本体一半）、发现 clear 复活、cachedModels 抛错、cfg 镜像分叉 |
| M7 | sync.js (1250) | 9.2 | **9.4** | 换文重种子、valid_until 同钳、二次 configure 代际、饱和明说；扣异 id 同文 manual 撞墓碑口径矛盾 |
| M8 | security.js (1244) | 9.3 | **9.5** | 三正则+secret 补充表成全仓单源，STATE 超集收敛明说 |
| M9 | connect.js (836+九子模块) | 9.4 | **9.5** | pairing 不直达 connected 表内禁止，转移表从底线变状态机 |
| M10 | secretary.js (1290) | 9.3 | **9.4** | not-loaded 错误码入枚举；扣未来 schema 只有隔离、整状态单 JSON |
| M11 | providers.js (357) 新 | — | **8.7** | 纯逻辑层目录标注/URL/解析/分类/默认选中/缓存清洗质量高；扣 key 绑定不变量缺失（P0）、缓存不绑账号、契约零收录 |
| — | 门面组装（memory/api/assembly+settings 接线） | 9.2 | **9.4** | clear 在途四路丢弃记账、转发按档 admit、lamport 健康透传；扣设置页换供应商自动出站旧 key、私密 cachedModels 裸抛 |
| — | **整体** | 9.3 | **9.4** | 未达 9.5 |

## 复评条件

P0-1（key 绑定来源不变量：已存 key 只发已存 origin、换供应商须
新填或显式确认，resolveDiscoveryTarget 一致性校验，保存路径同
收口）修复且对抗用例入仓后可复评；P1-2~P1-4 决定能否摸到 9.5。
R3 的账本波还清了：佐证绑文本、清痕在途、入境同钳、判据单源都
是真功夫，M4/M5/M8/M9 已摸到 9.5。providers 把同一课又考了一遍
——背书要绑文本，key 要绑供应商；纯逻辑写得再干净，接线层拼凑
回退就是新的放大器形状。
