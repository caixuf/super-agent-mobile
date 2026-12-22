# 小桃 v1.4.0 四线收口打包（2026-12-23 凌晨）

结论：四线已合入集成线并打包 v1.4.0 code47，1269/1269 测试 +
smoke + e2e-gate 全 PASS，APK 带 liblocal_llm.so、verify-apk PASS。
**未发 Release。家里模拟器装机冒烟未完成**：隧道 scp 51MB 断管
（broken pipe，1MB 分块亦 60s 断），须父级用 Windows 客户端
files.download 传包后 adb 覆盖装（步骤见末尾），不冒充已验。

## 合并账（集成线 integrate/merge-wave-20261222）

| 线 | commit | 状态 |
|---|---|---|
| 本地小模型 | 202ee48 | 已在集成线（大模型优先、本地只离线兜底） |
| App 自升级 | cf33df8 | 已在集成线 |
| 语音修复 | 6626c4c | 已在集成线 |
| 操控修复 | fa16248 | 已在集成线 |
| 她发照片 | 827da06 → cherry-pick b05a66e | 本次合入，零冲突 |
| 集成对账修复 | c365ded | 本次：polish-me 菜单断言补「版本与更新」+ settings-update.css 滚动条三件套（全量测抓出 cf33df8 残差 2 处） |

## 验证

- 全量：`node --test tests/*.test.mjs` **1269/1269 pass**（0 fail/0 skip）
- smoke PASS；e2e-gate PASS（17 步真渲染 + 七屏热区 ≥44px）
- 截图 shots/01-e2e-home.png、03-e2e-settings.png（Chromium 真渲染）；
  02-send-photo.png（照片线全链路，生图请求拦截预设图，真 key 未验）

## APK

- 路径：仓根 `super-agent-mobile-v1.4.0.apk`
- 51,171,304 B，sha256
  `e058445303046451b92d60d6b84c7e649e46c763dd6e615478a10c4cce0b46a2`
- aapt2：package top.caixuf.superagent，versionCode 47，versionName 1.4.0
- 包内 arm64-v8a：liblocal_llm.so（5,454,760 B）+ libomp.so +
  libonnxruntime.so + sherpa 三件套；arm64 only（无 x86_64 测试 .so）
- verify-apk --require PASS，证书 1089c560…，无 liblocal_llm WARN
- 打包：npm run build + cap sync + android/ 内 gradle-inprocess
  assembleDebug（SA_VERSION_CODE=47 SA_VERSION_NAME=1.4.0），
  未用 build-apk-loop.sh

## 模拟器装机冒烟（待父级 Windows 客户端传包）

家里 WSL 模拟器 emulator-5554 在线，现装 v1.3.6 code46。
隧道传包实测失败：scp 全包 broken pipe；1MB 分块 60s broken pipe。
待执行：

1. Windows 客户端 files.download 把 `super-agent-mobile-v1.4.0.apk`
   传到家里 `D:\glimmer-test\`（WSL 侧 /mnt/d/glimmer-test/）
2. 家里 WSL：`sha256sum /mnt/d/glimmer-test/super-agent-mobile-v1.4.0.apk`
   对账 e0584453…
3. `~/sam-emu/sdk/platform-tools/adb install -r /mnt/d/glimmer-test/super-agent-mobile-v1.4.0.apk`
4. dumpsys 核 versionCode=47/versionName=1.4.0，冷启动截图，
   设置→版本与更新看当前版本、本地模型入口、聊天发照片入口冒烟

## 残差

- 模拟器装机冒烟待传包（上）；真机覆盖装 AB 仍欠
- 她发照片真 MiniMax key 生图未验（拦截预设图验的链路）
- 语音 prepare 真机 arm64 未验（模拟器 x86_64 翻译层 SIGSEGV，
  本包 arm64 only，模拟器语音链仍走不通，属已知）
- 本地小模型真机生成未验（.so 已进包）
- 集成线未合 main、未推公开仓；未发 Release（按任务口径）
