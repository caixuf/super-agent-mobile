# 2.5D 活形象引擎进小桃互动页（2026-12-25）

结论：引擎已落地互动页并提交 main。只替换/增强人物渲染层；14 热区、男手 40px、
动作兼容表、大模型台词禁模板、换装/场景/道具、停常驻全部保留衔接。
3D 入口保持禁用 `AVATAR3D_ENABLED=false` 未动。未 bump 版本、未打包 APK、
未装机、未发 Release（主线统一 v1.6.8/code74）。

## 资产现状（明说）
- `assets/avatar25d/tangtang/` 资产在落地时**尚未生成**（目录不存在）。
- 引擎按契约路径接入并运行时探测：`view-{front,front-left45,left90,back-left135,back,back-right225,right90,front-right315}.webp`、`expr-{calm,smile,shy,love}.webp`。
- 缺失时优雅回落单图 2.5D（现有 hero 图五层视差），界面左上胶囊明说
  「单图2.5D · 多视角资产未到」；环绕到无资产视角时方位胶囊明说
  「资产未到，单图模拟」，不冒充真转身。
- 其它七形象无多视角资产：走单图 2.5D，胶囊明说「无多视角资产」。
- 换装/场景/道具生成图与默认装扮姿势不同：单图 2.5D，胶囊明说
  「当前装扮无多视角」；切回 daily 默认装扮自动恢复多视角探测。
- 资产线把 webp 放进契约路径后无需改代码：探测命中即真换视角/真换脸，
  胶囊自动变「2.5D 活形象 · N/8 视角 · 真表情N/4」。

## 实现
- `src/modules/avatar25d.js`（纯函数）：八视角表、五层深度系数 4/8/14/18/22、
  方位归一/吸附、拖动换算（1.6px/°）、手势消歧、层位移、视线姿态、
  害羞躲闪、表情映射、脸红浓度、形变回弹弹簧、呼吸、fps 计数器。
- `src/components/avatar25d.js`（渲染引擎）：五层同图羽化蒙版分层
  （背景模糊/身体/裙摆下带/头发上带/脸部椭圆），rAF lerp 平滑、
  transform-only 合成；呼吸 4.6s、歪头 ±3°、凑近缩放、头发/裙摆滞后摆动、
  视线跟随指针、自主微动作（歪头/凑近/小跳）接入现有 idle 调度。
- 点按即时反馈：按下轻形变，命中同帧形变回弹（squash 弹簧）+ 脸红 +
  表情 + 现有涟漪/爱心，<100ms；台词仍走 line-gen 大模型，模板不冒充。
- 表情交叉淡化 360ms：expr 资产在时真换脸（正面视角），不在时
  形变+腮红模拟且胶囊明说「表情模拟」；2.6s 后回平静。
- 拖动环绕：水平主导拖动 ≥72px 进入环绕（与点按/按住/短抚过消歧，
  短抚过 >36px 口径不变），实时切八视角交叉淡化 360ms + 方位角报数胶囊，
  松手吸附 45° 整点；环绕不触发部位动作/台词。背面视角自动收起腮红/表情层。
- reduced-motion：静帧（无 rAF 循环/呼吸/视差/形变），换视角/表情瞬时切换。
- 性能：rAF 仅互动页可见时跑，页面隐藏/切 3D 自动停；帧率钩子
  `window.__saAvatar25dFps()` 返回 {fps, worstFps, azimuth, view, mode, assets}，
  `localStorage.sa_touch_fps='1'` 开 fps 胶囊真机实测 60fps 目标。
  本机无 OnePlus 16 真机数据，不冒充已达 60fps，待主线装机实测。

## 验证
- 新增 `tests/avatar25d.test.mjs` 9 项：资产契约、五层深度、方位吸附、
  手势消歧、表情/脸红、形变/呼吸、fps 钩子、360ms/reduced-motion/明说回落、
  3D 禁用与台词禁模板不回退。
- 定向：avatar25d + touch-interact + touch-ui + avatar3d 共 24 项全绿。
- DOM 真挂载模拟（dom-shim）：五层同图、标签明说资产未到、点脸颊出
  smile+腮红 0.35+心动值、横拖 144px 转到 90° 左侧且 generateLine 只被
  点按触发 1 次（环绕不烧台词）、destroy 后 fps 钩子清除。
- `npm run build` 成功，新模块进 dist 指纹图。
- 全量 `npm test` exit=0：1576 项全过 + smoke PASS + e2e-gate PASS + verify-apk PASS。
  （首跑 smoke 红在既有孤儿模块 avatar3d-skeleton 无人 import，已把 53 骨骨架
  真接进 avatar3d-engine 暴露 clampPose，3D 入口仍禁用；组件 CSS 按 smoke
  契约拆为 avatar25d.css 并在 index.html 静态引用。）

## 未验/残差
- 真机手感与 60fps 未验（未装机，主线统一版本后实测）。
- 多视角/真表情资产未到，真换脸/真转身路径只有代码+探测逻辑，未真图验证。
- 五层蒙版为同图羽化模拟分层（非语义分件），大幅形变边缘可能露馅，
  形变幅度已克制；真分件管线见设计稿（rembg/SAM/Depth Anything）。
