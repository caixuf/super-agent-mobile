# Android APK 构建（小小飞电脑，2026-12-21 验证）

> **v1.1.0 当前包（2026-12-22 实测）**：App 名「小桃」，包名
> `top.caixuf.superagent`，versionCode 30 / versionName 1.1.0
> （`SA_VERSION_CODE=30 SA_VERSION_NAME=1.1.0` 显式覆盖，aapt2
> badging 实测 label=小桃），32,319,294 字节，sha256
> `57caf57688f47251ef637851d310972baa3af75ec15721348ed1e3697dc30e1c`，
> debug 签名证书 `1089c5608869d9d61db4bd93c8f2f6c4098da1cd8cc3561e694e4d791bd2fe75`
> （verify-apk PASS）。919 测试 + smoke + e2e-gate 全绿后构建。
> 模拟器证据 `report/avatar-v11/emu/`；真机未装新包，不冒充。
> 以下为 R16/R17 历史包账，保留备查。

结论：debug APK 已在本机打出并验签。`android/app/build/outputs/apk/debug/app-debug.apk`
（仓根副本 `super-agent-mobile-debug.apk`，同字节），当前包为
R16 修复波集成重打（基线 `42eae2d`；集成线 `npm run build`+
`npx cap sync android`+assembleDebug，含体验 P3/工程守卫/
安全 P3 三修复线+app-shell 抽抽屉件），含
@capacitor/filesystem+share 6.0.4 补装；下述字节/sha256
为当前包数字（实测，`npm run verify:apk` PASS）
25,897,133 字节（约 24.7 MiB，含
24,010,842 B embedding 模型 `model_quantized.onnx`），
sha256 `2fb90501012c55255ff291335aaca25388db652c0ec61e417adf31a66d78932b`，
包名 `top.caixuf.superagent`，versionCode 23 / versionName 1.0.23
（git 提交数派生，aapt2 badging 实测；`debuggable=true` xmltree
实测），minSdk 22，target/compileSdk 34，
debug 签名证书固定为 `1089c5608869d9d61db4bd93c8f2f6c4098da1cd8cc3561e694e4d791bd2fe75`
（见下「签名固定」；assembleDebug 实打，apksigner 验签证书恒 `1089c560…`，仓根副本与构建产物同 sha256）。
与 R16 评审包 `bfc79ca9…`（25,910,486 B，versionCode 22）字节差
−13,353 B（修复波+抽件 App 内增量），不冒充同包。
当前包真机未装、UI 全链路复验未走完；模拟器原包全链证据对应 R16 评审包 `bfc79ca9…`（25,910,486 B，`report/emu-verify-r16-20261221.md`，含 B 版首屏/抽屉/双主题全链），当前包无模拟器/真机运行证据，待复测或真机验，不冒充。未验项总账见 `README.md`「未验项与残差」。

> **R16 分数账口径（2026-12-21，基线 `42eae2d`）**：R16 四席
> 体验 9.45 / 工程 9.4 / 架构 9.5 守线 / 安全 9.49，
> 供应商单列 9.4，整体未达 9.5（分数表加 R16 列与冲 9.5
> 条件见 `README.md` 顶部，报告 `report/review-r16/`）。
> 本文字节/sha256 为 R16 修复波集成重打当前包数字（实测，
> `npm run verify:apk` PASS）；分数为 R16 分。R16 新抓 P3 批
> 已修复波集成落地、评审包 `bfc79ca9…` 模拟器原包全链已落地
> （`report/emu-verify-r16-20261221.md`），均待 R17 复评、
> 未复评不改分；当前包与模拟器已验包 sha 不同，待模拟器
> 复测或真机验。
> 重打新包后须按
> 「构建后指纹对账」更新本文数字，不得沿用本包数字冒充新包。
> 与本文相关的冲 9.5 两账：①真机运行证据为零
> （评审包 `bfc79ca9…` 模拟器原包全链已落地、只是安全席
> 底线，体验完整账仍要真机，模拟器不冒充真机；当前包
> 无模拟器/真机证据待复测）；②E4 签名存量能清项已清
> （verify 进默认链、仓外加密备份登记+恢复演练、versionCode
> 递增、release 自用 signingConfig、旧包处置红线落字，见
> 「签名存量口径」），剩手机旧包本身处置（等用户装机确认/
> 执行迁移或明说放弃保数据）与用户侧离机托管，两项未闭前
> 不宣称 E4 全闭、安全席分数待 R17 复评。其余冲 9.5 条件
> （sync/connect 已迁桥 R16 销账、R16 新抓 P3 批已修复波
> 集成落地待 R17 复评，未复评不改分）见 README。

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

