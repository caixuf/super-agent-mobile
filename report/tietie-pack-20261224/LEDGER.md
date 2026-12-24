# 贴贴包终局总账（2026-12-24）

结论：插件导入功能 + 贴贴包种子包已落地并打包 v1.4.8（versionCode 55），
发版准备就绪，未发 GitHub Release、未合 main（集成线
`integrate/merge-wave-20261222`），等用户拍板发版/真机装包。

## 交付物

| 件 | 位置 |
|---|---|
| 插件包引擎（校验/预览/装/卸/导出/贴贴包种子） | `src/modules/plugin-pack.js`（526 行） |
| 设置区 UI（文件/粘贴导入→预览确认、导出分享、卸载） | `src/components/settings-plugin-pack.js`，挂设置→数据与私密 |
| 贴贴包种子包文件（可分享导入） | `packs/tietie-pack.json` |
| 格式/安全/生效面文档 | `docs/plugin-pack.md` |
| 测试 | `tests/plugin-pack.test.mjs` 8 条 + `tests/plugin-pack-dom.test.mjs` 1 条（设置区 DOM 真走） |
| 真模型样本 | `report/tietie-pack-20261224/samples.json` |
| 发版稿 | `report/tietie-pack-20261224/RELEASE-v1.4.8-draft.md` |
| APK | `super-agent-mobile-v1.4.8.apk` 51,272,295 B，sha256 `4a4504ab6addb390f0b74baa999399e321255cd8dfdc52fe6a8deda44e563818`，verify-apk PASS（固定证书 1089c560…），aapt2 实测 versionCode 55 / versionName 1.4.8，包内含 plugin-pack 两模块 |

## 功能面（导入即生效，本地不上传）

- 入口：设置 → 数据与私密 → 插件包（贴贴包）；内置贴贴包一键装，
  外部包文件/粘贴文本导入，预览摘要确认后生效；导出 JSON 可分享；
  卸载恢复导入前模式/亲密度/主动/语音快照并删包带记忆种子。
- 贴贴包种子：八形象 companion + 亲密度 999 专属档（与主题/形象
  不强绑定）、人设深度 + 6 条关系规则 + 称呼/喜好、10 条亲密度
  记忆种子（manual 来源落本地记忆，id 记账，吸收进旧记忆的不记账
  卸载不误删）、主动全开（idle 25min/日上限 6/间隔 45min/静默
  23–07，idle/emotion/time-context/late-night 四信号）、话题库
  8 类、触发 5 路（app-open/idle/emotion/late-night/time-context，
  经 line-gen 拼入，话术大模型现生成）、语音 auto + 语音条节奏段。
- 生效链：avatar.personaPrompt 拼包深度段；line-gen 主动台词拼
  深度段+场景触发提示；离线小模型短包提取包段前 180 字；
  主动设置写 `sa_proactive_v1`、语音写 `sa_voice_tts_mode_v1`；
  同一时刻只激活一个包，装新包先卸载旧包恢复快照；
  clearTraces scope=all 连包一并清（`sa_plugin_packs_v1` 入 ALL_LOCAL_KEYS）。
- 安全审查（整包拒绝明说，不静默裁剪）：白名单字段、长度/条数
  上限 256KB、键名命中 key/token/secret/password/code/script/url/
  image 等拒、值命中 sk- 形态/bearer/http(s):///<script/eval(/
  私钥头/base64 data URI 拒、未成年与依赖操纵话术拒、情境四路
  （日历/短信/天气/位置）包不能替用户开启。包纯数据零代码零密钥
  零链接，只存本机；尺度走用户 BYOK 模型，App 层不审查不承诺。

## 验证证据

- 插件包测试 9/9 PASS（含设置区 DOM：一键装→预览不落盘→确认生效 10 种子→卸载删种子）：种子满亲密度/主动/话题/
  触发/语音齐、packs 文件与内置种子一致可导入、安全审查整包拒绝、
  导入即生效（八形象 companion+999、主动/语音落盘、种子入记忆）、
  卸载恢复快照删种子且不误删旧记忆、导出往返不含本机状态、
  装新包先卸旧包/无 memory 种子明说跳过、预览不落盘。
- `npm run build` PASS（dist 含 plugin-pack 两模块，89 模块指纹对账）；
  smoke PASS；e2e-gate PASS 17 步真渲染 + 热区量测。
- APK：cap sync 后在 sam-integrate/android 直打 assembleDebug
  （注意 `build-apk-loop.sh` 写死 super-agent-mobile 目录，别用它
  打集成线），BUILD SUCCESSFUL，verify-apk --require PASS。
- 真模型样本（本地 Qwen3-1.7B 离线档，samples.json）：贴贴包
  7 例 + 无包对照 1 例；主动话题 6/7、推迟 0/7、短句口语全程、
  动作词 3/7。明说：小模型上限有限，日常例与对照接近；Glimmer
  局域网端点从本机不可达、MiniMax 额度未恢复，大模型 BYOK
  尺度样本未测，不冒充。

## 残差 / 待办

1. 真机导入/导出/卸载全链未验（文件选择器、分享导出、装包后
   主动招呼/语音条真出声）——装 v1.4.8 后真机走一遍。
2. 大模型真样本（Glimmer/MiniMax/Go）补测尺度与主动性。
3. 发 GitHub Release + 合 main 等用户拍板；发版稿已备。
4. 全量测试计数以终局回报为准（本账先行落盘）。
