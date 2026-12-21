# R16a 攻坚线 1 量测记录（滚动条 + 组件细账）

基线 ecd361c，未 commit、未碰真机。真渲染：chrome-headless-shell
160，390×844@2x，**未加 --hide-scrollbars**（不遮丑），dist 为
本线 build 产物。截图 `shots/{xiaotao,nova}-{home,chat,memory,
tasks,me,secretary,connect}.png` + `{theme}-home-interact.png`。

## 量测结果（双主题七屏）

- overflowX：14/14 屏 = 0（document + body 双口径）。
- 滚动容器 gutter（offsetWidth−clientWidth−边框）：main/modeBar/
  home chips/chat scroll/mem chips/model list 全部 0 —— 无滚动条占位。
- 边缘渐隐：除 chat（内层自滚、不绑）外六屏 main 均
  data-fade=end + mask 生效；home chips fade=end（可滚 114px）。
- 交互：chips 滚到尾 fade end→start、末 chip 全可见；home main
  滚到底 fade end→start、home-foot 可达（bottom ≤ main bottom）。
- switch knob（me 屏真点）：关 leftGap 4.8px / 开 rightGap 4.8px
  对称，knob 24px、轨 56px，transform 位移落点正确。
- 量测中抓到并已修：非首屏 main 渐隐态 stale（内容异步装配、
  容器尺寸不变 RO 不触发）→ bindScrollFade 加 MutationObserver
  childList 对账 + 摘除清理，复测六屏全 end。

## 残差（明说）

- Nova 首页 main scrollWidth 比 clientWidth 宽 7px（hero 装饰
  溢出，overflow-x:hidden 罩住，document overflowX=0，视觉无
  横滚）——存量，未在本线动 hero。
- 真机手感账未验：键盘顶起实际高度/安全区、动画帧率、WebView
  overlay 滚动条是否真被 CSS 闸住，都要真机/模拟器新包证据，
  本线只到代码面 + Web 真渲染。
- model list / mem chips 渐隐在空数据态量测为不可滚（fade=''），
  有数据长列表态靠 bindScrollFade 同机制 + 单测状态机覆盖，
  未造假数据截图。

## 集成记录（R16 攻坚波收口，2026-12-21）

本线改动已随四线集成 commit 入仓（本目录量测+截图一并入仓）；
集成线全量 `npm test` 813/813 + smoke PASS + E2E gate 15 步 PASS
+ 末环 `verify:apk --require` PASS，cap sync 重打当前包
`bfc79ca9…` 25,910,486 B / versionCode 22。真机手感账仍未验
（见上残差），待 R16 复评、分数仍 R15 账。