`android/local.properties` 已写 `sdk.dir=~/workspace/toolchain/android-sdk`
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
（导出备份 → 卸载 → 装新包 → 导入）。仓外加密备份已落地
`~/workspace/user/super-agent-mobile-keystore-backup/`（见备份
登记表；不要提交进任何 git 仓、不要发到公开渠道，用户侧离机
托管仍待办）。

验证记录（2026-12-21）：两次重建（增量 + clean）APK 逐字节一致
（25,815,844 B，sha256 `2f74ed97…cba66`），证书均为 `1089c560…`；
第二次构建时临时移走 `/root/.android/debug.keystore`，构建成功且未在
`/root/.android` 重新生成——证明签名只认固定位置；
`SUPER_AGENT_DEBUG_KEYSTORE` 指向不存在路径时构建显式失败、不生成文件。

## 签名存量口径（写死，R6 安全席 E4）

当前交付形态是 **debug 自用包**，不是正式发布包。E4 能清项已清
（2026-12-21 线 3：verify 进默认链、仓外加密备份+恢复演练、
versionCode 递增、release 自用 signingConfig 落地、旧包处置红线
落字）；仍悬的只有手机旧包本身处置（等用户装机时确认/执行）与
用户侧离机托管，见文末残差。文档/汇报不得把 debug 包说成可
分发成品：

| 项 | 现状口径 | 风险/后果明说 |
|---|---|---|
| 构建类型 | debug 包（`assembleDebug`）为当前交付；release 自用包已落地并实打（`assembleRelease`，同固定 keystore 签名、`debuggable=false` xmltree 无 debuggable 属性、minify 关；产物 `android/app/build/outputs/apk/release/app-release.apk` 23,859,015 B，sha256 `5694d0e5c8bb36b0f7d50040468320fe4395d8e6e2878437eef3c251757b45e9`，versionCode 22，verify PASS；未拷仓根、不作当前交付包） | release 是**自用包边界**不是分发签名：证书仍是 Android Debug 证书、无混淆；上架/对外分发前必须另做专用 release keystore 与混淆评估。同证书使 release 可 `install -r` 覆盖 debug 包保数据。release 构建需本地 Maven 补 `org.json:json:20231013`、`org.mockito:mockito-core:5.14.1`、`androidx.core:core-ktx:1.9.0` 等 lint 模型坐标（prefetch 已补进本地仓） |
| debuggable | debug 包 `debuggable=true`（`build.gradle` 显式写死，APK xmltree 实测）；release 自用包 `debuggable=false`（显式） | debug 包物理接触 + adb 授权下 `adb run-as` 可读 App 私有数据（含加密库文件与明文附件）；只适合自用/内测，不要把 debug 包发给他人长期使用。长期自用可切 release 自用包堵 run-as |
| versionCode | 按 git 提交数生成（`git rev-list --count HEAD`，`build.gradle` 派生；versionName `1.0.<提交数>`；`SA_VERSION_CODE`/`SA_VERSION_NAME` 可显式覆盖；git 不可用且无覆盖时构建显式失败，不回退 1） | 沿**未改写的线性历史**单调递增；系统可拦截旧包覆盖新包（降级须 `install -r -d` 显式）。复现口径点破（R16 架构席 P3-3）：「同提交重打可复现」只指同一 HEAD 计数不变，**出货包本身不可由其基线提交复现**——出货包在提交前构建（versionCode 22），基线提交 `42eae2d` 重打得 23，包内号与提交计数差一截是构建时序、不是漂移，核对时以登记 sha256 为准。脆弱面明说：rebase/squash 改写历史或浅克隆构建后计数可倒退或同号异包，系统将拒装新包或同号覆盖——改写历史后首次出包必须人工抬号（`SA_VERSION_CODE` 显式设为大于已装包的值并登记）；该覆盖口当前**无正整数校验**（非数字抛原始异常、0/负数直达 AGP），设值前人工核对。未提交改动重打 versionCode 不变，仍靠 sha256 对账区分；商店渠道仍不可用 |
| 签名证书 | 固定 Android Debug 证书 `1089c560…`（见「签名固定」） | 证书与 keystore 绑定；仓外加密备份已登记+演练（见备份登记表），整机丢失仍需用户侧离机托管兜底 |
| 验签门禁 | `npm test` 默认链末环 `verify-apk --require`（非 opt-in）：缺 APK/无 apksigner/指纹漂移一律链红明说，不 SKIP 假绿 | 验的是仓根现存 APK 证书，不证明资产新鲜度；新鲜度靠重打+sha256 登记对账 |

