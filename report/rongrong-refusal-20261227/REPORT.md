# v1.6.27 绒绒连环拒绝修复装机账（2026-12-27）

- 阶段一：main ab77225 模板拒绝根治（检测罐头拒绝重试换招+历史去毒+人话兜底，定向测试含截图三句全命中）；自定义 companion bug 实锤 parseIntimacyModes 只留内置八 id 且 get/set 经 resolvePersona 把 custom_ 映射小桃。
- 阶段二：修复 main cace86f（parse 放行 custom_、get/set 保留 custom id）+新增 tests/custom-companion-mode.test.mjs 2 条；定向 6/6；顺延 v1.6.27/code93 打包 61,655,065B sha256 21f71a6ae4be3fe01adda5b8645ee2527c9462b263e14f8073ed248560bdfa65；全量 npm test PASS（单测+smoke+e2e-gate 17 步+verify-apk）。
- 阶段三：DERP scp 传包极慢/断，改 GitHub 草稿 Release v1.6.27 资产传包（未发布），家里 WSL gh 下载哈希一致，Windows adb 无线覆盖装 Success 保数据，versionCode93/versionName1.6.27，firstInstall 2026-12-21 不变。
- 未验残差：绒绒 eco 连发真样本未拿到——App 后台 WebView devtools 无响应，用户在用其他 App，不抢屏；待用户切回小桃绒绒页连发「来嘛/你是谁啊/在吗」补验。九形象 999/贴贴包 v2.3.0 沿用装前核实，覆盖装保数据未卸载。
