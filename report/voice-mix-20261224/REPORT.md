# 三轨语音混音 + 真人韵律（2026-12-24）

吸收 X 帖 @meng3524 成人语音/音效模板机制（只学结构，不抄素材/细节）：
三轨同步（人声/动作音效/环境）、ducking 混音、槽位化台词
（场景×情绪×强度）、动作—音效映射表、防重复轮换、节奏分档+收尾淡出。
音效/环境全 WebAudio 程序合成，无外部素材。

用户追加真人韵律：情绪波动（逐句语速/音高微变）、语气停顿、
呼吸感（长句/情绪句前轻吸气）、句尾起伏（问句 rise/撒娇 soft-fall/
感叹 bright-fall）。云端 MiniMax（speed/pitch 透传）与 Kokoro
（speed/pitch 因子+句前停顿+副轨呼吸）共用同一 prosody 计划。

## AB 样本（同三句）
| 句 | 旧（恒定） | 新（韵律+三轨） |
|---|---|---|
| 哈哈，今天好开心呀！ | 语速1.0/音高0/无音效 | speed×1.10 pitch+3 bright-fall，laugh 音效，强度2 |
| 你想我了吗？ | 同上 | speed×0.98 pitch0 tail=rise，句前停顿264ms |
| 晚安，睡吧，我陪着你。 | 同上 | speed×0.85 pitch-2 fall，停顿644ms+呼吸，night 音效，收尾淡出 |

环境轨 room 垫底（ducking 0.10→0.045），音效轨 0.32→duck 0.14。

## 证据
- 提交 main `1f560be`（三轨）+ `ae4f290`（韵律）
- 全量单测 1500/1500 PASS（韵律前）；定向 voice-mix/cloud-tts/voice-facade 34/34 PASS
- 候选包 v1.5.4/code60，51,251,638 B，sha256 `26d25bad…859dbb`，
  公司电脑 certutil 回验一致
- 真机 OnePlus 16 覆盖装 v1.5.3→v1.5.4 Success 保数据
  （firstInstallTime 2026-12-21 不变）
- 真机 CDP `__saVoice.speak` 三句：engine=minimax-cloud，
  interrupted=false，7148ms，cues=[laugh/room/2, null/room/1,
  night/room/1]，cloudError=null。未看聊天记录。

## 残差
- 听感 AB 需用户真耳确认（音效/环境音量、呼吸自然度）
- v1.5.4 未发 Release（与去拒绝档 v1.5.3 线并行，等合并发版口径）
- Kokoro 副轨真机出声本轮未单独验（云端默认路径已验）
