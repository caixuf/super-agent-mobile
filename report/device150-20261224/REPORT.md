# 小桃 v1.5.0 真机五项验收（2026-12-24 11:07–11:25 CST）

设备 OnePlus 16 PYB110，USB 连公司电脑，adb + WebView CDP（只读设置/引擎状态，未看聊天记录，误截首页图未查看已删）。
main tip 核实 938937b；v1.5.0 code56 APK 51,518,881 B sha256 5c884baf06bf4ecb3ded27d8a51c94cbaa85946699cd43799560861003989fe3，本地/公司机 certutil 一致。
覆盖装：v1.4.7 code54 → v1.5.0 code56，adb install -r Success，firstInstallTime 2026-12-21 23:42:55 不变，保数据。
本地全量 npm test PASS（单测+smoke+e2e-gate 17步+verify-apk PASS）；定向 plugin-pack/cloud-tts/phone-control/voice 76/76 PASS。

| 项 | 结果 | 真机证据 |
|---|---|---|
| 贴贴包导入 | ✅ PASS | 设置→数据与私密→一键装贴贴包→预览「暧昧陪伴档、亲密度999、规则6条、种子10条、主动开话题8类触发5条」→确认导入→「当前生效：贴贴包 v1.0.0（记忆种子10条已记下）」「贴贴包已生效」 |
| 云端TTS+Kokoro兜底 | ✅ PASS | __saVoice.speak 真出声 3.8s，engine=minimax-cloud、音色甜心小玲、无cloudError；Kokoro原生桥 prepare ttsReady=true/103说话人，直读「本地音色兜底测试」7.9s interrupted=false。云端失败自动回落逻辑由 cloud-tts 单测覆盖，真机未人为断网触发 |
| 急停恢复 | ✅ PASS | emergencyStop→fused=true，snapshot 明说「已急停，操控暂停」；resume→fused=false，snapshot 恢复 ok（23节点）；审计 emergency_stop/emergency_resume 落账。注：经引擎API触发，非悬浮钮手点 |
| 操控派单 | ✅ PASS | startSession→execute phone_snapshot ok（本App、1272x2629、23节点）；execute phone_swipe direction=up count=1 → ok=true verified=true，审计 swipe verified。抖音真刷未测（未抢用户屏幕跳App） |
| 416重试 | ✅ PASS（状态） | getModelState status=ready 338,120,650/338,120,650 progress=1；downloadModel 重试 11ms 返回 ready 无416报错；readiness ready/canListen/canSpeak 全true。注：模型此前已解包就绪，.part满额校验路径本轮未再触发 |

残差：悬浮急停钮手点、抖音连刷、云端断网回落触发、416的.part满额路径未在本轮真机复现；三评审体验/可玩性8.9未全达9.0（放行≠达标）；许可证待定。
