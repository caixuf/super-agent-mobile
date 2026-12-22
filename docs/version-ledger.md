# 版本账（2026-12-22 18:35 CST 钉死，别搞乱）

| 版本 | code | 状态 |
|---|---|---|
| v1.1.0 | 30 | 公开 Release，已被取代 |
| v1.3.0 | 40 | 打包，未装真机（场景词/小模型优先缺陷，已废） |
| **v1.3.1** | **41** | **已装用户 OnePlus 16（dumpsys 实测 2026-12-22 18:24）+ 公开 Release** |
| v1.3.2 | 42 | 最终版候选：对话框低密度恢复（间距20/气泡76%/留白20），1196 测试+e2e PASS，APK 已打（sha256 443d204e…），**待真机装机 AB 后发 Release** |

分支：集成线 `integrate/merge-wave-20261222` @ 5f9fcf4；本地 main 未合（主仓工作区有未提交改动，合前先处理）；公开仓 main 未合快照。
模型口径：大模型永远优先（默认 MiniMax-M4），本地小模型只离线兜底；用户已存选择需在模型 API 页改选 M4（未真机核）。
残差：语音/操控全链真机未验、切形象历史、聊天低密度真机 AB、三席 8.6/8.7/8.5 放行未达 9.0。
| v1.3.3 | 43 | 人设拉满+朋友圈修复+糖糖，1198 测试，APK 48,362,877 B sha256 844f8253…，公开 Release 已发 2026-12-22 21:51 CST，下载回验 sha256 一致；真机 AB 仍欠 |
| v1.3.4 | 44 | 自定义端点双协议+局域网修复（cleartext 放行/私有地址自动 OpenAI/本地免 key），1202 测试+smoke+e2e PASS，APK 48,363,373 B sha256 5067cc7c…，家里 llama.cpp 尾网真连 models+chat 通；未发 Release、真机装机 AB 待用户覆盖装验 |
| v1.3.5 | 45 | 已保存模型一键切换（保存过的自动入列、点选整套换地址/key/协议、非当前可删），1205 测试+smoke+e2e PASS，APK 48,365,547 B sha256 b31c13a8…，真渲染截图 report/model-profiles-20261222/；未发 Release、真机覆盖装 AB 待验 |
| v1.3.6 | 46 | 私有/局域网端点放宽超时（总600s/idle180s，本地9tok/s长历史不中断；公网不放宽、显式传参尊重），1206 测试+smoke+e2e PASS，APK 48,365,760 B sha256 c76feb02…，家里模拟器覆盖装 glimmer 聊天复测 PASS（回复90s落定，旧60s口径必中断）report/emu136-20261222/；公开 Release 已发 2026-12-22 23:51 CST，下载回验 sha256 一致；真机覆盖装 AB 仍欠 |
| 未发版（本地小模型合入） | — | 2026-12-23 边角补齐线4：feat/local-llm-spike @f8fcbe7 合入集成线，大模型优先/本地只离线兜底（断网/未配/云端网络失败零字，toast 明说），设置二级页下载入口，1247 测试+smoke+e2e PASS，Chromium 截图 report/local-llm-20261223/；未打包未发版，.so 已拷入 jniLibs（gitignore），下次打包须验 APK 带 liblocal_llm.so（verify-apk 现 WARN） |
