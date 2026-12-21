# 代码工作台可行性（P4 轻量可选，2026-12-21）

> 对齐双层产品路线图（`docs/capability-roadmap-muse-benchmark.md`，2026-12-21 重写版）：
> **App 只做个人助理层；全功能执行力靠用户自部署 super-agent 主机连接增强。**
> 代码工作台降为 P4 轻量可选（查看/小改/Git 状态级），proot 重沙盒只给可行性结论、
> 不产品化、不抢助理主线（双评审 9.5）资源，不抢用户手机设备（真机实测等验收线终局后由协调者协调）。
> 本文所有数字标注来源：`[本机实测]` / `[公开数据]` / `[未实测]`。诚实标差距，不吹。

## 0. 结论先行

| 问题 | 结论 |
|---|---|
| 手机上能不能跑 Python/Node/Git？ | **能**，技术上已是成熟路径（Termux/proot-distro/AndroidIDE 长期在产）。但每条重路径都要付出体积、政策或维护代价，见 §2–§4 |
| 本产品该不该做重沙盒？ | **不推荐产品化，后置**。与双层定位冲突：重活的正解是连自部署 super-agent（真环境、真 CI），手机塞沙盒是把主机问题搬进 App，还要长期背包管理/兼容/杀后台的锅 |
| 轻量工作台做不做？ | **可做，P4 可选**：CodeMirror 6 查看/小改 + isomorphic-git 状态/diff/提交级 + 文件浏览。零原生执行、零 W^X 问题、体积增量 <1MB 量级（gzip），与助理层不冲突 |
| 若将来推翻定位要做重沙盒？ | 首选 proot + Alpine rootfs（体积最小、包全），执行走 jniLibs `.so` 提取或 linker64 路径；预算见 §7「产品档」，且先过 §8 真机清单 |

一句话：**查看小改在手机，跑代码在主机。** 这正是双层产品的分工，代码工作台不该成为例外。

## 1. 现状基线（本仓实测）

- Capacitor 6 + 零依赖 Web，`targetSdkVersion = 34`（`android/variables.gradle`），minSdk 22。
- debug APK 约 25MB（其中 bge-small-zh 模型约 24MB 占大头）——体积预算对新增大块很敏感：
  再塞 40–110MB 的 rootfs 会让 APK/安装体积翻几倍，与「助理层开箱即用」相悖。
- 后端模块 M1–M8、前端组件 C01–C14 在双评审 9.5 主线中；本文的 M9 契约草案（§6）
  只是草案，**未进冻结契约、未排期实现**，不得挤占主线。

## 2. 方案对比

### A. 轻量纯库方案（推荐，P4）

CodeMirror 6（编辑器）+ isomorphic-git（Git）+ Capacitor 文件系统/自有文件层。

- 能力：文件树、查看/小改（语法高亮、查找替换）、Git status/diff/log/branch、
  小仓 shallow clone、commit、HTTPS push/pull（token）。
- 做不到：跑脚本/构建/测试、SSH 协议、Git LFS、submodule、hooks、大仓全量 clone
  （packfile 索引与 checkout 慢于原生 git `[公开数据]`）。
- 优点：纯 JS 在 WebView 内运行，**完全绕开 W^X 与下载执行代码的政策问题**
  （Play 政策对解释器/VM 内代码有豁免，见 §4）；无原生插件、无后台进程、
  不怕杀后台（前台交互式使用）；跨平台一致。
- 代价：大仓性能差（见 §3.3 实测）；文件层要自己做（与 M1 存储/安全边界对齐，
  仓库文件放 App 私有目录，不进记忆库）。

### B. JGit（原生 Java Git 库）

- 能力：比 isomorphic-git 完整的 Git 实现（Eclipse 出品，EDL-1.0），
  走 Capacitor 原生插件调用；SSH 支持优于纯 JS 方案。
- 体积：`org.eclipse.jgit` 7.1.0 jar 3,236,359 B `[本机实测 HEAD]`，另加依赖
  （JavaEWAH、slf4j 等）后约 4–5MB 量级 `[估算，未实测]`，且要写 Java 插件桥。
- 判断：只为 Git 状态级功能引入原生插件+3MB+，收益不及 A；除非将来 SSH clone
  成为硬需求，否则不选。保留为备选记录。

