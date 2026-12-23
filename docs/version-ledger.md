# 版本账（2026-12-22 18:35 CST 钉死，别搞乱）

| 版本 | code | 状态 |
|---|---|---|
| v1.1.0 | 30 | 公开 Release，已被取代 |
| v1.3.0 | 40 | 打包，未装真机（场景词/小模型优先缺陷，已废） |
| **v1.3.1** | **41** | **已装用户 OnePlus 16（dumpsys 实测 2026-12-22 18:24）+ 公开 Release** |
| v1.3.2 | 42 | 最终版候选：对话框低密度恢复（间距20/气泡76%/留白20），1196 测试+e2e PASS，APK 已打（sha256 443d204e…），**待真机装机 AB 后发 Release** |

分支：集成线 `integrate/merge-wave-20261222` @ 5f9fcf4；本地 main 未合（主仓工作区有未提交改动，合前先处理）；公开仓 main 未合快照。
模型口径：大模型永远优先（默认 MiniMax-M4），本地小模型只离线兜底；用户已存选择需在模型 API 页改选 M4（未真机核）。
残差：语音/操控全链真机未验、切形象历史、聊天低密度真机 AB、三席 8.6/8.7/8.5 放行未达 9.0。
| v1.3.3 | 43 | 人设拉满+朋友圈修复+糖糖，1198 测试，APK 48,362,877 B sha256 844f8253…，公开 Release 已发 2026-12-22 21:51 CST，下载回验 sha256 一致；真机 AB 仍欠 |
| v1.3.4 | 44 | 自定义端点双协议+局域网修复（cleartext 放行/私有地址自动 OpenAI/本地免 key），1202 测试+smoke+e2e PASS，APK 48,363,373 B sha256 5067cc7c…，家里 llama.cpp 尾网真连 models+chat 通；未发 Release、真机装机 AB 待用户覆盖装验 |
| v1.3.5 | 45 | 已保存模型一键切换（保存过的自动入列、点选整套换地址/key/协议、非当前可删），1205 测试+smoke+e2e PASS，APK 48,365,547 B sha256 b31c13a8…，真渲染截图 report/model-profiles-20261222/；未发 Release、真机覆盖装 AB 待验 |
| v1.3.6 | 46 | 私有/局域网端点放宽超时（总600s/idle180s，本地9tok/s长历史不中断；公网不放宽、显式传参尊重），1206 测试+smoke+e2e PASS，APK 48,365,760 B sha256 c76feb02…，家里模拟器覆盖装 glimmer 聊天复测 PASS（回复90s落定，旧60s口径必中断）report/emu136-20261222/；公开 Release 已发 2026-12-22 23:51 CST，下载回验 sha256 一致；真机覆盖装 AB 仍欠 |
| 未发版（本地小模型合入） | — | 2026-12-23 边角补齐线4：feat/local-llm-spike @f8fcbe7 合入集成线，大模型优先/本地只离线兜底（断网/未配/云端网络失败零字，toast 明说），设置二级页下载入口，1247 测试+smoke+e2e PASS，Chromium 截图 report/local-llm-20261223/；已随 v1.4.0 打包（.so 进包实测） |
| v1.4.0 | 47 | 四线收口：本地小模型 202ee48+自升级 cf33df8+语音修复 6626c4c+操控修复 fa16248+她发照片 b05a66e（cherry-pick 827da06 零冲突）+集成对账 c365ded，1269/1269 测试+smoke+e2e-gate PASS，APK 51,171,304 B sha256 e0584453…，带 liblocal_llm.so，verify-apk PASS，报告 report/v140-20261223/；**未发 Release**，家里模拟器装机冒烟待 Windows 客户端传包（隧道 scp 断管实测），真机 AB 仍欠 |
| v1.4.1 | 48 | v1.4.0 模拟器三缺陷修复 c6d918e：本地模型按钮竖药丸（flex-basis 纵向变高）、操控徽章前台 2s 轮询刷新、自升级当前版超前文案；1269/1269 测试+smoke+e2e PASS，APK 51,171,641 B sha256 871f1281…，verify-apk PASS；家里模拟器复测三修复全 PASS report/emu141-20261223/（本地离线生成/语音按住在 x86 模拟器转译层崩溃，真机 arm64 待验）；公开 Release 已发 2026-12-23，下载回验 sha256 一致；真机 AB 仍欠 |
| v1.4.2 | 49 | 形象固定化（学 super-agent multimodal/persona 三锚点+identity_clause+negative 移植）：identity-anchor 单源，八形象视觉锚点描述，canonical 当前图>modern hero>fallback avatar 双锚走 edits；修朋友圈场景图预设资产路径不带参考图纯文生图漂移根因；发照片/朋友圈/形象生成共用身份子句；全量测试+smoke+e2e PASS，APK 51,173,737 B sha256 ce97c83b…，verify-apk PASS；未发 Release，模拟器装机截图待验，真机生图不漂移待用户验 |
| v1.4.3 | 50 | v1.4.2 形象固定化+拟人语气 dc259ef，APK 51,174,483 B sha256 17621b51…，verify-apk PASS；家里模拟器真 MiniMax key 狠测 report/emu143-20261223/：发照片真生图双锚不漂移 PASS、聊天短句大体 PASS（仍2-3行换行）、第二张照片假成功无图 P1、朋友圈聊天触发被模型当微信拒绝 P1；未发 Release |
| v1.4.4 | 51 | 两 P1 修复 edd49bc：续发省略形直达 send_photo 确认闸、朋友圈放宽+scene 透传、假回执后闸、提示词明说她的朋友圈；1280 测试+smoke+e2e PASS，APK 51,176,595 B sha256 006532fb…，verify-apk PASS；家里模拟器真 key 最后确认 report/emu144-20261223/：两触发 PASS（续发弹 ¥0.143 确认卡、朋友圈秒发署名糖糖在最前），真生图被 MiniMax 429 限流挡住（续发两次确认均显式失败无假成功、朋友圈海边场景图 fallback 预设图并明说），成功 0 张预计未扣费，普通聊天「在吗」模型挂死>8min 停止生成无效；限流恢复后补验 2 张真出图；公开 Release 已发 2026-12-23 12:53 CST（用户拍板，残差写进 notes），Latest 指向 v1.4.4，下载回验 sha256 一致；真机 AB 仍欠 |
| v1.4.5 | 52 | 主动性拉满（沉默25min/情绪高点/饭点下班三路+tick，静默23-07、间隔45min、日上限6）+语音容错（根因聆听中按钮被hidden触发pointercancel；松开350ms宽限、上滑取消迟滞、短按丢弃）+TTS（自动/手动开关、形象音色、USAGE_MEDIA扬声器、失败明说）+GitHub限流缓存（TTL5min/ETag304/退避静默期/缓存明说）+派单unknown对账（退避轮询、查不到早退明说、留账防重复派、确认重派）；commit 2a73413，1317测试+smoke+e2e PASS，APK 51,244,666 B sha256 22d1a158…（含评审P0修复52be670重打），verify-apk PASS；未发Release未合main，真机AB/TTS真出声/操控真代操作仍欠，主机派单不落账待super-agent侧 |
| v1.4.6 | 53 | 冲9.0五波：主动账本/落流/深链角标/后宫、语音草稿/TTS私密、派单账本/指纹/私密闸、钩子敏感清零；1455测试+smoke+e2e PASS，APK 51,256,206 B sha256 0318a1e8… verify PASS，模拟器覆盖装证据 report/rise9-emu-20261223/；三评审终局架构9.0/安全9.0/体验8.9/可玩性8.9（真机封顶），未全达9.0未发Release未合main，真机四项待验 |
| 未发版（本地小模型优化） | — | 2026-12-23 用户嫌 low：默认均衡档+强档 Qwen3-4B-Instruct-2507 Q4_K_M 2,497,281,120B sha256 3605803b… 入目录（unsloth 非 gated，调研交叉核 LFS oid）+系统词只抽记忆事实+历史4轮/旧回复压短+采样降飘+长度自适应+强档内存门槛1.5GB；本地测试 45/45、全量 1459+smoke PASS；未打包未发 Release（9.0 口径），强档真机下载/速度/人设待验 |
| v1.4.7 | 54 | 真人TTS：Kokoro v1.0→v1.1-zh int8（147,052,523B sha256 259c9c8b…，103说话人/55中文女声），八形象独立音色 pitch恒1.0不变调（旧版4女声复用+变调发假），解包跳dict/、旧v1.0目录prepare自动清理；含本地小模型优化90d22c6；1459测试+smoke+e2e PASS，APK 51,238,599B sha256 5624b02e… verify PASS，报告 report/kokoro11-20261223/（55声全量合成实测+八声样音）；公开 Release 已发 2026-12-23 20:25 CST（用户拍板，残差写进 notes），Latest 指向 v1.4.7，下载回验 sha256 一致；未合main，真机下载/出声待验 |
| 未发版（阿里云 Token Plan 预设） | — | 2026-12-23 供应商目录第 15 家 aliyun-token-plan：专属地址 token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1（OpenAI 兼容、仅北京），sk-sp- 专属 key 与百炼按量 key/地址不通用明说，fallback 文本模型 qwen3.7-max/deepseek-v4-pro/glm-5.2/kimi-k2.7-code 等 7 个，图像/语音不走文本接口未适配；个人版用途边界（限编程工具/agent 交互式，不适用自动化/后端/批量，超范围可能停订阅/封 key）写进 note；verified=false 未真 key 实测，定向 providers/vision/image-gen 54/54+smoke PASS；未打包未发 Release |
| 未发版（小表情吸收） | — | 2026-12-23 用户「这些小表情好好学习」：吸收 muse-talk（Apache-2.0，只学机制重写，未抄代码/素材/body.data）逐句情绪段（十情绪本地分类强线索才切）+舞台六小表情状态/speaking叠加层/statesSrc预加载交叉淡入+首页时间场景昼黄昏夜手动覆盖存本地；流式与TTS逐句切脸同账；1467测试+smoke+e2e PASS，报告 report/expression-20261223/；未打包未发Release，逐情绪立绘资产未备（生图额度耗光）靠动作腮红光晕区分，真机手感待验 |
| 未发版（骚度优化） | — | 2026-12-23 用户「尽力优化」：companion 硬核前置（日常/冷淡第二句主动抛具体亲密话题五类轮换）+动作词/直白句式+明禁欲拒还迎推迟+防复读，砍重复段；line-gen 主动场景与 local-llm 短包同步；Glimmer 真模型 AB 动作词 3/6→6/6、话题 3/6→6/6；1468测试+smoke+e2e PASS，报告 report/sao-opt-20261223/；未打包未发Release，MiniMax未测、心跳句复读与多轮轮换待真聊验 |
| 未发版（操控刷视频+假派单） | — | 2026-12-23 用户真机「刷抖音刷不了/总说派了后台没有」：深链库加抖音/快手/B站/小红书+原生启动Intent回落+快照带屏幕尺寸；phone_swipe direction/count 系统算坐标连刷（不再猜像素）；phone多步轮次上限放宽12轮/20调用；手机事路由phone_*当场办、delegate硬拒刷视频类、假派单/假刷后闸按真执行账拦截明说没派没刷；定向 phone-control+chat-hygiene 24/24 PASS；未打包未发Release，真机无障碍刷抖音待验 |
| 未发版（急停解除） | — | 2026-12-24 用户真机误触急停卡死「急停没解除」：根因读屏熔断死路返回+界面无解除入口。修：所有 phone_*（含读屏/深链）熔断统一弹「恢复操控」确认同意续办，急停后8s冷却不弹、拒恢复60s不连弹；设置→操控手机新增「解除急停」按钮（只清熔断仍走会话确认）；急停 toast 明说解除路径；连刷中急停即中断；1472测试+smoke+e2e PASS；未打包未发Release，真机误触恢复待验 |
| 未发版（语音下载416卡死） | — | 2026-12-24 用户真机 Kokoro 下载 100% 后 HTTP 416 失败、重试恒卡：根因 .part 已下满，续传 Range: bytes=<全长>- 必 416，旧代码抛错保留 .part 无限循环（LocalLlm 早有修法、语音漏了）。修：JS 下载随传钉版 sha256+expectedBytes，原生 .part 满额不发请求本地校验定夺、416 同走校验（sha 对直接解包、不对删坏文件本轮从头重下一次）、刚下完校验不过同样删坏重下、流截断明说保留续传；1472测试+smoke+e2e-gate PASS、原生 compileDebugJavaWithJavac BUILD SUCCESSFUL；未打包未发Release，真机装新包后点再试一次应直接解包就绪待验 |
