# scripts

- `build.mjs` — 构建 dist：CSS 合并 minify 为 `bundle.<hash>.css`、JS 用已声明
  typescript 去注释（不做变量改名 minify，日志按字节全量报含 modules）；
  全部 JS 模块（含入口与 vendor ort 入口）改名为 `name.<整图指纹>.js`，
  产物内 import/动态 import/REGISTRY 路径同步改写，坏 import/裸
  specifier 在删 dist 前显式失败（R6 假绿清零）。
- `import-graph.mjs` — import 图单口径：specifier 提取/解析/改名/还原/
  整图指纹算法，build 与 smoke 共用不漂移。
- `smoke.mjs` — 冒烟守门：永远先 build（`SA_SMOKE_NO_BUILD` 已删，设了
  直接红）、组件/CSS 引用顺序、热区审计、dist 全模块改名对账 +
  import 目标逐条存在性 + 整图指纹现算。
- `audit-tap-targets.mjs` — 热区静态审计：基类 + 后代/修饰/@media/
  @supports/@layer/@container/width/max 封顶/scale/zoom/matrix/
  元素/属性/通配/:where 全审，calc/min/max/clamp/pt/vh 求值，
  `--tap` 只认精确名，allowlist 与 markup 跨行对账（注释不算伴随）。
- `tap-render-check.mjs` — 真渲染热区量测：Chromium 390x844 逐屏量
  可见可点元素 rect，<44px 即红（静态审计的级联兜底，进 e2e-gate）。
- `e2e-gate.mjs` — E2E 常规门禁（在 `npm test` 链内）：build + 真 Chromium
  跑 `tests/integration-e2e.mjs` + 热区量测，截图隔离到 `/tmp/sa-e2e-shots`。
  条件：需本机 Chromium（`CHROME` 环境变量可指定；缺省找 puppeteer
  chrome-headless-shell 或 `/opt/meta-chromium/chrome`）；找不到门禁
  直接红，确需跳过显式 `SA_E2E_ALLOW_SKIP=1` 明说未验。手动跑仓内
  截图版：`npm run build && npm run test:e2e`（覆写
  `report/integration-20261221`）。
- `verify-apk.mjs` — APK 证书指纹对账：`node scripts/verify-apk.mjs [apk]`
  用 apksigner 核证书 SHA-256 恒为固定值 `1089c560…`，不符 exit 非零；
  apksigner 查找 `$APKSIGNER` → PATH → `$ANDROID_HOME/build-tools` →
  `~/workspace/toolchain/android-sdk/build-tools`，找不到明说 SKIP 未验。
- `dev.mjs` / `test-*.mjs` / `embedding-*.mjs|py` — 开发与专项验证。
