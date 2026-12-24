# 6 脏 worktree 盘点抢救（2026-12-24）

结论：6 个 worktree 均无已跟踪文件改动，只有未跟踪的报告/截图/探针脚本；无代码需要合入 main（各分支内容此前已合入，pi 线同名提交已在 main）。有价值的文本报告结论已由后续版本吸收；原始文件（含截图与探针脚本，227 个、48,939,002 B）全量存档在本地 `sam-worktree-archive-20261224.tar.zst`（45,025,293 B，sha256 c01e89d7…c746f5，清单同名 manifest.json），不进公开仓（含内部通路细节）。存档校验：tar 条目 227 与清单一致。

| worktree | 分支尖端 | 未跟踪 | 处置 |
|---|---|---|---|
| sam-avatar | b4f0f73 | 1（空 models 目录） | 无价值，删 |
| sam-context | 4ccf962 | 1 截图 | 存档后删 |
| sam-integrate | c71e4ea | 192（真机/模拟器报告+截图+探针，含崛起计划 HTML、TTS AB 报告） | 存档后删，结论已吸收 |
| sam-pi-core | b59c672 | 26（pi 模拟器验证报告+截图+脚本） | 存档后删，代码已在 main |
| sam-proactive | 66af5c4 | 7（主动关怀模拟器证据） | 存档后删 |
| sam-sao | 00daa8f | 1（sao 打磨终局报告） | 存档后删，结论已吸收 |

分支尖端已记录在本表与 manifest，删分支后可凭尖端 sha 找回。
