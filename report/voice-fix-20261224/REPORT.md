# v1.5.5 语音没声音修复真机终验（2026-12-24）

用户 17:11 真机「根本没声音啊」推翻 v1.5.4 子线出声 PASS。
根因：三轨混音 `fadeOutAll()` 收尾把 master gain 拉到 0，mixer 复用、
下一句不恢复，第一遍后全部静音；旧电平采样在 master 之前，
master=0 照样有读数，假 PASS。媒体音量/蓝牙/铃声静音均非根因。

修复 main `dcd1776`：混音器 `restore()` 每句播放前恢复 master/voice
增益；输出 analyser 串到 master 之后采真峰值 `peakLevel`；峰值近零
明说「播了但没出声」回落 Kokoro。回归测试锁 fadeOutAll→restore。

## 真机终验（解锁后）
- OnePlus 16，v1.5.5/code61，firstInstallTime 2026-12-21 23:42:55 不变保数据
- keyguard showing=false，document.hidden=false，visibility=visible
- CDP `__saVoice.speak` 连读三遍（未看聊天记录）：
  1. 哈哈，今天好开心呀！ peakLevel=0.358，4002ms，cues laugh/room/2
  2. 你想我了吗？ peakLevel=0.308，1803ms，cues room/1
  3. 晚安，睡吧，我陪着你。 peakLevel=0.330，3930ms，cues night/room/1
- engine=minimax-cloud，interrupted=false，第二三遍峰值正常证明 restore 生效
- 原始日志 cdp-speak3.log

## Release
https://github.com/caixuf/super-agent-mobile/releases/tag/v1.5.5
APK 51,202,356 B，sha256 3d8b30c8…73df，本地/公司机 certutil/Release
下载回验三处一致，非草稿非预发布，2026-12-24 17:33 CST 发布。

残差：听感 AB 待用户真耳确认；Kokoro 副轨真机未单独验；
体验/可玩性 8.9 放行≠达标；许可证待定。
