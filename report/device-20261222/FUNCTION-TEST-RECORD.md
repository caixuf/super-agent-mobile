# 小桃全功能真机测试记录表

> 用户 2026-12-22 15:22 CST 定规矩：**「各种功能你都要测试通过，做记录，给评审专家看了才能通过」**。
> 本表是评审前置门禁：每项功能必须有真机实测证据（截图路径）+ 结果（PASS / FAIL / 未验）+ 缺陷单。
> **口径：只有真机（PYB110）实测才记 PASS。** 真渲染截图、模拟器、单测、API harness 一律记「未验（真机）」，只作旁证列出，不冒充。
> 后续修复合入重打后，逐项补验销账：补验通过改 PASS 并填新包版本+新截图；缺陷修复后在缺陷单标注修复 commit 与复验截图，未复验不销账。

- 建表：2026-12-22 15:23 CST 起汇总；仓 `~/workspace/projects/sam-integrate`，分支 `integrate/merge-wave-20261222`，HEAD `0688c4a`（组件优化波合并）。
- 设备：PYB110（3B16AM004X700000），Android 17，1272×2772 / 560dpi。
- 证据包次：
  - **v36 / 1.2.0-dev**（旧包，sha256 `599bb402…`）：2026-12-22 13:40–14:52 真机验收，报告 `report/device-20261222/report.md`，截图 `report/device-20261222/shots/`（40 张 JPG，PNG 原图在远程 Windows 未全量拉回）。
  - **v37**（组件优化波新包）：`report/device-20261222/shots-v37/`，报告 `report/device-20261222/report-v37.md`。
  - **v39 / 1.2.3-dev**（终局复验，2026-12-22 15:58–16:41 CST）：APK 48,133,067 B，sha256 `2d2b754df4b7c2cde554e0873249b9880cc61fd40abbcbddb473f60ecd459c77`；4 路分片 scp（1 分 28 秒）远程合并 certutil 对账一致；`install -r -d` 保数据（手机原装他人 v87/code87，降 code 39 必须 `-d`，未卸载、未 clear）。截图 `report/device-20261222/shots-v39/` 11 张。**并发覆盖实锤**：16:29:36 他人重装 v87、16:38 又装 v88，期间截图已作废删除；关键项均在 dumpsys 核 versionName=1.2.3-dev 的窗口内完成。用户在用手机时停手避让。
- 旁证来源：各线报告（`report/greeting/`、`report/moments-scene/`、`report/persona-threads/`、`report/photo-avatar-test/`、`report/vision-20261222/`、`report/tool-emu-20261222/`、`report/merge-wave-20261222/REPORT.md`、`docs/context-signals.md`、`docs/emotion-engine.md`、`docs/memory-p0-recall.md`、`docs/phone-control.md`、`docs/connect-contract.md`、`docs/voice-spike.md`）。

## 总账（13 项）

| 结果 | 项数 | 功能 |
|---|---|---|
| PASS（真机） | 3 | 聊天（纯文本）、识图发图、朋友圈主动发+场景生图（页面+自动动态实证） |
| 部分 PASS | 3 | 记忆、权限、语音（界面打开+下载引导 PASS，模型未下载全链未验） |
| FAIL（真机实锤） | 0 | —（v39 关键项无 FAIL；D2 删除钮遮图仍在，P2） |
| 未验（真机）/放行登记 | 7 | 操控（无障碍未开启）、照片生成形象、主动问候卡本体、多形象独立会话、情境信号、情绪、连接后台 |

**终局口径（2026-12-22 16:32 用户收尾令）**：砍评审轮次、边角放行。关键项（发图识图/语音打开/无障碍状态/首页/我的/朋友圈）已真机验完；未验项登记**放行**明说，放行 ≠ 通过，不冒充 PASS。

## 逐功能记录