### C. proot + Alpine rootfs（重沙盒首选，若做）

proot 用 ptrace 改写 syscall、伪造 chroot/root，免 root 跑完整 Linux 用户态；
Alpine（musl）rootfs 体积最小、apk 包齐全（python3/nodejs/git 都有 aarch64 包）。

- 能力：真 Python/Node/Git/任意 apk 包，脚本、pip/npm（musl 轮子兼容性打折：
  manylinux wheel 不能直接用，部分包要源码编译——手机上没工具链时直接卡死，
  这是 Alpine 路线最现实的坑 `[公开数据/常识，未实测]`）。
- 代价：ptrace 开销（§3.2）、W^X 执行路径要专门处理（§4）、包更新/安全维护、
  幻影进程杀手与厂商杀后台（§4）、许可证义务（§5）。

### D. proot + Debian rootfs

- 能力：glibc 生态最全，pip manylinux wheel、npm 原生模块兼容性最好，
  是 proot-distro 用户的主流选择。
- 代价：体积显著大于 Alpine。Debian bookworm arm64 单包量级 `[本机实测 Packages 索引]`：
  git 下载 7.0MB/安装 45.5MB（含 perl 依赖链的量级）、libc6 安装 23.1MB、
  libpython3.11-stdlib 安装 9.9MB；完整 rootfs + python+node+git 的安装体积
  普遍在 300MB+ 量级 `[公开数据，未做完整闭包实测]`。与助理层体积预算冲突最重。

### E. Termux 式自带前缀（Bionic 原生包）

把 termux-packages 的 aarch64 二进制（Bionic 链接）打包进 App 私有目录执行。

- 能力：无 ptrace 开销、性能最接近原生；包生态成熟（python/node/git 都有）。
- 代价：① 执行路径同样撞 W^X（§4），Termux 本体靠 targetSdk 28 绕开，
  本 App targetSdk 34 不能照抄；② 包的构建/分发要自己维护或依赖 Termux 仓库
  （其包前缀写死 `com.termux` 路径，换包名要重编或打补丁，维护成本高）；
  ③ Termux App 本体 GPL-3.0，借代码要传染（§5）。体积参照：
  termux-app v0.118.3 arm64 APK 35,106,607 B `[本机实测 GitHub release 元数据]`
  （含 bootstrap 基础环境，不含 python/node/git）。
- 判断：性能最好但维护最重，且与「不做全功能怪兽」定位最冲突。不选。

### F. WASM/嵌入式解释器（中间地带，记录备选）

- Pyodide（CPython WASM）：npm 包解包 13,876,577 B `[本机实测 registry 元数据]`，
  MPL-2.0。能在 WebView 里跑 Python 子集（科学计算包强、文件/网络/子进程弱），
  无 W^X 问题；但 14MB 量级体积 + 启动慢，只为「跑个小脚本」不划算。
- Chaquopy（原生嵌入 CPython）：走 jniLibs 合规路径，但同样是原生插件+
  体积+维护，且只能跑 Python、跑不了 Node/Git 全家桶。
- 判断：轻量档不需要执行能力；真要执行就走主机。两者都不进 P4。

### G. 主机委托（产品正解，非备选）

连接自部署 super-agent 后，App 把「克隆仓→改文件→跑脚本→提交/CI」整活派给主机，
App 只呈现文件/diff/日志/结果。这与路线图第二层完全一致，零沙盒成本、
真环境真工具链。**代码工作台的重需求全部由 G 承接，A 只补离线查看小改。**

### 编辑器选型（A 方案内）

| | CodeMirror 6 | Monaco | Ace |
|---|---|---|---|
| 体积 | 核心+单语言约 80–120KB gzip `[公开数据]`；npm 解包：view 1,286,900 B / state 440,367 B / lang-javascript 64,094 B / lang-python 36,987 B `[本机实测 registry]`（解包含源码与类型，实际 bundle 经 tree-shaking 后远小于此） | 全量约 2.5–5MB gzip `[公开数据]`；npm 解包 80,070,496 B `[本机实测]` | npm 解包 58,597,099 B `[本机实测]`（含全部模式文件，按需加载后小得多） |
| 移动端 | 官方主打触屏支持，Replit 移动 IDE 采用 `[公开数据]` | 官方明示不支持移动浏览器/WebView 框架 `[公开数据]` | 可用，老牌 |
| 许可证 | MIT | MIT | BSD-3-Clause |
| 判断 | **选它**：模块化按需引入、触屏好、与双主题 token 体系可对齐 | 排除：体积与移动端双输 | 备选：不如 CM6 现代 |

