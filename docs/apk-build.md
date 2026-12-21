# Android APK 构建（小小飞电脑，2026-12-21 验证）

结论：debug APK 已在本机打出并验签。`android/app/build/outputs/apk/debug/app-debug.apk`
（仓根副本 `super-agent-mobile-debug.apk`，同字节），当前包
R15 收口集成产物（评审基线 `e88987a` + 富文本 P3 三处 +
工程 P3 批修复重打；App 内代码增量仅 `renderInlineMd`，
工程转义/计时在审计脚本与测试、不进 APK），含
@capacitor/filesystem+share 6.0.4 补装；下述字节/sha256
为当前包数字（集成线重打实测，`npm run verify:apk` PASS）
25,937,194 字节（约 24.7 MiB，含
24,010,842 B embedding 模型 `model_quantized.onnx`），
sha256 `f71251dc4fab0e533f0a85d51155ca6907af7f9c4364707b9bfe7ee99b35e214`，
包名 `top.caixuf.superagent`，versionCode 1 / versionName 1.0，minSdk 22，target/compileSdk 34，
debug 签名证书固定为 `1089c5608869d9d61db4bd93c8f2f6c4098da1cd8cc3561e694e4d791bd2fe75`
（见下「签名固定」；build→cap sync→assembleDebug 实打，apksigner 验签证书恒 `1089c560…`，仓根副本与构建产物同 sha256）。
当前包真机未装、UI 全链路复验未走完；模拟器原包全链证据对应评审基线包 `913064b2…`（25,917,402 B，`report/emu-verify-r15-20261221.md`，含气泡粗体+斜体边界真渲染），本收口新包 App 内仅富文本 P3 增量、无模拟器/真机运行证据，待复测或真机验，不冒充。未验项总账见 `README.md`「未验项与残差」。

> **R15 分数账口径（2026-12-21，基线 `e88987a`）**：R15 四席
> 体验 9.4 / 工程 9.5 守线 / 架构 9.5 守线 / 安全 9.49，
> 供应商单列 9.4，整体未达 9.5（分数表加 R15 列与冲 9.5
> 条件见 `README.md` 顶部，报告 `report/review-r15/`）。
> 本文字节/sha256 为 R15 收口集成当前包数字（富文本 P3+
> 工程 P3 批集成重打实测，`npm run verify:apk` PASS）；分数为
> R15 分。R15 新抓 P3 批已集成落地、评审基线包
> `913064b2…` 模拟器原包全链已落地
> （`report/emu-verify-r15-20261221.md`），均待 R16 复评、
> 未复评不改分；收口新包与模拟器已验包 sha 不同，App 内
> 仅富文本 P3 增量待模拟器复测或真机验。
> 重打新包后须按
> 「构建后指纹对账」更新本文数字，不得沿用本包数字冒充新包。
> 与本文相关的冲 9.5 两账原样未闭：①真机运行证据为零
> （基线包 `913064b2…` 模拟器原包全链已落地、只是安全席
> 底线，体验完整账仍要真机，模拟器不冒充真机；收口新包
> 无模拟器/真机证据待复测）；②E4 签名存量
> （旧包处置/keystore 仓外备份登记+恢复演练/verify-apk
> 进默认交付链非 opt-in，见「签名存量口径」），两账不清
> 安全席不给 9.5。其余冲 9.5 条件（sync/connect 未迁桥、
> R15 新抓 P3 批已集成落地待 R16 复评）见 README。

## 为什么不能直接 sdkmanager / gradlew 联网

本机沙盒拦截 Java 进程的直连 TCP（连 loopback 都回权限横幅
`muse: Other TCP connections is turned off...`）。后果：

- `sdkmanager` 拉不到 dl.google.com（代理认证也救不了，Java socket 本身被拦）；
- Gradle daemon 的 client↔daemon loopback socket 同样被拦，
  `./gradlew assembleDebug` 报 `Could not receive a message from the daemon`；
- Gradle 联网拉 Maven 依赖同样失败（`Unsupported or unrecognized SSL message`）。

curl / python / node 经批准代理可达外网，所以工具链全部预取到本地，Gradle 离线解析。
若用户在 Muse 设置 Permissions → Direct network protocols 把 `other_tcp` 改为 Ask/Allow，
则可回到常规 `sdkmanager` + `./gradlew assembleDebug` 联网路径（未验）。

