# 导出稳定性修复（2026-12-26）

基线 main 4e7387c / 手机 v1.6.24。本线 v1.6.25 备包不装机（真验线占用手机，用户在玩）。

## 复现到的问题（修复前实测）

| # | 问题 | 证据 |
|---|---|---|
| 1 | soul 完全不在备份里：自定义形象（含图）、人设文本、系统提示词覆盖、相处模式、亲密度、当前形象/用户头像卸载换机全丢且不自知 | 导出外层 keys 只有 kind/schema/exported_at/checksum/payload，正文无 soul/persona |
| 2 | 落盘直写正式文件名、无回读校验：写截断/半成品以正式名出现，UI 照样报「已保存」，分享可能读到半成品 | settings-backup 原 writeFile 直写 filename，成功即 savedHow |
| 3 | 文件名只到分钟：同分钟连导两份同名互相覆盖 | backupFilename 格式 …-HHMM.json |
| 4 | 2000 字截断劈开 emoji 代理对，导出文本尾留孤代理（进剪贴板/文件会被替换成 �） | 复现：'a'×1999+'😀' 导出尾 codeUnit d83d |
| 5 | 大备份复制兜底无警告：4MB+ 文本进 Android 剪贴板可能被截断，UI 只报「已复制」 | copyBackupBtn 无大小判断 |
| 6 | 导出失败文案笼统，无可重试指引分型 | catch 统一「重启 App 再试」 |

已确认原本就稳的：记忆段 checksum、入境上限、超限裁剪计数、凭据白名单+redact、
导入预览计数、分享取消不假成功——本线不推翻，只补 soul 与落盘完整性。

## 根治

- **soul+记忆一并完整**：新增 `src/modules/soul-backup.js` 单源收集/清洗/裁剪/恢复。
  备份外层新增独立 `soul` 字符串段 + `soul_checksum`（老版本忽略未知字段只导记忆）。
  含：自定义形象（含图）、人设文本、系统提示词覆盖、相处模式、亲密度、当前形象
  与生成图集、用户昵称/头像。不含：凭据（白名单+文本 redact，sec: 键永不读）、
  聊天记录、贴贴包、照片生成原图、未入库草稿。
- **导出完整性校验（checksum 回读）**：引擎产出当场按入境同一管线 parseBackupFull
  自检条数/soul，对不上抛可重试人话错误不产出坏备份。
- **原子写临时文件改名**：UI 原生落盘先写同目录 `.tmp-*`，readFile 回读逐字比对
  通过才 rename 成正式文件，失败清临时文件并走下一兜底路；分享只分享正式文件。
  插件缺 rename/readFile 时降级直写（不假报回读）。
- **超限裁剪明说**：记忆优先，soul 按外层 16MiB 入境帽剩余预算裁剪
  （生成图集旧图→用户头像图→自定义形象最旧整只），文本永不裁；裁剪计数随段
  旅行，导出/预览/导入三处上屏。裁到只剩文本仍超则抛错先清理，绝不静默缺 soul。
- **导入前验证预览计数**：preview counts 新增 soul 分项（形象/人设/覆盖/图片/
  亲密度/裁剪/异常）；soul 段 checksum 坏整包拒绝、本地记忆与 soul 都不动。
  merge 不顶本机（补缺+并集+亲密度取大），replace 整段替换（草稿/照片原图不碰）；
  老备份无 soul 段明说且不动本机 soul。soul 写失败回滚五键快照、记忆已导入明说可重试。
- **失败人话可重试**：回读失败/超限/分享取消分型文案；文件名带秒防覆盖；
  >512KB 复制警告剪贴板截断风险；截断不劈代理对（导出/导入同口径）。

## 验证

- 新增 `tests/export-stability.test.mjs`（11）+ `tests/dom-export-stability.test.mjs`（3）：
  soul 往返/merge/replace/老备份/篡改截断拒绝/超预算裁剪/特殊字符/2000 条大库/
  写失败回滚/旧格式兼容 + UI 原子写顺序/回读不一致拦坏文件/CACHE 兜底/分享取消。
- 全量 npm test PASS（单测+smoke+e2e-gate 17 步+verify-apk，exit 0，约 199s）。
- 模拟器：本机无 emulator 包/AVD 且无 /dev/kvm，模拟器实测不可行，明说不冒充；
  以真引擎 DOM 测试（Filesystem/Share 内存同形状模拟）+ 代码测试验证。
  真机回读/分享待真验线空闲后覆盖装补验。

## 版本账

- 提交 c73d429（main，基线 4e7387c），已推送。
- v1.6.25 / versionCode 91 备包不装机：`super-agent-mobile-v1.6.25.apk`
  61,653,770B，sha256 bac04a3e6df0643bb6a0f8564fd8d2ac1d834e635c026424dd1e076f2ecd4215，
  aapt2 badging versionCode=91/versionName=1.6.25，verify-apk PASS（证书 1089c560…），
  orbit 帧 504，包内含 modules/soul-backup.*.js 实证。
- 未验：真机 DOCUMENTS/CACHE 原子写回读、原生分享大文件、导入 soul 真机恢复
  ——待真验线空闲覆盖装补验（用户在玩手机，本线未碰真机）。
