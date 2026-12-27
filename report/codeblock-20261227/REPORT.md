# 小桃代码块渲染修复报告（2026-12-27）

基线：main `00e5269`，手机 v1.6.27。结论：围栏代码块已从「原样留字」升级为独立容器 + 语言标签 + 复制钮 + 横向滚动，定向测试与真 Chromium 量测/截图证据齐；真机未装机验证（原因见末节，明说不冒充）。

## 根因

- 富文本单源是 `src/components/primitives.js` 的 `renderInlineMd`（唯一调用方 `message-bubble.js` 助理气泡）。它只认 `**bold**` / `*italic*` / 行内 `` `code` ``；R15 时 ``` 围栏被设计成整段转义原样留字（注释明说「不冒充代码块样式」），所以没有容器、等宽块、横滚、复制、语言标签，围栏字面直接显示在气泡里。
- 气泡 CSS `.message-bubble__body { overflow-wrap: anywhere }` + `.message-bubble__text { white-space: pre-wrap }` 会把长代码行硬折改义。
- 全仓无 markdown 库依赖（package.json 无 marked 等），不引新依赖，在单源内扩展。

## 修复

| 文件 | 改动 |
|---|---|
| `src/components/primitives.js` | 行首 ``` / ~~~ 围栏解析为代码块段：首行 info 串取语言 token（白名单 `[A-Za-z0-9+#._-]{1,24}`，非法/缺省回落 `code`，info 其余部分不进 DOM 防注入）；闭合围栏须同标记独占一行，代码内非独占行 ``` 不提前闭合；未闭合（流式半截）也成块、内容到文末；句中提及围栏不当块（R15 口径不回归）；代码 `esc()` 后进 `<code>`，`**`/标签不解析不改义；产出 `.md-codeblock`（head：语言标签 + `data-code-copy` 复制钮；`pre[tabindex=0] > code`）；紧邻换行吃掉不叠空行 |
| `src/components/message-bubble.js` | 剪贴板抽单份 `copyText`（整条复制与代码复制共用，clipboard API + execCommand 降级，失败明说）；`textSpan` 事件委托 `[data-code-copy]`，只复制该块代码原文（textContent 还原转义），不走 `onCopy` 整条语义，反馈「已复制/复制失败」1.6s 复位；渲染后给每个 `pre` 绑 `bindScrollFade(pre,'x')` 边缘渐隐；代码区 pointerdown 不触发长按显现 meta（横滚/选字/点复制不误触） |
| `src/components/message-bubble.css` | `.md-codeblock` 独立容器（max-width:100% + min-width:0 + overflow:hidden，token 配色无硬编码）；head 语言标签等宽小字 + 复制钮热区 `min-width/min-height: var(--tap,44px)`；`pre` 横滚（overflow-x:auto、white-space:pre、overflow-wrap:normal 覆盖气泡硬折、overscroll-behavior-x:contain、滚动条三引擎隐藏本地三件套 R16 口径）；`code` 等宽字体栈；气泡本体补 min-width:0/max-width:100% 防撑破 |

用户气泡与错误态仍走 textContent 原样，不解析围栏（不回归）。

## 测试

- 新增定向 `tests/codeblock.test.mjs`（7 例）：容器/标签/复制钮/pre 结构、无语言与非法语言回落 + info 注入不进 DOM、代码转义不改义、300 字符长行原样 + 多块共存 + 围栏外富文本、流式半截/单行闭合/句中提及/代码内围栏字面、气泡集成复制只复制该块原文并反馈 + 用户气泡不解析、CSS 契约（横滚/等宽/不撑破/44px 热区）。
- 更新 `tests/dom-r15.test.mjs` 围栏用例口径（旧断言「围栏字面原样」改为真代码块断言，围栏内不解析的原意保留）。
- 首轮全量抓出 1 红：R16 滚动条三件套闸要求新 overflow 容器本地钉隐藏规则——已补齐并绑边缘渐隐，定向复绿。
- 全量 `npm test` EXIT=0：1631/1631 tests 过，smoke 过，e2e-gate PASS（17 步真渲染 + 七屏热区 ≥44px 量测），verify-apk PASS。

## 真 Chromium 证据（390px 手机宽）

探针页 `probe.html`（真实 tokens/base/primitives/message-bubble CSS + esbuild 打包真实 `mountMessageBubble`，非手写 mock DOM），chrome-headless-shell 量测：

```json
{"viewport":390,"bubbleRight":326,"bubbleWidth":264,"preClientWidth":238,"preScrollWidth":972,"preOverflowX":"auto","codeFont":"ui-monospace, SFMono-Regular, Menlo, Consolas, monospace","codeWhiteSpace":"pre","lang":"cpp","langFallback":"code","copyBtnH":43,"copyBtnW":71,"copiedOk":true,"copyLabel":"已复制","docScrollWidth":390}
```

读法：页面宽 390 无横向溢出（docScrollWidth=390），气泡右缘 326 不出屏；代码长行 scrollWidth 972 > clientWidth 238，只在块内横滚；语言标签 cpp / 无语言回落 code；点复制钮真写入剪贴板桩且标签变「已复制」。copyBtnH 量测 43 为入场动画缩放期读数，CSS 契约 min-height 44px 由定向测试钉死。

截图：`codeblock-probe.png`（同探针页，关入场动画重拍；长行右缘渐隐提示可横滚）。

![代码块探针截图](codeblock-probe.png)

## 真机验证状态（未做，明说）

本机无 adb；家里无线 adb 装机需出新包并占用手机屏幕，用户当前正在用手机聊天，时机不合适且任务明令不抢屏、不看聊天记录。故本轮**未装机、未真机验**，手机仍 v1.6.27（旧渲染）。待用户方便时出包装机后，在小桃里发一条带 ```cpp 长行代码的回复即可验收：容器/标签/横滚/复制四项。代码已合 main，下次发版自动带上。