## 工具链布局（全在 ~/workspace/toolchain，不装系统目录）

| 组件 | 版本 | 路径 |
|---|---|---|
| JDK | Temurin 17.0.21.1+2 | `~/workspace/toolchain/jdk17`（319 MB） |
| Android SDK | cmdline-tools 11076708 / platform-tools 37.0.4 / platforms;android-34 (ext7 r03) / build-tools 34.0.0 | `~/workspace/toolchain/android-sdk`（446 MB） |
| Gradle | 8.2.1（wrapper dist 预置） | `~/workspace/toolchain/gradle-home`（924 MB） |
| 本地 Maven 仓 | AGP 8.2.1 + AndroidX 等约 390 个构件（含 .module 元数据） | `~/workspace/toolchain/maven-local`（284 MB） |
| 下载缓存 | 上述全部原始包 | `~/workspace/toolchain/downloads`（644 MB） |
| debug keystore（固定签名） | 证书 `1089c560…`，权限 600 | `~/workspace/toolchain/debug.keystore`（不进 git，丢失后果见「签名固定」） |

Capacitor 6.2.4（`@capacitor/core/android/cli`）+ `@capacitor/filesystem`/`@capacitor/share` 6.0.4（R5 T 补装，cap sync 注册两插件，Android 侧只依赖 `:capacitor-android`，离线 Maven 无新增坐标），compileSdk 34 与之匹配。
注意：`capacitor.config.ts` 需要 typescript，且最新版 TS 7.1.2 与 Cap 6 CLI 不兼容，
已钉 `typescript ~5.6.0`（实装 5.6.3）到 devDependencies。

## 环境变量

```bash
source ~/workspace/toolchain/env.sh
# JAVA_HOME=~/workspace/toolchain/jdk17
# ANDROID_HOME=ANDROID_SDK_ROOT=~/workspace/toolchain/android-sdk
# GRADLE_USER_HOME=~/workspace/toolchain/gradle-home
# PATH 前置 jdk17/bin、platform-tools、cmdline-tools/latest/bin
```

`android/local.properties` 已写 `sdk.dir=/home/hatch/workspace/toolchain/android-sdk`
（`android/` 在 .gitignore 内，换机器需重写）。

## 签名固定（debug keystore，2026-12-21 起）

病根：AGP 默认用 `~/.android/debug.keystore`，临时 HOME 丢失后自动生成新证书，
证书漂移 → 手机上已装包与新包签名不一致 → `adb install -r` 失败（实发：
已装包证书 `8a38516a…`，新包 `1089c560…`）。修法是把当前证书的 keystore
固定到持久位置，工程显式指向它，自此不再漂移：

| 项 | 值 |
|---|---|
| keystore 位置 | `~/workspace/toolchain/debug.keystore`（权限 600；由 `/root/.android/debug.keystore` 复制，文件 sha256 `fdb02274e5a49b5e159c0a1bd553337330347e1639c82c53b1f918124cffb023`） |
| 证书 SHA-256 | `1089c5608869d9d61db4bd93c8f2f6c4098da1cd8cc3561e694e4d791bd2fe75`（CN=Android Debug，有效期至 2056-12-13） |
| alias / 口令 | `androiddebugkey` / `android`（Android debug 标准值，非秘密，但 keystore 本体仍不外发） |
| 工程指向 | `android/app/build.gradle` 的 `signingConfigs.debug`：`$SUPER_AGENT_DEBUG_KEYSTORE` 优先，否则 `$HOME/workspace/toolchain/debug.keystore`（用 `HOME` 环境变量，不用 Java `user.home`——本机是 `/root`）；`HOME` 缺失时退到相对仓布局 `../../../toolchain/debug.keystore` |
| 进 git？ | **不进**。根 `.gitignore` 与 `android/.gitignore` 均覆盖 `*.keystore` / `*.jks`（`git check-ignore` 已验） |

行为口径（fail-closed）：keystore 文件不存在时 Gradle 配置期显式报错停下，
**绝不回退到 AGP 自动生成新证书**——静默生成就是再次漂移。换机器/重装时先把
keystore 恢复到上表位置（或设 `SUPER_AGENT_DEBUG_KEYSTORE` 指向它）再构建。