| # | 功能 | 真机实测证据（截图路径） | 结果 | 缺陷单 / 说明 |
|---|---|---|---|---|
| 1 | 聊天（纯文本） | v36 `shots/05-chat.jpg`、`shots/25-check.jpg`（历史保留、生成中/停止生成/插话输入状态）；v37 `shots-v37/04-chat-input.jpg`（15:19 真模型回复长文） | **PASS** | 纯文本链通。发图聊天见 #3 FAIL，不连带本项。七形象真模型样例为 API 直调旁证（`report/sao-polish/real-model-samples.md`），非真机。 |
| 2 | 记忆 | v36 用户本人聊天记忆召回正确、记忆 1→2 条（`report.md`；`shots/46-drawer.jpg` 显示「我的记忆 2 条」）；v37 `shots-v37/01-home.jpg`「我记住了 2 件事」、`shots-v37/04-chat-input.jpg`「已记住 2 条」回执 | **部分 PASS** | 基础链（自动记住+召回+回执+计数）真机成立。未验：冲突进 candidate、自动提取质量、私密模式不提取、清痕、召回质变 P0（recall@5 0.583→1.000 为合成集旁证，`docs/memory-p0-recall.md`，非真机语料）。 |
| 3 | 识图发图 | v39：`shots-v39/07-img-menu.jpg`（16:28 相册/拍照弹层可见）→ 相册选自制测试图（浅蓝底红圆「V39 TEST」，推入 Pictures 后 Photo Picker 首项选中，预览+「这是啥」chip）→ **16:38 v39 窗口（versionName 前后核 1.2.3-dev）重试发送得真识图回复**，准确描述红圆/浅蓝底/黑描边/白条文字（`shots-v39/14-img-v39-reply.jpg`）。注：选图预览一步落在他人 16:29 重装的 v87 窗口、v39 入口与发送识图为真机实证，如实分段记 | **PASS** | D1 已修复销账（v37 pi messages 结尾错误不再现）。D2 仍在：气泡图「删除」大号深色圆常驻遮图（14 图实拍），P2 放行登记。v87 窗口的 `bridge.addListener(...).then is not a function` 报错属 v87 包、非 v39，不记 v39 缺陷 |
| 4 | 语音（对话语音 + 语音速记） | v39：冷启动 428ms 无「语音界面没装配成功」toast（`shots-v39/12-cold-home.jpg`），输入栏麦克风钮在位（01/04/06/14）；点麦克风打开语音界面下载引导「先把语音模型带回家…模型约 169 MB · 建议连 Wi-Fi 下载」+「下载模型」+「先打字」出口（`shots-v39/16-voice.jpg`，16:39，versionName 核 1.2.3-dev）；RECORD_AUDIO 已 granted | **部分 PASS** | D3 已修复销账（装配失败/无麦克风钮不再现）。未验（放行登记）：169MB 模型未下载，ASR/TTS/barge-in/语音速记全链未真机跑；下载属用户决策未擅自执行 |
| 5 | 操控手机 | v39：设置→操控手机卡（`shots-v39/17-settings.jpg`、`18-phone-control.jpg`，16:40）状态徽章「未开启」，三步引导+「去开无障碍服务」+「查看操控审计」齐全；系统层核 `accessibility_enabled=0`、`enabled_accessibility_services=null`、dumpsys Enabled services 空——**无障碍实际未开启**，与任务预期「已开启」不符，App 显示与系统一致不假报 | **未验（真机）/放行登记** | 开启无障碍需用户本人操作（受限设置+锁屏验证），未擅自开启；节点读取→确认卡→执行→审计全链未验，放行登记 |
| 6 | 朋友圈主动发 + 场景生图 | v39 `shots-v39/03-moments-xiaotao.jpg`（16:10）：页眉署名跟随小桃（亲密度 47）、自动发+场景生图双开关均开、**无「让她发」按钮**；最新动态「2 分钟前」心情文案+场景生成图（海边人物图），为自动发实证 | **PASS** | 触发时机/频率闸/失败回落未逐项验，边角放行登记。页眉「甜妹·只属于你们俩」换行与亲密度区仍拥挤（v37 缺陷 4 未消），P2 |
| 7 | 照片生成形象 | 真机零证据 | **未验（真机）** | 旁证（API harness，非真机 UI）：`report/photo-avatar-test/run-log.json`（2026-12-22 15:18–15:19 CST）——consent 闸无确认拒绝 PASS、MiniMax-H3-Image 真生成 2 张（`generated-1.jpg`/`generated-2.jpg`，¥0.286，17.5s）、addGenerated PASS、clearPhotoGen 清除 PASS；`01-consent-gate.png` 为渲染图。待验：真机选照片→consent 确认→生成→设为形象→清痕全链。 |
| 8 | 主动问候 | v39 冷启动（force-stop，TotalTime 428ms）首页问候文案正常（`shots-v39/12-cold-home.jpg`），**问候卡未出现**——同日同时段已问候/间隔闸拦截属预期防烦行为，但卡本体本轮未拍到 | **未验（真机）/放行登记** | 需新时段/隔日或新形象首问候才能实证卡本体；未清 greeting 状态（不在授权内）。放行登记，不记 PASS |
| 9 | 多形象独立会话 | v39 本轮未切形象（并发覆盖+用户用机窗口有限，按收尾令砍边角）；v37 半过证据保留（晴晴空线正确、切回小桃历史丢失 P0） | **未验（真机）/放行登记** | v37 历史丢失缺陷在 v39 是否修复**未复验**，明说挂账；切形象+朋友圈署名跟随的另一半（切后署名）同未验。放行登记 |
| 10 | 情境信号（日历/短信/天气/位置） | 真机零证据 | **未验（真机）** | 旁证：`tests/context-signals.test.mjs`、真渲染 `report/context-signals/shots/`（01-home、03-care-toggles）；`docs/context-signals.md` 明说真机未验，且其引用的 `report/context-emu/` 目录**不存在**（账实不符，待该线补或改文档）。待验：四路逐项授权弹窗、拒绝明说 denied、短信只分类不上传、天气真查、位置围栏。 |
| 11 | 情绪引擎 | 真机仅见亲密度数值（v37 `shots-v37/01-home.jpg`「亲密度 普通 · 9」），情绪状态变化/语气联动无实测 | **未验（真机）** | 旁证：`tests/emotion.test.mjs` 15 项 + wiring 2 项、真渲染三场景 `report/emotion-v1/shots/scenes.png`；`docs/emotion-engine.md` 明说模拟器装包未做、真机手感未验。待验：夸她涨好感、吐槽先共情、深夜催睡、设置页「她的心情」可查可重置、私密不更新。 |
| 12 | 连接后台（工具层派单） | v36 `shots/46-drawer.jpg`「连接主机未连接」、设置「连接主机未配置独立运行」；真机连真主机零证据 | **未验（真机）** | 旁证：模拟器端到端已通（派单→受理→done→小桃转述，`report/tool-emu-20261222/shots/01-home.png`…`07-final.png` + `tool-verify2.log`）；`docs/connect-contract.md` 明说真主机联调与真机未做、LAN/Tailscale http cleartext 真机大概率被原生层拦截。待验：真机经 tailscale serve https 配对→派单→胶囊 done 闭环→记忆同步。 |
| 13 | 权限 | 相机：v36 `shots/30-camera-entry.jpg` 系统弹窗实拍，点「使用时允许」后 dumpsys `CAMERA granted=true`。通知：装前已 `POST_NOTIFICATIONS granted=true`，权限区显示已开启（`shots/37-secretary-scroll.jpg`，已开启 6/10），**系统弹窗未截**。麦克风：`RECORD_AUDIO granted=false` 未申请，弹窗未截（点击落点偏移跳通知使用权设置页，`shots/38-mic-perm-dialog.jpg` 为空白过渡页）。无障碍：未开启（见 #5）。日历/短信/位置：未申请未验 | **部分 PASS** | 相机 PASS；通知状态 PASS、弹窗未验；麦克风 FAIL 连带 #4（D3/D4）；其余未验。撤销后重触发未做（无明确授权不撤销用户已授权限）。 |

