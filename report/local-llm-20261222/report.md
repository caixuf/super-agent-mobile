# 小桃 local-llm 真机报告（2026-12-22）

结论：引擎真推理、下载真成功、双档真机样本齐。未达
9.0 达标线（见评审节），残差明说。

## 包与装机

- APK versionCode 87 / 1.0.87，50,952,192 B，sha256
  `8c03ff15b01ba67c876be8f62da9396d9fe4a878920ea3b971b09a72107ffeb1`
- 证书 `1089c5608869d9d61db4bd93c8f2f6c4098da1cd8cc3561e694e4d791bd2fe75`
- 旧包 1.2.1-dev/code37 pull 备份核证书同源后
  `install -r` 保数据；并行线 1.2.3-dev/code39 曾覆盖，
  其包备份于公司机 `xiaotao-backup-20261222/`，最终
  手机留 local-llm 包（下载已修复，用户可直接用）。
- 引擎增量压缩约 2.76 MB；.so 不进 git，构建脚本钉版。

## 下载失败根因与复验

1. 目录死 URL：Gemma 官方 gated、Qwen 官方无 Q4 文件
   → 换 ggml-org 非 gated 钉 sha256/字节。
2. Capacitor 原生桥 `addListener` 同步返回 handle，
   JS 按 Promise `.then` 用，下载/生成前直接抛错
   → `Promise.resolve(...)` 两吃，假桥改同步形态锁回归。
3. 国内直连 HF 公司网约 0.2 MB/s、hf-mirror 约
   1.2 MB/s → 镜像主源、HF 备源，失败自动切源续传。
4. 真机复验：删 Gemma 后 App 下载链重下
   720,425,600 B / 16 s（约 45 MB/s），进度单调，
   verifying→ready，sha256Verified=true。
   证据 `download-raw.txt`。

## 生成实测（OnePlus 16，稳态第二轮）

| 模型 | TTFT | decode | 样本原文 |
|---|---|---|---|
| Gemma 3 1B | 0.27–0.44 s | 41–48 tok/s | 哎呀！洗完澡？是啊！感觉像刚剪了新发一样，嫩嫩的～ |
| Qwen3 1.7B | 约 0.70 s | 约 32 tok/s | 嘛，你这话说得我好难受啊。不过嘛，我早就想你了啦！…（眨眨眼）要不我帮你吹一下？ |

首轮含加载 4–9 s；偶发 decode 3–11 tok/s 抖动未定位；
电池 35.5→36.3 °C，Thermal Status 0。Qwen 无 think
泄漏；Gemma 偶英文乱入。原始 `bench-*-raw.txt`。

## 测试

- local-llm 定向 34 pass；全量 node --test 1155 pass；
  smoke PASS；verify-apk 见终局账；e2e-gate 首跑
  Chromium CDP 未起来（环境），重试结果见终局账。

## 三席自评（非独立专家，不冒充达标）

| 席 | 分 | 差在哪 |
|---|---|---|
| 体验 | 8.2 | 下载/启用链通，但小模型回复短飘、英文乱入；后台下载不存活；偶发抖动 |
| 架构 | 8.5 | 钉版/续传/校验/关思考齐；单变体 .so 覆盖面、minSdk、GPU 未接 |
| 可玩性 | 7.8 | 离线能聊是真卖点，但人设成品感不足，只能兜底 |
| 安全兜底 | 8.0 | sha256 钉版、https、本地不回落云端；镜像主源靠校验兜底 |

未达 9.0。独立三席评审需主聊另派，本报告不自批达标。

## 残差

后台下载存活、长时热降频、OOM 边界、低端机、Qwen
全量 App 内下载单独复验、decode 抖动根因。
