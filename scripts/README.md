# scripts

- `build.mjs` — 构建 dist：CSS 合并 minify 为 `bundle.<hash>.css`、JS 用已声明
  typescript 去注释（不做变量改名 minify，日志按字节全量报含 modules）；
  全部 JS 模块（含入口与 vendor ort 入口）改名为 `name.<整图指纹>.js`，
  产物内 import/动态 import/REGISTRY 路径同步改写，坏 import/裸
  specifier 在删 dist 前显式失败（R6 假绿清零）。R7 残口收口：
  REGISTRY 路径样字符串拼错、动态 import 拼接/变量/模板（唯一例外
  assembly REGISTRY 模板）同样显式失败，不静默丢边。可选段：
  `SA_BUILD_VERIFY_APK=1` 时 build 后以 `--require` 串验 APK 证书，
  验不过 build 红（web build 不产 APK，默认关；交付默认链验签
  在 `npm test` 末环，见下 verify-apk 条）。
- `import-graph.mjs` — import 图单口径：specifier 提取/解析/改名/还原/
  整图指纹算法，build 与 smoke 共用不漂移。路径样字符串（带 `/`、
  `.js/.mjs` 结尾）逐条对账存在性，拼错即 `bad-registry` 错误；
  裸文件名（无 `/`）不对账（口径下限）。动态 import 非字面量即
  `bad-dynamic` 错误，唯一例外 `app/assembly.js` 的 REGISTRY 模板
  `import(\`../${reg.file}...\`)`（目标由 registry 字符串对账）。
- `smoke.mjs` — 冒烟守门：永远先 build（`SA_SMOKE_NO_BUILD` 已删，设了
  直接红）、组件/CSS 引用顺序、热区审计、dist 全模块改名对账 +
  import 目标逐条存在性 + 整图指纹现算 + 模块可达性对账（整行删
  registry 条目使模块变孤儿即红，边数静默减少不放行）。
- `audit-tap-targets.mjs` — 热区静态审计：基类 + 后代/修饰/@media/
  @supports/@layer/@container/width/max 封顶/逻辑尺寸
  （block/inline-size）/flex 主轴封顶/clip-path inset 裁剪（非
  inset 形态不可证）/scale（含 var/calc，未知 var 不可证）/zoom/
  matrix/嵌套 CSS/元素/属性/通配/:where 全审，calc/min/max/
  clamp/pt/vh 求值，`--tap` 只认精确名，自定义属性只认全局
  （:root/html/body/*/:host）+本规则定义（无关选择器同名定义不
  洗白，祖先继承 var 不可证），allowlist 与 markup 跨行对账
  （注释不算伴随、`<a href>` 模板、button 变量/创建链
  classList 后补类；跨函数传入元素后补类不在对账内）。
- `tap-render-check.mjs` — 真渲染热区量测：Chromium 390x844 逐屏量
  可见可点元素 rect（含 clip-path inset 扣减），<44px 即红
  （静态审计的级联兜底，进 e2e-gate）。
- `e2e-gate.mjs` — **E2E 唯一门禁**（在 `npm test` 链末环，合并/达标
  判定看这条）：自带 build（不吃陈旧 dist）+ 真 Chromium 跑
  `tests/integration-e2e.mjs` 15 步（含私密冷启动步：私密落盘→reload→
  进 settings 明说暂停+发现/双测试连接 mock 账本零外发）+ 真渲染
  热区量测，截图隔离到 `/tmp/sa-e2e-shots`（`SA_E2E_OUT`），不覆写
  仓内截图。
  条件：需本机 Chromium（`CHROME` 环境变量可指定；缺省找 puppeteer
  chrome-headless-shell 或 `/opt/meta-chromium/chrome`）；找不到门禁
  直接红，确需跳过显式 `SA_E2E_ALLOW_SKIP=1` 明说未验（跳过≠验过）。
- `npm run test:e2e`（package.json）— **不是门禁、不是第二套 E2E**：
  手动单跑入口，直跑同一份 `tests/integration-e2e.mjs`，保留理由只有
  两个：单独调试 E2E 步、刷新仓内验收截图。它与门禁的差异明说：
  ①不自带 build（须先 `npm run build`，dist 缺失直接报错退出，吃
  陈旧 dist 也不拦）；②不跑真渲染热区量测；③截图默认覆写仓内
  `report/integration-20261221/`（门禁隔离到 /tmp）；④不在 `npm test`
  链内。**单跑绿 ≠ 门禁绿**（少 build 新鲜度+热区两环），汇报/合并
  不许拿 `test:e2e` 单跑结果冒充 E2E 门禁通过；要门禁口径跑
  `npm test`（或单独 `node scripts/e2e-gate.mjs`）。
- `verify-apk.mjs` — APK 证书指纹对账：`node scripts/verify-apk.mjs [apk]`
  用 apksigner 核证书 SHA-256 恒为固定值 `1089c560…`，不符 exit 非零；
  apksigner 查找 `$APKSIGNER` → PATH → `$ANDROID_HOME/build-tools` →
  `~/workspace/toolchain/android-sdk/build-tools`，找不到明说 SKIP 未验
  （standalone 口径，exit 0）。**默认链口径（E4）**：`npm test` 链
  末环已串 `node scripts/verify-apk.mjs --require`（非 opt-in），
  缺 APK/无 apksigner/指纹漂移一律链红明说，不 SKIP 假绿；验的
  是仓根现存 APK 证书，不证明资产新鲜。单跑 `npm run verify:apk`
  同 `--require` 口径。纯 web 开发只跑单测段时明说未验 APK，
  交付判定看 `npm test` 全链。
- `keystore-backup.mjs` / `keystore-restore.mjs` — debug keystore
  仓外加密备份与恢复/演练（E4）：备份包在
  `~/workspace/user/super-agent-mobile-keystore-backup/`（gpg 对称
  AES256），随机口令不落盘明文、不打印，只存 X25519 包裹件
  （包裹私钥 `~/.ssh/sa-mobile-backup-wrap.key` 600）；恢复默认
  演练不落盘，keytool 核证书指纹 `1089c560…` 一致才 PASS，
  `--out <path>` 真恢复（默认拒绝覆盖）。登记与残差见
  `docs/apk-build.md`「keystore 备份登记表」。
- `dev.mjs` / `test-*.mjs` / `embedding-*.mjs|py` — 开发与专项验证。
