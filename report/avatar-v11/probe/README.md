# 生图探活（2026-12-21，v1.1 线 B）

- 通路：家里 WSL CCP `MINIMAX_PLAN_API_KEY`（key 不打印不记录），
  `POST https://api.minimax.cn/v1/images/generations`，
  model=MiniMax-H3-Image、area=1K、aspect_ratio=1:1、n=1。
- 结果：200，8.3 秒，1024×1024 jpeg 260,115 字节，
  URL 域 media.cdn.minimax.cn，立即下载成功 → `probe-1k.jpg`。
- 费用：Plan key 走 M Plan 配额（与文本共享）；按量价约
  ¥0.143/张（1K）为估算口径，账单侧实际扣减未核。
- 未探：edits 真调用（mock 覆盖）、真机原生桥面。