丢失后果（明说）：keystore 一旦丢失且无副本，证书不可再生——新打的包必然是
新证书，已装包无法 `install -r` 升级，只能走下面「旧证书包数据迁移」
（导出备份 → 卸载 → 装新包 → 导入）。所以请给
`~/workspace/toolchain/debug.keystore` 留一份仓外私有备份（不要提交进任何
git 仓、不要发到公开渠道）。

验证记录（2026-12-21）：两次重建（增量 + clean）APK 逐字节一致
（25,815,844 B，sha256 `2f74ed97…cba66`），证书均为 `1089c560…`；
第二次构建时临时移走 `/root/.android/debug.keystore`，构建成功且未在
`/root/.android` 重新生成——证明签名只认固定位置；
`SUPER_AGENT_DEBUG_KEYSTORE` 指向不存在路径时构建显式失败、不生成文件。

## 签名存量口径（写死，R6 安全席 E4）

当前交付形态是 **debug 自用包**，不是正式发布包。以下口径在 release
签名落地前恒成立，文档/汇报不得把 debug 包说成可分发成品：

| 项 | 现状口径 | 风险/后果明说 |
|---|---|---|
| 构建类型 | 只有 debug 包（`assembleDebug`），release 无 signingConfig、未签名 | release 签名未落地；上架/对外分发前必须另做 release 签名与混淆评估 |
| debuggable | `debuggable=true`（AGP debug 构建类型默认，Manifest 未显式关闭；R6 安全席 APK xmltree 实测） | 物理接触 + adb 授权下 `adb run-as` 可读 App 私有数据（含加密库文件与明文附件）；只适合自用/内测，不要把 debug 包发给他人长期使用 |
| versionCode | 恒 `1`（versionName 恒 `1.0`，`android/app/build.gradle` 写死） | 系统不靠 versionCode 区分新旧：同签名 `install -r` 覆盖任意新旧包，装错旧包无系统拦截，靠人核 sha256/构建时间；商店/自动更新渠道不可用 |
| 签名证书 | 固定 Android Debug 证书 `1089c560…`（见「签名固定」） | 证书与 keystore 绑定，丢失且无副本即不可再生（见备份登记表） |

### keystore 备份登记表（如实登记，状态未确认不许写已备份）

| 栏位 | 登记值 |
|---|---|
| keystore 位置（构建机） | `~/workspace/toolchain/debug.keystore`（权限 600，不进 git） |
| 证书 SHA-256 指纹 | `1089c5608869d9d61db4bd93c8f2f6c4098da1cd8cc3561e694e4d791bd2fe75` |
| keystore 文件 sha256 | `fdb02274e5a49b5e159c0a1bd553337330347e1639c82c53b1f918124cffb023` |
| alias | `androiddebugkey`（口令为 Android debug 标准值，非秘密；keystore 本体仍不外发） |
| 仓外加密备份位置 | **未确认**（只有「请留一份」的建议，无已备份登记证据） |
| 备份状态 | **未确认**：是否已有仓外副本、副本是否加密、放在哪，均无登记 |
| 恢复演练 | **未做**：未验过用备份副本在另一位置构建出同证书包 |

备份落地后回填上表（位置只写介质/保险库名，不写口令），并做一次恢复
演练（副本指向 `SUPER_AGENT_DEBUG_KEYSTORE` 构建 + 下节指纹对账）再把
状态改已确认。在此之前，keystore 单点丢失 = 证书不可再生 = 已装包
无法 `install -r` 升级，只能走数据迁移。

### 构建后指纹对账（每次交付/装机前必做）

构建本身**没有**指纹断言门禁：`SUPER_AGENT_DEBUG_KEYSTORE` 若指向
异证 keystore，构建照常成功、证书悄悄变。所以每次重打后、装机前
人工对账，不符停装、先查 keystore 指向：

```bash
apksigner verify --print-certs super-agent-mobile-debug.apk
# 必须核对：Signer #1 certificate SHA-256 digest =
# 1089c5608869d9d61db4bd93c8f2f6c4098da1cd8cc3561e694e4d791bd2fe75
# 前缀 1089c560… 对不上 = 签错证书，禁止 install，禁止卸载旧包
sha256sum super-agent-mobile-debug.apk   # 与交付记录的 sha256 对账
```

