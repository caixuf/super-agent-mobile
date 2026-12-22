# 操控手机真代操作验收（2026-12-23 00:02–00:50 CST）

环境：家里 WSL Pixel 6 AVD `~/sam-emu/`（emulator-5554，1080×2400，英文 locale）。
通路：Tailscale 隧道 SSH + CDP（WebView 调试）调 `__xiaotaoPhoneControl.execute`
走真实执行器；悬浮确认/急停用 adb input 扮用户点（图像检测定位按钮）。
装包：v1.3.6 code46 `install -r` Success 数据保留；修复包（同 code46，
sha256 1952ac76…，48,405,252 B，经家里 Windows 客户端 files.download 到
D:\glimmer-test\）覆盖装复验。未打包发版、未动版本号。

## 结果

| 项 | v1.3.6 实测 | 修复包复验 | 证据 |
|---|---|---|---|
| 开无障碍+设置页徽章 | PASS enabled+connected，徽章「已开启」 | — | shots/02-settings-phone.jpg |
| L1 闹钟深链 | 打开即建好 7:30 并开启（非预填，文案撒谎） | 先弹确认，拒绝不打开，同意建 8:15 生效，文案如实 | shots/03、31、33 |
| L1 打开 App/短信预填 | PASS | PASS | 日志 stage4/5 |
| 会话悬浮确认+读屏 | PASS（确认框真弹，同意后 snapshot） | PASS | shots/04、probe3 |
| 悬浮急停钮常驻 | PASS「小桃·停」右上常驻 | PASS | shots/05、33、40 |
| 真点按（设置 Apps） | 生效但 verified=false（读太早） | verified=true | shots/19、35 |
| 真滑动 | 生效但 verified=false（签名不看 bounds） | verified=true | shots/20*、36* |
| 全局返回 | 生效但 verified=false（转场未落定） | verified=true | 日志 stage7 |
| 真输入（搜索框 Bluetooth/Wi-Fi） | 生效（结果列表出）verified=false | verified=true | shots/24、40 |
| 不可逆确认拒绝 | PASS 点「不要」后不执行 | — | shots/13、14* |
| 硬停（请输入支付密码页） | PASS snapshot+tap 全拒 hardStop | — | 日志 stage4（shots/15 前台未切到短信页，不作证据） |
| 急停熔断 | PASS 点急停后读屏/点按全拒，重新同意才解除 | PASS 重新同意开会话 | shots/16、17*、18* |
| 审计落账 | PASS session/snapshot/tap/hard_stop/session_stop 全记 | PASS | 日志 stage4 audit |
| 快照质量 | 19 个「无文本可点」+屏外倒置节点，文本节点不可点 | 文本节点合并可点祖先框，屏外过滤，17 节点干净 | 日志 stage6/7 settings_nodes |

\* 未回仓截图，日志在家里 `~/sam-emu/phone_stage{4,5,6,7}.log`，截图
`~/sam-emu/phone-shots-20261223/`。

## 实测缺陷与修复（本线 commit）

1. **闹钟/计时器假预填**：SET_ALARM/SET_TIMER 打开即生效。改 tier=direct，
   打开前悬浮确认，forModel 如实说已设好可改删。
2. **确认框没弹出来误报用户拒绝**：无障碍未开/未连时 confirmAction
   reason 被吞，报「用户未同意读屏」。改 confirm 回 {approved,reason}，
   执行器区分没弹出来（说清去开服务）/超时/真拒绝。
3. **动作后验证全假阴性**：手势异步+转场，立刻读屏必没变；签名不含
   bounds 滑动永远验不出。改等落定重试 3 次 + 签名含 bounds。
4. **快照噪声**：原生 BFS 把可点容器与文本拆开、含屏外倒置 bounds。
   改 DFS 合并可点祖先、过滤不可见，JS 去重同框无文本容器（可编辑不去重）。
5. **硬停裸词误伤**：裸「密码/卸载」是设置菜单词，中文 locale 下设置页
   会误停整个 L2。收窄到凭据上下文（支付密码/输入密码/验证码…）。
6. **验收脚本有毒**：`scripts/emu_phone_verify.py` 用 uiautomator dump，
   UiAutomation 注册顶掉已开启无障碍服务且不恢复（settings 被清，实测），
   adb 路径也错。已修并写明禁用。

测试：`tests/phone-control.test.mjs`+`accessibility-status` 17/17 PASS
（新增 4 条回归）。全量测试未跑（并行线同仓改动中，留集成波）。

## 残差

- 真机（ColorOS 受限设置/杀后台回收）未验；英文 locale 验的，中文节点
  文案靠单测+硬停收窄推断。
- 微信/支付宝风控面未碰（按口径）；银行包名硬停只单测，未装真 App 验。
- 模型驱动全链（聊天说一句话→pi 工具循环自主多步）未验，本轮是执行器
  直调；工具注册表/串行已有单测。
- 模拟器上留了 7:30/8:15 两个验收闹钟、会话仍开着（急停钮在），
  下轮验收可直接续；无障碍服务保持开启。