## 3. 体积 / 启动 / 性能数据

### 3.1 体积增量

Alpine v3.21 aarch64 `[本机实测]`：

- minirootfs 3.21.3 tar.gz = 3,850,365 B；解包后 8,174,522 B（88 个文件）。
- 按 APKINDEX 依赖闭包计算（main+community，扣除 minirootfs 已含基础包）：

| 组合 | 新增包数 | apk 下载量 | 安装后增量 |
|---|---|---|---|
| +python3 3.12.16 | 14 | 10.5MB | 32.7MB |
| +nodejs 22.23.5 | 15 | 23.4MB | 63.5MB |
| +git 2.47.3 | 11 | 5.8MB | 12.7MB |
| +python3+git | 24 | 16.3MB | 45.2MB |
| +python3+nodejs+git | 32 | 36.9MB | 102.4MB |

即重沙盒最小可用形态（Alpine+py+git）安装增量约 **53MB**（rootfs 8.2MB+45.2MB），
全家桶约 **111MB**，还没算 pip/npm 缓存与仓库本身；若打进 APK 还要再叠
APK 体积与解包时间，若运行时下载则撞 Play 下载执行代码政策（§4，侧载无碍）。
对照轻量方案：isomorphic-git UMD min 227,925 B `[本机实测]` + CodeMirror 6
按需 bundle 约百 KB 级 gzip —— **两个数量级的差距**。

proot 本体：官方静态二进制（x86_64）1,841,504 B `[本机实测]`，aarch64 同量级
`[未实测]`。Node 官方 linux-arm64 tar.xz（v22.14.0）28,636,440 B `[本机实测 HEAD]`
——单独塞 Node 也不便宜，且 glibc 二进制在 Android 上不能直跑、必须进 proot。

### 3.2 proot 执行开销（x86 本机实测，不可直接外推 arm64）

方法：本机（x86_64、共享 1.5 CPU 的 VM，噪声大）用 proot v5.5.0 静态二进制
对同一批宿主二进制做 native vs proot 对照，中位数（脚本见
`experiments/code-workbench/bench-proot-x86.py`）。绝对值被共享 CPU 严重污染
（python 冷启动 native 都测出 623ms），**只看倍率量级**；arm64 手机的
ptrace 成本、大小核调度、热节流都不同，真机数字必须另测（§8）。

| 用例 | native | proot | 倍率 |
|---|---|---|---|
| python3 启动（-c pass） | 622.8ms | 888.9ms | 1.43× |
| node 启动（-e ''） | 1698.6ms | 1132.3ms | 0.67×（噪声，不可信） |
| python3 stat×20000 | 993.6ms | 11278.9ms | **11.35×** |
| python3 open/read×5000 | 1191.8ms | 2293.9ms | 1.92× |
| python3 CPU 循环 3e6 | 2304.6ms | 1884.4ms | 0.82×（噪声；CPU 密集本应≈1×） |
| sh spawn×50（fork/exec） | 490.9ms | 1714.4ms | 3.49× |
| git status（2000 文件干净仓） | 273.4ms | 811.3ms | 2.97× |
| Alpine sh -c true（chroot vs proot -R） | 3.2ms | 9.5ms | 2.99× |

读法（与公开数据一致）：CPU 密集 ≈ 无开销；**syscall 密集（stat/open/spawn）
是重灾区**，stat 类可达一个数量级。git/npm/pip 这类文件系统密集活正好全中。
公开基准口径 `[公开数据]`：proot-distro 相对原生 UNIXbench 约低 44%；
文件系统密集负载慢 15–40% 乃至更多，口径随负载差异极大，不引用单一数字当承诺。