## 旧证书包数据迁移（8a38516a… → 1089c560…，只此一次）

手机上若装的是旧证书（`8a38516a…`）签的包，`adb install -r` 新包会因签名
不一致失败。唯一路径是先导出、再卸载、装新包、导入恢复——**顺序不可换，
卸载即清数据**（`allowBackup=false`）：

0. **前置确认（先看这条）**：导出/导入 UI 已上线（设置→数据与私密→
   记忆备份，备份格式 `sa-memory-backup` schema 2 + checksum；
   导出走原生 Filesystem DOCUMENTS，Android 11+ 分区存储写失败
   兜底 CACHE+原生 Share，再兜底系统分享/下载/复制文本）。
   四步可执行的前提是**旧包本身含导出 UI**：卸载前先在旧包里
   打开导出入口、导出成功并确认备份文件在 App 外。若手机上是
   无导出 UI 的更早旧包，**不要卸载**（卸了无 UI 恢复路径），
   先确认现包版本/证书再定迁移方式。**存量现状（R6 安全席 E4）**：
   手机已装旧包（`8a38516a…`）的版本与是否含导出 UI 尚未确认，
   确认前迁移路径对该机不可执行、数据保全悬空——先在旧包里核
   导出入口（设置→数据与私密→记忆备份）再谈卸载；无导出 UI 时
   只能明说放弃保数据或另寻提取路径，不许先卸后想。
1. 在旧包 App 内导出记忆备份，备份文件存到 App 外（下载目录/云盘/电脑），
   确认文件存在且非空再继续。备份只含记忆库（事实/偏好/墓碑/图谱），
   **不含凭据**（API key、主机 token 刻意剔除，secret 原文 redact 不可逆），
   也不含聊天记录与秘书/提醒数据——这些卸载后需重新配置/不可恢复，明说。
2. 卸载旧包：`adb uninstall top.caixuf.superagent`（或长按图标卸载）。
   这一步清掉全部 App 数据，不可撤销。
3. 装新包：`adb install super-agent-mobile-debug.apk`
   （证书 `1089c560…`，装前可用 `apksigner verify --print-certs` 核对）。
4. 打开新包，在 App 内导入第 1 步的备份文件恢复记忆；核对记忆面板条数/
   抽查召回正常后，再重新填 API key / 主机连接配置。
5. 此后所有 debug 包都由固定 keystore 签名（证书恒为 `1089c560…`），
   后续升级直接 `adb install -r` 保留数据，不再需要这套迁移。

## 重打命令（日常）

```bash
cd ~/workspace/projects/super-agent-mobile
npm install            # 首次或依赖变更时
npm run build          # src/ + assets/ + 模型 -> dist/
npx cap sync android   # 同步 web 资产到 android 工程
~/workspace/toolchain/build-apk-loop.sh
# 产物: android/app/build/outputs/apk/debug/app-debug.apk
```

`build-apk-loop.sh` 内部调用 `gradle-inprocess.sh assembleDebug`；若 Gradle 报缺
Maven 坐标（BOM 约束升版、.module 重定向等 POM 图看不见的依赖），自动用
`prefetch-maven.py` 经代理补进本地仓再重试，最多 12 轮。依赖没变时一轮成功，
增量约 30 秒，clean 约 60 秒。

只想跑单条 Gradle 命令：

```bash
cd android && ~/workspace/toolchain/gradle-inprocess.sh assembleDebug --console=plain
```

## gradle-inprocess.sh 的原理（别乱改参数）

Gradle `--no-daemon` 只有在 client JVM 参数与所需 daemon JVM 参数**完全一致**、
且关掉 instrumentation agent 时才进程内执行，否则 fork 单次 daemon 并死在 socket 上。
脚本里写死了与 `android/gradle.properties`（`org.gradle.jvmargs=-Xmx1536m`）匹配的
`--add-opens ... -Xmx1536m -Dfile.encoding=US-ASCII ...` 和
`-Dorg.gradle.internal.instrumentation.agent=false`，并用 `-I init-offline.gradle`
把本地 Maven 仓插到所有仓库最前面。改了 `org.gradle.jvmargs` 就必须同步改脚本的 `-Xmx`。
不要加 `--offline`：它连本地 file 仓都拒绝（只认缓存）。

