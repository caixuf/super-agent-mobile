# 公开仓 v1.3.0 干净快照清单（2026-12-22）

> 目标仓：github.com/caixuf/super-agent-mobile（公开，已有 v1.0.1/v1.1.0）。
> 本机无 GitHub 凭证（`gh auth status` 未登录，实测），发版走公司 WSL
> 的 gh；本清单为快照口径，执行者在公司 WSL 按此导出/核对后推送。

## 包含（快照内容）

- `README.md`（真机截图上墙版）+ `docs/assets/readme/*.jpg`（4 张真机图）
- `src/`、`assets/`、`android/`（原生源码，不含构建产物）
- `tests/`、`scripts/`、`package.json`、`package-lock.json`、
  `capacitor.config.ts`、`.gitignore`
- `docs/` 用户/开发者文档（apk-build、design-principles、
  connect-contract 等）
- `THIRD_PARTY_NOTICES.md`、`RELEASE_NOTES.md`（v1.3.0）

## 排除（不进公开快照）

- `report/` 全部（内部评审账、真机证据、截图原图，约 86 MB）
- `device-verify-20261221/`（真机验证原始件，约 7.4 MB）
- `docs/internal-ledger-20261222.md`（旧 README 内部账）
- `docs/readme-outline.md`（内部大纲，可选排除）
- `*.apk`、`dist/`、`node_modules/`、`models/`、keystore（.gitignore 已覆盖）

## 推送前核对

- [ ] 密钥扫描：`git grep -E "sk-[A-Za-z0-9]{20,}|ghp_|github_pat_|PRIVATE KEY"`
      本轮已扫，仅测试假 key（`sk-abc…` 序列）与安全模块模式串，无真凭证。
- [ ] 许可证：仓内无 LICENSE，README 已明说待定，不凭空声明；
      定版前由用户拍板是否补 LICENSE。
- [ ] APK 附件：`super-agent-mobile-v1.3.0.apk`
      48,134,029 B，sha256
      `0a18abf9659703e546d070260bd2e95c4e941a172da6f751e1fbeae4655c43ca`，
      versionCode 40 / versionName 1.3.0，debug 签名证书
      `1089c560…`（verify-apk PASS）。同证书覆盖安装保数据；
      注意手机上若装过更高 versionCode 的包需 `install -r -d` 降级装。
- [ ] Release notes 用 `RELEASE_NOTES.md`（v1.3.0 草稿已备）。
- [ ] 推送后下载回验 APK sha256 与上表一致（沿 v1.0.1 口径）。

## 卡点（本轮未发出）

1. 本机无 GitHub 凭证；公司 WSL gh 通路需父级协调执行（快照+APK 传输）。
2. 本地 main 合并未落地：main 工作区有并行线未提交改动（connect/memory
   等 12 文件），为避免踩线未强合；集成线 HEAD 即快照源，合并提交备好后
   由父级在 main 工作区干净时落地，再以 main 为准导出快照复核一遍。
