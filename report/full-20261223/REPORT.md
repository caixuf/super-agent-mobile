# 完全体连测：模拟器 v1.4.4 × 家里 super-agent × OpenCode Go（2026-12-23 11:48–12:06 CST）

包：家里模拟器 Pixel 6 AVD 已装 **v1.4.4 code51**（dumpsys 实测，APK sha256
`006532fb…` 与本地一致，数据保留）。通路：Tailscale 隧道代理 SSH 到家里 WSL，
`adb reverse 8765` 把模拟器 127.0.0.1:8765 转到家里 Workbench（绑 127.0.0.1:8765，
探活 200）。自动化：WebView CDP 真点击真填表，脚本家里 `~/sam-emu/full_stage*.py`，
截图 shots/ 18 张（原图家里 `D:\glimmer-test\emu-full-20261223\`）。
凭据：OpenCode Go key 与主机 token 均在家里 env 文件内取用、全程不打印不落报告，
截图无 key（密码框不回显）。

## 结果（结论：聊天与连接通，聊天派单全链未闭环——两单均落 unknown）

| 项 | 结果 | 证据 |
|---|---|---|
| OpenCode Go 自动发现 | ✅ PASS | 选预设填 key 后约 6 秒拉到 **41 个模型**（shots/06：缓存列表 12月23日 11:53 共 41 个）；选 `deepseek-v4.1-flash` 保存，页内「已保存：deepseek-v4.1-flash @ opencode.ai」。注：预设 fallback 默认档（glm-5.2/kimi-k2.6）不在当前 41 个列表里，靠发现点选才对 |
| 测试连接按钮 | ⚠️ 未出结果 | 点「测试连接」后 75 秒页面无成功/失败文案（shots/02）；随后保存+真聊天验证通。测试连接疑似挂住或结果不回显，P2 |
| Go 真聊天 | ✅ PASS | 11:56 发「在吗，简单回我一句就行」，约 3 秒回「在呢，刚那两张又卡在限流上了，等一分钟我再给你弄」（shots/07），带历史上下文，MiniMax 额度耗光下 Go 顶上 |
| 连接家里 super-agent | ✅ PASS | 连接中心「已连接 · 主机在线，重活可以派给它」，健康 1/1，延迟 145–166ms，原生桥出站（shots/05）。此前已配好 127.0.0.1:8765，本轮复核在线 |
| 聊天派后台任务① | ❌ 未闭环 unknown | 11:57 派「73+58」：模型真调工具，胶囊受理「交给我了，已经派给后台去算」；约 20 秒后胶囊变「后台还在办但连接先结束了，我不假装办完」+「状态未明 · 不重复派」（shots/08/09）。查进度回「后台的事我已经处理了，详情看上面的胶囊」，无结果（shots/13） |
| 聊天派后台任务② | ❌ 复现 unknown | 12:03 派「84+47」：受理文案正常，约 13 秒后同落 unknown（shots/15），顶栏「有件事卡住了」 |
| 主机侧落账核对 | ❌ 任务表无此单 | `GET /api/tasks`（mine total 11 / scope=all total 72）三单标记（73+58 / 84+47 / 96+35）均查无；queued 2 单为无关只读检查。派单没有在主机任务池落成可查任务 |
| 连接页直派 | ⚠️ 主机真算了但不落账 | 12:03 连接页表单派「96+35」，约 6 秒 toast「主机已接单：[mem] 自研记忆库 — recalled 3 memories连接页派单 96+35=131」（shots/18）。主机前台真回了结果，但任务列表刷新后仍无新卡，`/api/tasks` 仍查无；toast 漏 `[mem]` 日志头（cleanRawText 未覆盖 toast 路径）P2 |

## 判断

- 完全体前半程通：Go 聊天（发现/保存/真聊）+ 主机连接（探活/健康/原生桥）均真通。
- 后半程断在派单闭环：`delegate_task` 经 `/api/chat/stream` 发出、主机受理，
  但流在约 13–20 秒先结束，App 胶囊落 unknown 且不重复派（诚实降级本身正确），
  主机任务池里查不到对应任务，查进度也拿不到结果。连接页直派同样是
  「流里回了答案、任务不落账」——主机当前更像前台直答而非后台任务入池，
  与 2026-12-22 工具层联调（accepted→done 胶囊闭环）相比是回退或主机侧
  frontdesk 路由变化，待 super-agent 侧核 `/api/chat/stream` 派单是否建卡/入池。
- 未假成功：三单都没有编造完成，unknown 明说、结果只报主机真回的那单。

## 残差

1. 聊天派单 unknown 两单复现 + 主机任务不落账（P1，完全体主链未闭环）。
2. 测试连接 75 秒无结果文案（P2）。
3. 连接页派单 toast 漏 `[mem] … recalled N memories` 日志头（P2）。
4. OpenCode Go 预设 fallback 默认档过时（glm-5.2/kimi-k2.6 不在现列表），
   发现失败时手填兜底会选到不存在的模型（P2）。
5. 真机（非模拟器 adb reverse）连主机仍欠：手机 Tailscale 入网 + serve 批准未变。

## 现场

模拟器停在连接中心，v1.4.4/code51，糖糖，当前模型 deepseek-v4.1-flash @ OpenCode Go
（已保存进已保存列表，可一键切回 MiniMax-M4/glimmer）。未 push、未合 main、未发 Release。
