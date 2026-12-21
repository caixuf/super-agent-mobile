# super-agent-mobile

**独立 App**（用户 2026-12-21 拍板）：装上就能用，不依赖家里/公司主机在线。
瘦客户端方案已作废。完整方案见 `../super-agent-mobile-memory-design/TECH-SOLUTION.md`（v2）。

## 架构

- **记忆引擎内置手机**：本地落盘 + 关键词/向量混合召回 + 治理（候选审批/纠正/忘掉/墓碑），
  数据不出手机。当前存储适配层为 WebView localStorage，接口不变可换 SQLite 插件。
- **Embedding 本地**：默认字 n-gram 哈希嵌入零模型离线可用；ONNX 小模型
  （bge-small-zh int8 候选）经 `window.__saEmbed` 注入升级，选型实测见 docs/embedding-selection.md。
  bge-m3（2.3GB）留在主机，不上手机。
- **LLM 走 BYOK**：用户自己的模型 API（OpenAI 兼容），聊天流式 + 记忆抽取；
  发给模型的只有当次对话与召回片段，记忆库本体永不上传。未填 key 明说，记/查记忆照常。
- **主机可选增强**：同步/重活外包走 src/api.js（端点已一手核实），不连主机全功能独立。
- **壳**：Capacitor 6 Android 先行，双主题（小桃粉白默认 / 深空 Nova）按设计稿还原。
- 前端暂不迁 Vite+React：当前体量零依赖更事半功倍，组件规模上来再迁（判断见报告）。

## 跑 / 测 / 打包

```bash
npm run build            # src/ + assets/ -> dist/
npm run dev              # 本地预览
node scripts/test-memory.mjs   # 记忆引擎真测（落盘/召回/治理/重启）
node scripts/test-byok.mjs     # BYOK 流式+抽取链路测（本地 mock，真 key 用户填）
npm test                 # 冒烟
# APK: 见 docs/apk-build.md
```

## 独立性验收口径

全新安装、不连主机、只填模型 key：能聊、能记、杀进程记忆在、飞行模式能查记忆。
真机未验项在报告里明说，不冒充。
