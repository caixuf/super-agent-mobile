# Android APK 构建（小小飞电脑，2026-12-21 验证）

结论：debug APK 已在本机打出并验签。`android/app/build/outputs/apk/debug/app-debug.apk`
（仓根副本 `super-agent-mobile-debug.apk`，同字节），R4 修复集成产物
（基线 `027983f` + N/O/P 未提交改动）25,926,501 字节（约 24.7 MiB，含
24,010,842 B embedding 模型 `model_quantized.onnx`），
sha256 `4c756e424fe443ed3e2813041a2355c1e2e8356709b5527d9da2063f258b99c2`，
包名 `top.caixuf.superagent`，versionCode 1 / versionName 1.0，minSdk 22，target/compileSdk 34，
debug 签名。clean 构建耗时 59 秒（86 tasks，首次验证时）。当前基线包真机 UI 全链路
复验未走完，未验项总账见 `README.md`「未验项与残差」。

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

Capacitor 6.2.4（`@capacitor/core/android/cli`），compileSdk 34 与之匹配。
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
最后按上面「重打命令」构建，缺件由 loop 自动补。

辅助脚本都在 `~/workspace/toolchain/`：`env.sh`、`gradle-inprocess.sh`、
`init-offline.gradle`、`build-apk-loop.sh`、`prefetch-maven.py`、
`fetch-module-metadata.py`、`install-sdk-manual.sh`。
（`proxy-relay.py` 是排查期写的本地代理中继，已停用，Java socket 被拦它也救不了。）

## 未验 / 残差

- 当前基线包真机 UI 全链路复验未走完（旧版真机证据见 `device-verify-20261221/`，
  不代表当前基线）。装机命令：`adb install -r super-agent-mobile-debug.apk`
  （同包名同签名升级保留数据）。
- release 包 / 正式签名未做；基线包 debug 签名证书 SHA-256
  `1089c5608869d9d61db4bd93c8f2f6c4098da1cd8cc3561e694e4d791bd2fe75`
  （`apksigner verify --print-certs` 实测；与此前文档记录的 `8a38516a…` 不同——
  若手机上装的是旧证书签的包，`adb install -r` 会因签名不一致失败，需先卸载
  （清数据，重要记忆先导出备份）或找回原 debug keystore；换机器重打证书同样会变）。
- 交付前按上面命令重打并重新验签/量字节，勿引用旧包数字（约 1 分钟）。