启动时间：proot 本身拉起 shell 约 +6ms（x86，上表末行差值）；真正的启动成本在
解释器冷启动与 rootfs 首次解包（111MB 解包在手机闪存上的耗时 `[未实测]`，
且解包后文件数以万计，杀毒/媒体扫描与备份策略都要考虑）。

### 3.3 轻量方案性能（本机实测，x86 Node，非 WebView）

2000 文件合成仓（脚本 `experiments/code-workbench/bench-isomorphic-git.mjs`）：

| 操作 | isomorphic-git | 原生 git（参照） |
|---|---|---|
| statusMatrix（全仓状态） | 497.6ms 中位数 | status 约 194–273ms |
| log depth=50 | 1.1ms | — |
| listFiles | 6.0ms | — |

读法：状态级操作在千文件量级是「可用但不快」，手机 WebView 上还要再慢
（`[未实测]`，且必须放 Worker 里跑、不能堵前台——与助理层「前台不阻塞」红线一致）。
大仓（万级文件/深历史）不承诺，UI 要明说上限并引导连主机。

## 4. Android 政策与系统限制

### 4.1 W^X 与 targetSdk（决定重沙盒能不能跑）

- Android 10+：SELinux 禁止 targetSdk ≥29 的 App `execve()` 自己数据目录里的文件
  （W^X：可写目录不可执行）`[公开数据]`。本 App targetSdk 34，**直接把 rootfs
  解到私有目录执行必然被拒**；Termux F-Droid 版靠 targetSdk 28 豁免，本 App 不能
  降 targetSdk（新系统/商店都卡，且会拖累整个助理层）。
- 两条已知绕行路径：
  1. **jniLibs `.so` 提取**：把可执行文件命名为 `lib*.so` 打进 APK，
     `extractNativeLibs/useLegacyPackaging` 提取到只读的 nativeLibraryDir 后执行，
     任意 targetSdk 合规 `[公开数据]`。代价：二进制必须随 APK 分发（体积进 APK）、
     更新要发版、rootfs 里成千上万个文件不可能全走这条——实际做法是只把 proot
     本体（及其 loader）放 jniLibs，rootfs 内的程序由 proot 的 ptrace 机制拉起，
     这正是 Termux Play 版等实现的做法。proot 在 targetSdk 34 + Android 17
     （OnePlus 16）上拉起 rootfs 程序是否全通，**`[未实测]`，是重沙盒的头号真机验证项**。
  2. **linker64 路径**：`exec("/system/bin/linker64", "/path/to/elf", ...)`，
     内核只看到执行系统 linker，Termux Play 版用 termux-exec（LD_PRELOAD 拦截
     execve）透明化 `[公开数据]`。代价：`/proc/self/exe` 撒谎要打补丁、ptrace/
     调试器边角问题、且这是未被官方祝福的口子，Google 随时可封。
- 轻量方案 A 完全不碰这条线（纯 JS 解释执行）。

### 4.2 商店政策

- Google Play：禁止下载 dex/JAR/.so 等可执行代码（解释器/VM 内代码豁免）
  `[公开数据，Play 政策原文]`。重沙盒若运行时下载 rootfs/apk 包，上 Play 必挂；
  全部打进 APK 则体积爆炸。自用侧载/F-Droid 无此约束——但产品定位若含
  公开分发，重沙盒直接出局，轻量方案无碍。国内应用商店口径 `[未核实]`，不臆测。

### 4.3 幻影进程杀手与厂商杀后台

- Android 12+ 幻影进程监控：App 派生的非组件子进程系统级上限默认 32 个，
  超限或后台高 CPU 时 SIGKILL 整组 `[公开数据]`。git/npm/pip 随便派生几十个
  子进程，长任务在后台跑必中招；Android 14+ 开发者选项有「禁用子进程限制」
  开关，但要求普通用户开开发者选项不是产品方案。
- OnePlus/ColorOS 系后台管理在 dontkillmyapp 口径属最激进档 `[公开数据]`：
  息屏冻结、自启拦截、电池优化设置可能被系统回滚。重沙盒长任务要前台服务+
  唤醒锁+引导用户改一串系统设置，体验与助理层的轻盈定位相悖。
- 轻量方案是前台交互式使用，不受这两条影响；主机委托方案的长任务跑在主机上，
  同样不受影响。这又是双层分工的论据。

### 4.4 其它系统面（记录，未实测）