### 附带已验（非 13 项，v36 真机）

| 项 | 结果 | 证据 |
|---|---|---|
| 首页双主题切换（粉白/澜姐深空） | PASS | `shots/02-after-unlock.jpg`、`shots/04-home-nova.jpg` |
| 我的/设置（模型 API 已配置、key 不回显、备份、图标四款、系统提示词入口） | PASS | `shots/06-me.jpg`、`14`–`23`、`33`、`34`、`42`、`44`、`45` |
| 抽屉 / 贴身秘书页（事项/提醒/通知摘要/权限区 6/10） | PASS（页面层） | `shots/46-drawer.jpg`、`35-secretary.jpg`、`37-secretary-scroll.jpg` |
| 冷启动 / 帧率 | PASS | 冷启动 478/525 ms；gfxinfo 1250 帧 janky 0.64%，p50 12ms/p99 25ms（`report.md`） |
| 装包保数据升级（v23→v36，未卸载未清数据） | PASS | `report.md` |

## 缺陷单

| 编号 | 严重度 | 缺陷 | 证据 | 状态 |
|---|---|---|---|---|
| D1 | P0 | 发图聊天必失败（v37 pi messages 结尾错误） | v37 `shots-v37/07-img-sent-error.jpg` | **已修复销账**：v39 真识图回复 `shots-v39/14-img-v39-reply.jpg` |
| D2 | P2 | 气泡图片「删除」大号深色圆常驻遮图；预览条删除 × 过大遮缩略图 | v37 `07-img-sent-error.jpg`；v39 `shots-v39/14-img-v39-reply.jpg` 仍现 | 开放，P2 放行登记 |
| D3 | P0 | 语音界面装配失败（v36/v37 冷启动 toast+无麦克风钮） | v36 `shots/28-state.jpg`；v37 `04-chat-input.jpg` | **已修复销账**：v39 冷启动无 toast、麦克风钮在位、语音界面打开下载引导 `shots-v39/16-voice.jpg` |
| D4 | P1 | 贴身秘书语音速记不可用：报「系统无语音识别服务」，不弹麦克风权限，`RECORD_AUDIO` 始终未申请 | v36 `shots/36-mic-dialog.jpg`（误名） | 开放 |
| D5 | P2 | attach 弹层视觉不可见（模拟器旧快照） | `report/vision-20261222/emu/02-attach-menu.png` | **已销账**：v39 `shots-v39/07-img-menu.jpg` 弹层清晰可见 |
| D6 | P2 | 截图命名多处误名（24/27/36/38/39/47 等），证据引用易错位 | v36 `report.md` 已逐个标注 | 记录层已标注；后续轮次截图按功能命名 |
| D7 | P2 | `docs/context-signals.md` 引用不存在的 `report/context-emu/` | 仓内查无此目录 | 待情境线补证据或改文档 |

