# scripts

- `build.mjs` — 构建 dist：CSS 合并 minify 为 `bundle.<hash>.css`、JS 用已声明
  typescript 去注释（不做变量改名 minify，日志按字节全量报含 modules）、
  入口 `app.<hash>.js` 内容指纹。
- `smoke.mjs` — 冒烟守门：组件/CSS 引用顺序、热区审计、dist 全量 JS
  （含 modules）与 bundle/app hash 一致性。
- `audit-tap-targets.mjs` — 热区审计：基类 + 后代/修饰/@media/width 全审，
  可点规则热区须 ≥44px。
- `e2e-gate.mjs` — E2E 常规门禁（在 `npm test` 链内）：build + 真 Chromium
  跑 `tests/integration-e2e.mjs`，截图隔离到 `/tmp/sa-e2e-shots`。
  条件：需本机 Chromium（`CHROME` 环境变量可指定；缺省找 puppeteer
  chrome-headless-shell 或 `/opt/meta-chromium/chrome`）；找不到时明说
  SKIP 并以 0 退出，不假装真渲染过。手动跑仓内截图版：
  `npm run build && npm run test:e2e`（覆写 `report/integration-20261221`）。
- `dev.mjs` / `test-*.mjs` / `embedding-*.mjs|py` — 开发与专项验证。