- 16KB 页大小：新设备/新系统推进中，预编译 aarch64 二进制需确认对齐兼容，
  Alpine/Termux 包的完成度 `[未核实]`。
- 存储：仓库与 rootfs 必须放 App 私有内部存储（SAF/共享存储对 git 的
  权限与性能都不可用 `[公开数据]`）；与 M8 安全边界（Keystore、备份排除）要对齐，
  `allowBackup` 现状问题在后端契约里已有账，M9 不得扩大暴露面。
- 网络：沙盒内 DNS/证书（Alpine ca-certificates）要自备；HTTPS git 凭据
  （token）存储走 Keystore，不进 rootfs 明文。

## 5. 许可证

| 组件 | 许可证 | 对本产品的影响 |
|---|---|---|
| proot | GPL-2.0 | 以独立进程方式调用、随 App 分发二进制时需提供对应源码/声明；与 App 代码不链接则传染面可控，但分发义务实打实 |
| Termux App / termux-exec | GPL-3.0 / Apache-2.0 | 借 App 代码即 GPL-3.0 传染；只借思路/用 Apache 的 exec 垫片相对干净 |
| Alpine 包 | 各包自有（python PSF-2.0、nodejs MIT、git GPL-2.0-only 等，见 §3.1 闭包抽查） | 随包分发要带许可证清单；git 等 GPL 包同 proot 的分发义务 |
| Debian 包 | 各包自有，GPL 系占比更高 | 同上，清单更长 |
| isomorphic-git / lightning-fs | MIT | 无负担 |
| JGit | EDL-1.0（BSD 风格） | 无负担 |
| CodeMirror 6 / Monaco | MIT | 无负担 |
| Pyodide | MPL-2.0 | 文件级 copyleft，可控 |

轻量方案许可证面全是 MIT 级；重沙盒要维护一份随版本滚动的第三方许可证清单
与 GPL 源码提供路径，是持续成本而非一次性成本。

## 6. M9 code-workbench 契约草案（未冻结，P4 排期时再走契约流程）

定位：轻量优先，执行能力是可选能力位（默认关、主机委托优先、本地沙盒仅预留）。
与现有模块关系：文件层独立于 M1 记忆存储；凭据走 M8；错误码进 errors.js
（新增 `workbench/*` 段，须协调者批）；前端组件暂记 C15（编辑器）+ 文件/Git 面板，
遵守双主题 token 与「无真数据源不造假卡」红线。

```ts
// 能力探测：UI 按能力位显隐，禁止假入口
interface WorkbenchCaps {
  browse: true; edit: true; gitStatus: true;
  gitCloneHttps: boolean; gitPush: boolean;
  execLocal: boolean;      // 本地沙盒执行，默认 false（重沙盒未产品化）
  execHost: boolean;       // 已连 super-agent 主机时 true（正解路径）
}

// 文件面（路径一律相对 workspace 根，禁止逃逸；二进制/大文件只读预览或拒绝）
listDir(path): Promise<Entry[]>            // {name, kind, size, mtime}
readFile(path, {maxBytes}): Promise<{text, truncated, encoding}>
writeFile(path, text, {expectedMtime}): Promise<{mtime}>  // 乐观并发，冲突显式报错
// Git 面（isomorphic-git 实现；大仓上限明说，超限引导连主机）
gitStatus(repo): Promise<{branch, ahead, behind, changes: Change[]}>
gitDiff(repo, path?): Promise<string>      // unified diff，截断上限明说
gitLog(repo, {depth}): Promise<Commit[]>
gitClone(url, {depth, tokenRef}): Promise<RepoRef>   // 仅 HTTPS，token 只传引用不传明文
gitCommit(repo, message): Promise<{oid}>
gitPush(repo, {tokenRef}): Promise<void>
// 执行面（仅 execHost/execLocal 为 true 时存在；日志流可取消、可截断、必带退出码）
exec(cmd, {cwd, timeoutMs, onLog}): Promise<{exitCode, truncated}>
// 错误：workbench/path-escape | too-large | conflict | git-auth | git-network |
//       repo-too-large | exec-unavailable | exec-timeout（分类显式，禁止静默空结果）
```

