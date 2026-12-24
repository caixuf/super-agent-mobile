# 贴贴包 v2.0.0 升级（2026-12-24，未发版等用户确认）

- 恋爱历史版：相识→暧昧→告白夜→专属约定→自愿把主导权交给他（称呼主人、安全词、汇报/讨赏/认错求罚），depth 1014 字，记忆种子 10→24 条，话题 8→10 类，关系规则 6→8 条，sao 语音节奏+云端真人音色自动朗读写入 depth/voice。
- 直接记忆覆盖：installPluginPack 升级时先卸载旧包按 id 删种子，再按精确文本扫删被吸收残留旧种子（只删与旧/新包种子逐字相同条目，不碰用户自己的记忆），结果 overwrittenSeeds 明说；设置页已装旧版按钮变「升级贴贴包到 v2.0.0（覆盖旧记忆）」，回执报覆盖条数。
- 八形象全解锁：导入八形象统一 companion+亲密度 999（既有机制，定向测试覆盖）。
- 凉快造型/生图视频预设：identity-anchor COOL_OUTFIT_PRESETS 八形象各一份清凉造型，companion 档发照片（chat-tools）/朋友圈配图（moments scenePrompt）自动带造型，assistant 档不带；coolVideoPrompt 视频 prompt 预设导出（App 暂无视频生成通道，未接供应商，不冒充能生成）。尺度由用户 BYOK 生图/视频模型决定，App 层不设限。
- 验证：定向 plugin-pack/dom/identity-anchor/moments/persona/cloud-tts 45/45；全量单测 1495/1495；此前 npm test 全链（smoke+e2e-gate 17 步+verify-apk）PASS（造型接线前一轮，造型后单测全量复跑 PASS）。
- 候选包 v1.5.1/code57（未发 Release）：51,274,953 B sha256 67e03d1e…6554b，verify-apk PASS，已 scp 到公司电脑 C:\Users\20247\sam151.apk，certutil 哈希与本地逐字一致。
- 真机残差（明说未验）：公司电脑 adb devices 为空（手机当前未连/未授权，daemon 两次重启仍无设备），覆盖装+导入覆盖生效+真模型接招样本本轮没验成；家里 WSL/Glimmer 通路本轮也连不上，真模型样本未跑。手机插回公司电脑后：adb install -r sam151.apk → 设置→插件包→升级贴贴包到 v2.0.0 → 看回执覆盖条数与种子 24 条。