## 待验清单（修复合入重打后逐项补验销账）

> 每项补验须留真机截图（新包 shots 目录，功能命名）并回填本表结果列；FAIL 项先修 D1/D3/D4 再验。涉及扣费/授权的动作先经用户确认（生图约 ¥0.143/张、撤销通知权限、无障碍开启、连真主机）。

- [ ] **识图发图（D1/D2/D5）**：相册选图+拍照各发一张得真识图回复；多图（≤4）、纯图无文案、busy 时发图明说；删除钮不遮图；attach 弹层可见。
- [ ] **语音（D3/D4）**：冷启动无装配失败 toast、麦克风钮在位；首次点击弹麦克风权限真弹窗并截图；模型下载→按住说话→ASR→回复→TTS 朗读全链；barge-in 打断；语音速记可用或明说降级。
- [ ] **记忆补验**：冲突事实进 candidate 不进召回、私密模式不提取、清痕后计数归零、跨形象共享记忆召回。
- [ ] **操控**：开启无障碍（用户确认）→读屏节点→确认卡→执行一步→审计记录；支付/密码页停手。
- [ ] **朋友圈主动发+场景生图**：触发事件真发一条（费用明示后真生成一张图回填）、失败回落徽标、双开关可关、FAB 无、深夜静默/频率闸。
- [ ] **照片生成形象**：真机选照片→consent 确认→生成→设为当前形象→首页/聊天生效→删除清痕；无 consent 拒绝。
- [ ] **主动问候**：冷进 App 出问候卡、切后台 ≥30 分钟回前台出卡、<30 分钟不出、设置关闭后不出、私密模式不出。
- [ ] **多形象独立会话**：小桃/澜姐各发一句切换互不可见、切回历史在、升级迁移旧历史不丢、吃醋开关默认关。
- [ ] **情境信号**：日历/短信/位置逐项授权弹窗+拒绝 denied 明说；天气真查显示；短信只出类别不出正文/验证码；聊天 guidance 自然提及日程。
- [ ] **情绪**：连夸好感涨、吐槽共情、设置页心情可查/重置、私密模式不更新。
- [ ] **连接后台**：真机配对真主机（tailscale serve https）→派单→胶囊 done 闭环→结果转述；断连明说不假成功。
- [ ] **权限补验**：麦克风真弹窗（随语音项）；通知弹窗（须用户同意撤销后重触发，或新装机验）；日历/短信/位置弹窗（随情境项）；无障碍开启页（随操控项）。
- [ ] **v37 轮报告对账**：`shots-v37/` 6 张截图补验收报告，与本表 v37 判定逐条对账（尤其 D5 attach 弹层、问候卡有无）。