### keystore 备份登记表（如实登记，状态未确认不许写已备份）

| 栏位 | 登记值 |
|---|---|
| keystore 位置（构建机） | `~/workspace/toolchain/debug.keystore`（权限 600，不进 git） |
| 证书 SHA-256 指纹 | `1089c5608869d9d61db4bd93c8f2f6c4098da1cd8cc3561e694e4d791bd2fe75` |
| keystore 文件 sha256 | `fdb02274e5a49b5e159c0a1bd553337330347e1639c82c53b1f918124cffb023` |
| alias | `androiddebugkey`（口令为 Android debug 标准值，非秘密；keystore 本体仍不外发） |
| 仓外加密备份位置 | `~/workspace/user/super-agent-mobile-keystore-backup/`（toolchain 与仓之外，目录 700）：`debug.keystore.gpg`（gpg 对称 AES256，2623 B，包 sha256 `e1a09971589615012419883ba75b2e0e3608be0fe421b1adf5d821faabb43d2e`，2026-12-21 13:21 UTC 生成）+ `manifest.json` + `passphrase.wrap.json` + `wrap-public-key.pem` |
| 备份状态 | **已备份**：`scripts/keystore-backup.mjs` 生成，加密后内存回读解密 sha256 与原 keystore 一致才落登记；已有备份默认拒绝覆盖（`--force` 才重做） |
| 口令托管 | 随机口令只在进程内存出现，未落盘明文、未打印；落盘的只有 X25519 包裹密文（`passphrase.wrap.json`），包裹私钥 `~/.ssh/sa-mobile-backup-wrap.key`（600，与 SSH 私钥同托管口径，不进 workspace/git）。防 toolchain 误删 + workspace 单独泄漏；整机/home 丢失时包裹私钥与备份包同失——**用户侧离机托管仍待办**（把 `.gpg` 包拷回家机/密码管理器并自设口令重加密），未做前不宣称异地容灾 |
| 恢复演练 | **已做 PASS**（2026-12-21）：`scripts/keystore-restore.mjs` 演练解包裹→解密→keytool 核证书 SHA-256 `1089c560…` 与固定指纹一致、keystore sha256 与登记一致，临时件覆写清理；再以恢复件 `--out` 到临时位置、`SUPER_AGENT_DEBUG_KEYSTORE` 指向它真打 `assembleDebug` 成功，产物验签 PASS（见文首当前包），演练临时件已清理 |

重做备份/再演练：`node scripts/keystore-backup.mjs [--force]` /
`node scripts/keystore-restore.mjs [--out <path>]`（真恢复默认拒绝
覆盖已有文件，指纹核过才写）。keystore 轮换/重生成后必须重做
备份并更新本表包 sha256，旧备份随即作废明说。

### 构建后指纹对账（默认链自动 + 装机前人工复核）

`npm test` 默认链末环已串 `node scripts/verify-apk.mjs --require`
（E4 进默认链，非 opt-in）：仓根 APK 缺失、无 apksigner、验签失败
或证书漂移一律链红并明说原因，不 SKIP 假绿。注意它验的是仓根
现存 APK 的证书，不证明 App 资产新鲜——重打后须把新产物拷到仓根
并更新本文 sha256，再跑链。`SUPER_AGENT_DEBUG_KEYSTORE` 若指向异证
keystore，构建照常成功、证书悄悄变，靠此门禁拦下；装机前仍人工
复核一次，不符停装、先查 keystore 指向：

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
卸载即清数据**（`allowBackup=false`）。

