# 男手指针落地装机真机验（2026-12-25）

用户看设计稿 v4 点头「可以的」，男手指针落地：

- 素材：`assets/hand-male-cursor.webp`（130×256，12,510B，透明底），
  替换旧 SVG 手（HAND_SVG 删除）；舞台手 + 底部手势盘手同素材。
- 尺寸：宽 40px（高 79px），按下 scale .85 缩到约 34px；
  食指尖触点对齐 `transform-origin:36.2% 4.9%`；
  动作姿态变体（揉转腕/捏收小/亲/拍倾斜），抱=双手镜像。
- 顺带修候选 UI 三挂：热区审计 36/34px→44px、滚动条三件套补
  `-ms-overflow-style`、私有 keyframes `touch-dial-sway` 迁
  `src/styles/motion.css`；台词气泡上移不被 dock 遮。
- 测试：定向 touch/wardrobe/dom 26/26；全量 `npm test`
  **1555/1555 PASS**（含 smoke/e2e-gate/verify-apk，TMPDIR 避 /tmp 满）。
- 包：v1.6.5/code71，51,292,290B，
  sha256 `a8f9e48707e18e3f3165e9734b5517c9854601686b768f703386471b18793c68`，
  公司机 certutil 一致。
- 真机：OnePlus 16 公司 USB 覆盖装 Success 保数据
  （firstInstallTime 2026-12-21 不变，versionName 1.6.5/code71）。
  手机锁屏，CDP 驱动 WebView 进 #/touch 验：手图
  `assets/hand-male-cursor.webp` natural 130×256 complete，
  pointerdown 后 is-visible+is-pressing、动作「摸」，
  截图 `device-touch-165.jpg` 目视男手小而精、不遮人物、
  气泡完整。未看聊天记录、未触发反应台词（pointercancel 收尾）。
- 残差：未发 Release（等冲 9 线合并统一 bump）；八动作同手变体，
  真姿态差异可逐动作换素材；其它七形象部位未逐张校准（既有）。
