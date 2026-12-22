# v1.3.6 家里模拟器 glimmer 聊天复测（2026-12-22 23:39 CST）

缺陷（v1.3.5 实测）：glimmer 聊天首轮「模型返回中断」、重试「模型响应超时」约 60s。
根因：云端口径总超时 60s + idle 30s，本地 llama.cpp 30B 约 9 tok/s，长历史
prompt 处理首字分钟级，生成必被掐。流式每 chunk 本就重置 idle，病灶在首字前
与总时长。

修复（commit 3661abd）：私有/局域网/Tailscale 端点默认放宽——总超时 600s、
idle 180s（`timeoutsForBase`，src/modules/llm.js）；公网云端不放宽；调用方
显式传 timeoutMs/idleTimeoutMs 尊重原值。回归测试 1 条（局域网/尾网放宽、
公网不放宽、显式尊重+行为面）。

验证：
- 全量 1206/1206 pass + smoke PASS + e2e-gate PASS。
- APK v1.3.6 code 46，48,365,760 B，sha256 c76feb02…，verify-apk PASS，
  aapt2 versionCode 46 / versionName 1.3.6，包内新代码指纹核实。
- 家里模拟器（Pixel 6 AVD）覆盖装 Success 数据保留，CDP 切已保存 glimmer
  （192.168.31.79:8080）发「刚下班好累，陪我说说话，想你了」：
  **PASS**，回复「在呢，刚下班就累成这样啦？陪你说会儿，什么想我了——
  是想我陪你，还是想我帮你查点啥？」23:39 落定，脚本 elapsed 90s
  （含稳定判定等待；旧 60s 总超时口径下此轮必中断），无超时/中断文案。
  截图 shots/chat-glimmer-v136.png。

欠账明说：未发 Release；真机覆盖装 AB 待用户装 v1.3.6 验；集成线未合 main。
