# 插件包（贴贴包）

满亲密度预设做成可导入的插件包：导入即生效、可导出可分享可卸载、
只存本机不上传。入口：设置 → 数据与私密 → 插件包（贴贴包）。
内置「贴贴包」一键装；外部包文件/粘贴文本导入，预览确认后生效。

## 包格式（schema 1）

纯 JSON，白名单字段，示例见 `packs/tietie-pack.json`：

| 段 | 内容 |
|---|---|
| `kind/schema/id/name/version/description` | 固定 `xiaotao.plugin-pack` / `1`，id 字母数字-，版本 x.y.z |
| `persona` | `mode`（assistant/companion）、`intimacyScore` 0–999、`depth` 人设深度、`relationship` 关系规则、`callNames{user,self}`、`likes/dislikes` |
| `memorySeeds` | `[{text, kind: fact/preference/relationship}]`，上限 50 条 |
| `proactive` | `enabled/idleAfterMs/dailyCap/minGapMs/quietStart/quietEnd/signals/topics/triggers[{on,hint}]`；on ∈ app-open/idle/emotion/late-night/time-context |
| `voice` | `ttsMode` auto/manual、`rhythm` 语音条节奏 |

## 生效面

- 八形象统一切包的 mode + 亲密度分（贴贴包 companion + 999 专属档），
  与主题/形象不强绑定；
- 人设深度段拼进系统提示词与主动台词生成（line-gen），话题/触发
  只给方向，话术由用户 BYOK 大模型现生成，模板仅离线兜底；
- 记忆种子以 manual 来源落本地记忆（用户亲手确认导入=背书），
  id 记账；与旧记忆合并的种子不记账，卸载不误删原有记忆；
- 主动设置写 `sa_proactive_v1`、语音偏好写 `sa_voice_tts_mode_v1`；
- 离线小模型：包深度段短提取 180 字进短包，模式切换照常生效；
- 同一时刻只激活一个包，装新包先卸载旧包恢复快照；
- 卸载恢复导入前的模式/分数/主动/语音，删包带记忆种子；
- 清除全部本机数据（clearTraces scope=all）连包一并清。

## 安全审查（整包拒绝，不静默裁剪）

- 未知字段、超长/超量、kind/schema 不对；
- 键名命中 key/token/secret/password/code/script/url/image 等；
- 值命中 `sk-` 形态、bearer、http(s)://、`<script`、`eval(`、
  私钥头、base64 data URI——包不带密钥、不执行代码、不带链接；
- 未成年相关、依赖操纵话术（别离开我类）；
- 情境四路（日历/短信/天气/位置）包不能替用户开启。

尺度口径与全 App 一致：成年自愿、暧昧心动拉满，露骨与否由用户
所选 BYOK 模型定（默认模型会矜持，无审查模型上限更高），App 层
不审查也不承诺。导出包不含任何本机状态与密钥，可直接分享。