`init-offline.gradle` 注意用 `$HOME` 环境变量拼路径——本机 Java 的 `user.home` 是 `/root`。

## 工具链从零复现（换机器/误删后）

```bash
mkdir -p ~/workspace/toolchain/downloads && cd ~/workspace/toolchain/downloads
curl -L -o jdk17.tar.gz https://api.adoptium.net/v3/binary/latest/17/ga/linux/x64/jdk/hotspot/normal/eclipse
curl -L -O https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
curl -L -O https://dl.google.com/android/repository/platform-tools_r37.0.4-linux.zip
curl -L -O https://dl.google.com/android/repository/build-tools_r34-linux.zip
curl -L -O https://dl.google.com/android/repository/platform-34-ext7_r03.zip
curl -L -o gradle-8.2.1-all.zip https://services.gradle.org/distributions/gradle-8.2.1-all.zip
```

然后：解压 JDK 到 `toolchain/jdk17`（strip-components=1）；cmdline-tools 解到
`android-sdk/cmdline-tools/latest`；跑 `toolchain/install-sdk-manual.sh`
（手工装 platform-tools / build-tools;34.0.0 / platforms;android-34 并写 license hash，
等价于 `sdkmanager --licenses` 后安装，布局与 sdkmanager 一致）；
把 gradle zip 放进 wrapper dists 缓存
`gradle-home/wrapper/dists/gradle-8.2.1-all/<url-md5-base36>/` 并解压、touch `.ok`；
跑 `python3 toolchain/prefetch-maven.py`（约 13 分钟，371+ 构件）再跑
`python3 toolchain/fetch-module-metadata.py` 补 .module 元数据；
**恢复固定 debug keystore 到 `~/workspace/toolchain/debug.keystore`（权限 600，
见「签名固定」；没有它构建会显式失败，不会偷偷生成新证书）**；
最后按上面「重打命令」构建，缺件由 loop 自动补。

辅助脚本都在 `~/workspace/toolchain/`：`env.sh`、`gradle-inprocess.sh`、
`init-offline.gradle`、`build-apk-loop.sh`、`prefetch-maven.py`、
`fetch-module-metadata.py`、`install-sdk-manual.sh`。
（`proxy-relay.py` 是排查期写的本地代理中继，已停用，Java socket 被拦它也救不了。）

## 未验 / 残差

- 当前包（R15 收口集成重打，`f71251dc…`）真机/模拟器运行证据为零、真机 UI 全链路复验未走完（模拟器原包全链证据对应评审基线包 `913064b2…`，见 `report/emu-verify-r15-20261221.md`；新包 App 内仅富文本 P3 增量待复测/真机验，模拟器不冒充真机；旧版真机证据见 `device-verify-20261221/`，
  不代表当前包）。装机命令：`adb install -r super-agent-mobile-debug.apk`
  （同包名同签名升级保留数据；前提是手机上已是固定证书 `1089c560…` 的包）。
- release 包 / 正式签名未做，当前为 debug 自用包口径（`debuggable=true`、
  versionCode 恒 1，风险见「签名存量口径」）；keystore 仓外备份未确认、
  恢复演练未做（见备份登记表）；构建无自动指纹断言，靠构建后人工
  对账 `1089c560…`。debug 签名已固定（见「签名固定」），证书 SHA-256
  `1089c5608869d9d61db4bd93c8f2f6c4098da1cd8cc3561e694e4d791bd2fe75`
  （`apksigner verify --print-certs` 实测，两次重建一致）。手机上若还是旧证书
  `8a38516a…` 的包，须走「旧证书包数据迁移」一次性切换；导出/导入 UI
  已上线，四步在旧包含导出 UI 时可执行，无导出 UI 的更早旧包不要
  直接卸载（见迁移节前置确认）。原生 Filesystem/Share 真机导出
  未验（无头/mock + APK 内插件注册/dex 类证据，见 README 残差）。
- 交付前按上面命令重打并重新验签/量字节，勿引用旧包数字（约 1 分钟）。
