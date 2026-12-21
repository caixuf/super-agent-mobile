# super-agent-mobile

super-agent 的独立移动端仓，与主仓解耦：只通过后端 HTTP API 复用能力，不 import 主仓代码。

## 选型结论

**Capacitor（Android 先行）+ Vite/TypeScript Web 前端。** Tauri 2 继续做桌面端，不拿 Tauri Mobile 做移动端。理由见 [docs/selection.md](docs/selection.md)。

## 主题

- **美女助理（默认）**：小桃，粉白 #FF6B9D / #FFB3C6 / #FFD6E0，圆角柔美，图文结合。按 2026-12-21 设计稿还原。
- **深空 Nova**：深空靛蓝 #070D22 / #1A214E / #6C5CE7，天体形象。右上角一键切换。

## 跑起来

```bash
npm run build      # 零依赖构建：src/ + assets/ -> dist/
npm run dev        # 本地预览 http://127.0.0.1:5173
npm test           # 冒烟检查
```

## 打 Android 包（需本机 Android SDK）

```bash
npm i @capacitor/core @capacitor/cli @capacitor/android
npx cap add android
npm run build && npx cap sync android
npx cap open android   # Android Studio 出 APK/AAB
```

## 后端 API

见 [docs/api-contract.md](docs/api-contract.md)。未配置后端地址时走本地演示回复并明确标注「演示」，不冒充真后端。