红线：① 执行入口在能力位为 false 时 UI 不出现，不做「点了才说没做」；
② token 明文不进 JS 层日志与仓库目录；③ Git/文件操作跑 Worker，不堵前台聊天；
④ 小改保存必须有冲突检测（主机同步/外部修改时不静默覆盖）。

## 7. 风险与投入深度（三档）

工作量为粗估（agent 并行口径，含真机验收；不含双评审 9.5 爬分轮次，
若 M9 也要进 9.5 合同另加）。**三档都不该在 P0 主线未收尾时启动。**

| 档 | 内容 | 工作量粗估 | 主要风险 |
|---|---|---|---|
| 原型 | CM6 查看/小改 + iso-git status/diff/log，本地目录仓，Worker 化 | 约 3–5 天 | WebView 大文件/大仓性能；文件层与安全边界对齐 |
| 可用（P4 目标档） | + HTTPS clone/commit/push、冲突检测、双主题打磨、真机验收、能力位与主机委托入口打通 | 约 2–3 周 | token 凭据流、push 失败恢复、大仓上限体验、与 M7 同步的边界 |
| 产品（重沙盒，不推荐） | proot+Alpine 打包/下载、jniLibs 执行路径、包管理与更新、终端 UI、前台服务保活、许可证清单、长期兼容维护 | 首版约 6–10 周，之后持续维护（包安全更新、Android 大版本适配、厂商杀后台适配） | W^X 口子被封、幻影进程杀长任务、musl 轮子兼容、体积与分发政策、维护面与助理定位长期冲突 |

风险总账：轻量档风险都在工程面、可测可控；重沙盒的风险大半在平台政策与
厂商行为面，**不在我们控制内**，且每项都要真机长期验证。这也是不推荐的核心理由，
不只是体积。

## 8. 未实测清单与真机验证项（协调者协调设备后执行）

本文未占用用户手机。以下全部 `[未实测]`，不得当结论引用：

1. OnePlus 16（Android 17，targetSdk 34）上 proot（jniLibs 路径）拉起 Alpine
   python3/node/git 是否全通、冷启动与 git status 真机耗时、解包 53–111MB 耗时。
2. 幻影进程上限在 ColorOS 上的实际行为（npm/pip 派生进程数、息屏后存活）。
3. isomorphic-git + CodeMirror 6 在真机 WebView 的 status/编辑流畅度与内存。
4. 16KB 页大小对 Alpine aarch64 包的影响。
5. 国内应用商店对下载执行代码/终端类功能的审核口径。

若将来重开重沙盒决策，先用一台非主力机或协调窗口跑完 1–2 再谈投入；
轻量档立项时只需补 3。

## 9. 来源

- 本机实测：Alpine v3.21 minirootfs/APKINDEX（dl-cdn.alpinelinux.org）、
  proot v5.5.0 静态二进制（github.com/proot-me/proot）、npm registry 元数据、
  Maven Central HEAD、Node.js dist HEAD、termux-app release 元数据、
  Debian bookworm Packages 索引；bench 脚本在 `experiments/code-workbench/`。
- W^X / targetSdk / jniLibs / linker64：
  https://github.com/agnostic-apollo/Android-Docs/blob/master/site/pages/en/projects/docs/apps/processes/app-data-file-execute-restrictions.md
  ；Termux 与 Android 10：
  https://github.com/termux/termux-packages/wiki/Termux-and-Android-10/3e8102ecd05c4954d67971ff2b508f32900265f7
- Play 下载执行代码政策：https://support.google.com/googleplay/android-developer/answer/16559646?hl=en-GB
- 幻影进程杀手：Termux issue #2366 及社区汇总（Android 12+ 上限 32、14+ 开发者选项开关）。
- OnePlus 杀后台：https://dontkillmyapp.com/oneplus
- proot 开销公开口径：proot-distro/termux-packages 社区基准（UNIXbench 约 -44%，
  负载相关性极大，仅作量级参照）。
- 编辑器选型：Replit 移动 IDE 选型文（Monaco 移动端不支持、体积对比）
  https://github.com/replit/blog/blob/HEAD/posts/codemirror.md
- isomorphic-git 限制（大仓 packfile/checkout、无 SSH/LFS/submodule）：项目文档与社区对比汇总。
