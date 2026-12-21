# 后端架构与状态机席独立复评 R17（super-agent-mobile @ d7ebfb5）

评审席：架构/状态机（换人复评，双席合同 ≥9.5，本席独立打分）。
方法：读 R16 架构席报告（9.5 守线，P3 四项）；`git diff
42eae2d..d7ebfb5` 后端面全量审（connect/connect-http/llm/
providers/native-http/sync、settings 三件、connect-sections、
app-shell 抽屉抽件、secretary 头注、契约三份）；五处调用方
grep 对账；import-graph 自跑；探针 /tmp/r17probe.mjs（none
口径/未配置 transport/buildFetchInit 覆盖防线/providers 错误
transport）；全量测试自跑。未改源码、未碰设备。

## 结论先行

**整体 9.5 / 10（R16 9.5 → 9.5），守线达标。** 本轮增量正对
R16 架构席 P3 清单逐项收口，且收法在架构正道上：① transport
双判定源收单源——connect `outbound(init)` 唯一判定，health 用
`buildFetchInit(cfg)` 构造同源等价 init 喂同一函数，未配置报
`none` 不再拿「若出站将走的通道」冒充（R16 探针项实测已修）；
② 五处口径统一——llm/providers/settings 旧三调用方全改
`resolveOutboundFetch` 带 transport 明说，缓存命中 `null`、
出站前拒绝不带通道，「没出站不冒充」口径贯穿；桥与 fetch
皆无报 `none`+rejected 明说，消旧 web-fetch 假绿；③ secretary
组件头注更正+双真源债明说记账；④ app-shell 抽屉抽件接缝
干净（容器留状态/焦点救援、抽屉件只读渲染+回调上抛、destroy
链完整、smoke 豁免登记+陈旧守卫）。契约三份同波同步（连续
第六波）。无 P0/P1/P2、无一票否决。必须改 **0 条**；新抓 P3
五项（settings 通道 mount 期冻结、发现错误 UI 不呈现
transport、预 abort 误带 transport、defaultFetch 死导出+
transportLabel 落层、llm 发现返回注释未同步）+记账延续。

## 测试数字（本席实跑，非引用）

| 项 | 结果 |
|---|---|
| `node --test tests/*.test.mjs` | **833/833 pass**（76s），与基线宣称一致 |
| `node scripts/import-graph.mjs` | exit 0，无环 |
| 本席探针 | unpaired health.transport='none'（R16 为 native-bridge，已修）；无桥无 fetch transport='none'+rejected TypeError；buildFetchInit extra credentials 双向不可覆盖；providers no-base 无 transport、network 带 injected；预 abort 带 injected（见 P3-3） |

## 本轮增量判定

**transport 单源** ✅：`buildFetchInit` 把 cfg.auth→credentials
置位+redirect:'error' 收一处，extra 覆盖 credentials 被删防
双源复活（探针双向实证）；connect `outbound(init)` 注入>
飞书 cookie 例外（无 fetch 时 none+rejected，不再同步抛）>
桥/Web/none 四态，实际请求与 health 同喂此函数，状态机转移
表未动。飞书例外判定仍在 init 层且置位源唯一，grep 核实无
旁路置 credentials:'include'。

**五处口径统一** ✅：llm（transport getter+chat 错误
err.transport+发现结果/错误/缓存 null）、providers（结果/
错误 transport，出站前拒绝不带）、settings（测试连接结果+
发现 meta 带 transportLabel）、sync（none 口径对齐新单源）、
connect（health+连接中心健康卡 UI 呈现，飞书/CORS 明说不再
只藏 API 面）。`transportLabel` 文案单源三处 UI 共用，未知值
原样回显、null 明说未出站。settings-provider 发现路仅真注入
才透传 fetchImpl、不拿已解析函数冒充 injected，是本波最见
功力的一笔。grep 核实 src 内 defaultFetch 零生产消费者、
无第六处出站面。

**secretary 头注** ✅：陈旧「M10 尚未落地」更正为现行对齐
接口，双真源（sa_tasks_v1 明文 vs secretary kv 加密）债在
头注明说未排期不宣称统一——R16 P3-4 头注半销账，双真源
合并仍欠排期（记账延续）。

**抽屉抽件** ✅：app-shell 572+drawer 201，容器保留
drawerOpen/setDrawer 焦点救援（focus:false 时滞留焦点回收
抽屉钮），抽屉件只读快照渲染、动作回调上抛、不直改路由/
store，destroy 链 container→drawerCtl 完整；smoke SUBMODULES
豁免登记且有陈旧豁免报错守卫，前端契约 §9.2 同波登记。
家族合计 773 vs 抽件前基线 682，+91 为契约注释/ctx 构造
overhead，契约明说不藏——抽件买的是单件上限与接缝，非行数。

**契约一致性** ✅：后端契约已迁桥口径段、connect 契约
transport 四值+单源判定、前端契约 C02 行数/§9.2 抽件，
全部同波；连续第六波同波同步。

## 新抓清单

### P0/P1/P2

无。必须改条数：**0**。

### P3

1. **settings 测试连接通道 mount 期冻结**：settings.js 在
   mount 时解析 outbound 一次，fetchImpl+transport 成对下传
   ——标签与实际一致（不假绿），但桥晚注入后测试连接仍走
   mount 当刻的 web-fetch，与 sync/connect/llm/providers
   「按请求解析、不被创建时间锁死」口径差一截；同一 settings
   页内发现路已按请求重解析、测试连接路冻结，两路两口径。
   建议测试连接点击时重解析（注入态不变）。