## v39 终局复验附记（2026-12-22 16:41 CST）

- 首页无技术胶囊 ✅（`01-home.jpg`/`12-cold-home.jpg`，只有亲密度胶囊；亲密度 47→53、记忆 10 条保数据）、我的页低密度 ✅（`02-me.jpg` 用户卡+亲密度卡+形象/朋友圈/记忆/设置 4 行）、聊天真回复 ✅（`06-chat-reply.jpg`）、发图识图 ✅（`14-img-v39-reply.jpg`）、语音打开下载引导 ✅（`16-voice.jpg`）、朋友圈署名跟随+无「让她发」✅（`03-moments-xiaotao.jpg`）、操控手机卡 ✅ 页面层（`18-phone-control.jpg`，无障碍未开启如实显示）。
- 放行登记（未验明说）：主动问候卡本体、多形象独立会话（含 v37 切回历史丢失是否修复）、无障碍开启后操控全链、语音模型下载后 ASR/TTS 全链、照片生成形象、情境信号、情绪、连接后台、记忆冲突/candidate 等边角。
- 并发覆盖：16:29:36 v87、16:38 v88 被他人装入同一手机，v39 证据窗口逐项核 versionName；终局时手机为 v39/1.2.3-dev（16:40 核）。后续真机轮须单线独占手机，避免多线抢装。
- 状态变更：装 v39 三次（均 -r -d 保数据）、发 v39test 一条+测试图一张（已得回复）、推测试图至 Pictures/v39-test.jpg、force-stop 冷启动一次；未下载语音模型、未开无障碍、未清数据、未改形象/昵称。含私人内容的相册选择器截图已删除未入仓。

## 评审门禁说明

- 本表随包走：每次重打真机轮更新包次、结果与截图路径；评审专家以本表为准，表外口头「测过了」不算。
- 13 项全部 PASS（或用户明说放行并记录放行项）才算满足「各种功能测试通过」；放行 ≠ 通过，照旧分开记。