**处置红线（E4 写死，违反即数据不可逆丢失）**：

1. **导出未确认落 App 外之前，禁止卸载、禁止清除数据、禁止
   `pm clear`**。确认标准：备份文件已在下载目录/电脑/云盘可见、
   非空、且留两份（手机外一份）；只看到 App 内「导出成功」提示
   不算确认（分区存储兜底路径可能只写进 App 缓存，卸载即随删）。
2. **禁止先卸后想**：旧包是否含导出 UI 未确认时不许卸载试错；
   无导出 UI 的更早旧包卸了无恢复路径，只能明说放弃保数据或
   另寻提取（见下），由用户拍板，不许代卸。
3. **禁止用 `install -r` 硬撞旧证书包后转卸载**：签名不一致时
   系统拒绝覆盖、旧数据还在，这是保护不是故障；不要为了「装上
   新包」顺手卸载。
4. 新包装前先核证书 `1089c560…`（`npm run verify:apk` 或下节
   apksigner 命令），对不上停装、禁止卸载旧包。

**动手前先确认手机现包身份**（只读命令，不动数据）：

```bash
adb shell dumpsys package top.caixuf.superagent | grep -E 'versionCode|versionName|firstInstallTime|lastUpdateTime'
adb shell pm path top.caixuf.superagent   # 拿到 base.apk 路径
adb pull <base.apk路径> /tmp/installed.apk
apksigner verify --print-certs /tmp/installed.apk   # 核已装包证书是 8a38516a… 还是 1089c560…
```

已装证书若已是 `1089c560…`，无需迁移，直接 `install -r` 升级保
数据；若是 `8a38516a…` 或其它，走下面四步。导出路径在旧包内：
设置→数据与私密→记忆备份→导出（原生 Filesystem DOCUMENTS，
Android 11+ 被分区存储拒时自动兜底 CACHE+原生 Share 选保存
位置，再兜底系统分享/下载/复制文本）；导出后按红线 1 在 App 外
确认文件（文件名含备份标识、非空），再继续。无导出 UI 时的
提取评估：旧包若为 debuggable debug 包，`adb run-as
top.caixuf.superagent` 理论可读私有文件，但记忆库为加密落盘、
密钥与 App 安装绑定，提取文件大概率无法在新包解密恢复——只作
最后评估手段，不保证保数据，明说后再由用户决定。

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

- 当前包（R16 修复波集成重打，`2fb90501…`，versionCode 23）真机/模拟器运行证据为零、真机 UI 全链路复验未走完（模拟器原包全链证据对应 R16 评审包 `bfc79ca9…`，见 `report/emu-verify-r16-20261221.md`；模拟器不冒充真机；旧版真机证据见 `device-verify-20261221/`，
  不代表当前包）。装机命令：`adb install -r super-agent-mobile-debug.apk`
  （同包名同签名升级保留数据；前提是手机上已是固定证书 `1089c560…` 的包）。
- E4 能清项已清（verify 进 `npm test` 默认链、仓外加密备份+
  恢复演练 PASS、versionCode 提交数递增、release 自用
  signingConfig 落地、旧包处置红线落字，见「签名存量口径」）。
  仍悬明说：①手机旧包（`8a38516a…`）本身处置未执行——版本/
  导出 UI 确认与一次真迁移（或明说放弃保数据）等用户装机时
  按红线走，确认前迁移不可执行、无导出 UI 不要卸载；②keystore
  备份用户侧离机托管未做（整机丢失仍无兜底）；③正式分发签名
  未做，release 仅自用包边界（Android Debug 证书、无混淆）。
  原生 Filesystem/Share 真机导出未验（无头/mock + APK 内插件
  注册/dex 类证据，见 README 残差）。
- 交付前按上面命令重打并重新验签/量字节，勿引用旧包数字（约 1 分钟）。