2. **发现错误 UI 不呈现 transport**：providers/llm 错误已带
   transport（API 面齐），但 settings-provider 发现 catch
   只拼 message/hint，错误面 meta/状态卡不带通道——恰是
   web-fetch 回落被 CORS 拦时最需要明说的场景，成功面有
   标签、失败面没有。建议 catch 拼 transportLabel(e.transport)。
3. **预 abort 误带 transport**：providers discoverModels 预
   abort 零出站（注释明说不出站），但 catch-all 给
   DiscoveryError 统一补 transport，本席探针实证 aborted 带
   'injected'，与 DiscoveryError 头注「没出站不冒充通道」
   自相矛盾。另 llm 发现 assertStillValid 复检丢弃错误
   （真出站后）反而不带 transport。两处口径互换，建议对齐。
4. **defaultFetch 死导出+transportLabel 落层**：src 内
   defaultFetch 已零生产消费者，仅 tests/r16-p3 引用，
   「保留导出兼容」无兼容对象，建议删导出或登记保留理由；
   transportLabel 是 UI 人话文案落 M12 后端模块，components
   三件直 import modules/native-http 新边未在契约 §5/前端
   契约依赖面登记（文案单源 rationale 成立，登记欠一笔）。
5. **llm 发现返回注释未同步**：discoverModels 头注返回形态
   仍为旧字段表，无 transport；契约已更新、代码注释滞后，
   下波顺手。

记账延续：R16 P3-3 versionCode 派生脆弱面本波未动（覆盖口
校验+改写历史抬号口径仍欠落字）；providers 寄居 helper
三件（966 行，本波又往 providers 加 transport 件——R15
条件④「往 providers 加传输件前先迁出」边缘触发，transport
是字段非传输逻辑，本席不扣，但下次再动消费者应一并迁出）；
任务双真源合并未排期；oversize 文案四处复制；npm test 末环
耦合现存 APK；r16-p3 部分断言为源码正则静态对账非行为
（llm err.transport/settings 标签接线），行为面靠探针+DOM
套件补；runChat 水合/gateUnknown 双段重复（存量）；dispatch
catch 零值噪声、source='none'、guard.dispose 手工契约、
共享 abort 样板、patrol 上屏、cfg 镜像、bench 未入仓、ORT
哈希、keyFp 碰撞、同形字枚举、scrub 投影重建、浅冻结补冻
视图、import-graph 三份扫描器、计时断言阈值（本波全量绿）
延续。

## 模块逐件架构分（R16 → R17）

| # | 模块 | R16 | R17 | 判语 |
|---|---|---|---|---|
| M1 | storage.js (2155) | 9.5 | **9.5** | 本波未动 |
| M2 | embedding.js (617) | 9.4 | **9.4** | 本波未动，垫底之一 |
| M3 | recall.js (401) | 9.4 | **9.4** | 本波未动，垫底之一 |
| M4 | governance.js (2195) | 9.5 | **9.5** | 本波未动 |
| M5 | extraction.js (459) | 9.5 | **9.5** | 本波未动 |
| M6 | llm.js (1682→1702) | 9.5 | **9.5** | transport getter/err/发现三面明说，P3-2 销账；注释滞后记 P3-5 |
| M7 | sync.js (1352→1354) | 9.5 | **9.5** | none 口径对齐单源 |
| M8 | security.js (1244) | 9.5 | **9.5** | 本波未动 |
| M9 | connect.js (881→897)+子模块 | 9.5 | **9.5** | outbound 单源+未配置 none，P3-1 销账 |
| M10 | secretary.js (1346) | 9.5 | **9.5** | 本体未动；组件头注更正，双真源记账延续 |
| M11 | providers.js (949→966) | 9.5 | **9.5** | 发现结果/错误 transport；预 abort 误带记 P3-3，helper 寄居延续 |
| M12 | native-http.js (343→372) | 9.5 | **9.5** | none 口径+transportLabel 单源；死导出/落层记 P3-4 |
| — | 构建链（build.gradle/keystore/verify-apk） | 9.5 | **9.5** | 本波未动；versionCode 脆弱面记账延续 |
| — | **整体** | 9.5 | **9.5** | **守线达门槛**，无 P0/P1/P2，必须改 0 条；R16 P3-1/2/4(头注) 销账，新抓 P3 五项+记账延续 |

## 复评条件

本席 9.5，达双席合同线。后续波次守线条件（P3 不阻塞，
回潮才扣）：①契约同波同步保持（连续六波），新跨模块边
（含 components→modules）先登记；②新增出站面必须登记四闸
+transport 明说+按请求解析，settings 测试连接改按请求
解析后五处真一口径（P3-1）；③「没出站不冒充通道」口径
全错误面一致（P3-3）；④helper 寄居 M11：下次再动
sync/connect/llm/settings 任一消费者或往 providers 加
传输件前先迁出；⑤versionCode 改写历史/覆盖口径落字
（R16 P3-3）；⑥任务双真源合并排期明说。已知残差明说：
真机未验（桥路真机、cancel 时序）、真主机联调未做（配对/
同步端点提案未实现）、E4 旧包处置+离机托管未闭、patrol
不上屏、耗时阈值宽松。
