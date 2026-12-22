# 小桃合并波终局（2026-12-22）

集成线：`integrate/merge-wave-20261222`（worktree `~/workspace/projects/sam-integrate`），基线 v1.1 `b4f0f73` + 胶囊计数修复 `bc81c16`。本地 commit，未 push 公开仓，未合 main。

## 合入顺序与冲突裁决

1. tool+pi+phone 集成线（phone 分支含 pi 含 tool 旧版）先行入 v1.1：9 处冲突 union 裁决（MainActivity 双插件注册、app.js avatarState+animationEnabled、assembly 双 import、props chatTool+chatWithTools/toolLayer 双 deps、app-shell 形象单源+avatarState 副标题、chat-stream 胶囊+用户头像、settings 去面板化+操控手机卡、motion/settings.css 双段保留）。
2. tool-layer 尾差（模拟器复评修复）：docs 冲突 union。
3. memory-p0：README 冲突 union。
4. emotion：settings 冲突 union。
5. vision：5 处语义裁决——llm 双协议图片块+工具块双透传（anthropicContent/openaiContent 取 vision 版，其已预留 tool 透传；openai 保留 tools 字段）、composer 插话+附件融合（busy 只插话文本、图片等回完；onSend 三参 text/images/{busy}）、assembly 纯图可发+busy 图片明说、chat-stream 胶囊脚注保留+图片气泡。
6. proactive：assembly 冲突 union。
7. alive：形象状态融合——props stageState = deriveAvatarState（busy/speaking/needYou/event）优先、idle 回落 emotion 快照；chat-stream 记忆回执保留合并计数口径（bc81c16 不回退）、发送接 contentEventState+亲密度。
8. moments（含 sao-polish）：counts momentsUnread、清痕键 emotion+moments 双保留、props moments+toolLayer 双注入。
9. voice-spike：sendText(text, images) 返回回复正文供朗读、图片参数保留；MainActivity 三插件注册。

合并后修复：runAssistant 双跑去重（union 残留，send/retry 单次调用+imageIds）、composer onSend 签名测试同步。

## 验收

- 全量测试：1100 pass / 0 fail（批次超时取消的 phone-control 单跑 11/11）；合计全绿。
- build PASS（pi bundle 33,555B）、smoke PASS（342 热区、215 import 边）。
- e2e-gate PASS 17 步真渲染，截图 `shots/`（七屏热区 ≥44px）。
- 模拟器装包真链：未跑——家里 WSL SSH 被系统拦截（Operation not permitted），本机无模拟器通路。明说残差，脚本 `scripts/emu_tool_verify.py`/`emu_phone_verify.py` 已备。

## 未合入

- 情境线 sam-context（日历/短信/天气/位置）：12 文件未提交、未终局，未合入，等它终局后 rebase 本线。
- main 未动（v1.0.1 `12e1a4a`，工作区 32 处未提交改动未碰）；公开仓未 push。

## 残差

- 三席评审见终局报告（未达 9.0 不冒充）。
- 真机/模拟器全链未验：语音真机、操控手机节点质量、胶囊 done 闭环 SSE 时序（pi 残差）、澜姐形象定版。
- node_modules 软链指向 sam-avatar，集成线本地实装 pi 依赖未入仓；合并入 main 前需在主仓 npm install 同步 lock。

## 三席评审（独立，未达 9.0 不冒充）

| 席 | 分 | P0 处置 |
|---|---|---|
| 用户体验 | 8.4 | 语音假入口+mock 编造承诺已修（无桥不注入麦钮）；澜姐落定态截图待补 |
| 架构 | 8.1 | 清痕 avatar 内存复活已修（invalidateAfterClear+clearPersonaTraces）；识图提示词死表达式已拼回 sys；工具防撞测试已加；软链已摘除入仓 |
| 可玩性 / 安全 | 8.6 / 7.8（未过 8.0 兜底） | 读屏过预算闸、清痕停操控会话+取消关怀预约已修；私密关怀闸、情绪双档、open_app 硬停确认顺手修 |

修复后未复评，不预支分数。残差：avatarState 三套推导未收口总推导、关系双账（好感/亲密度）边界待写清、清痕窗口写入闸不完整、新功能视觉证据缺（朋友圈/胶囊/语音/操控截图）、模拟器/真机未跑。
