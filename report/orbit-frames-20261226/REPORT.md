# 八形象环绕帧序列收尾（2026-12-26）

## 已落地
- 糖糖 72 帧入包 main 77ea8ff，v1.6.20/code86 APK 已打。
- 六形象（小桃/夜魅/绒绒/暖姐/霜序/晴晴）72 帧入包 main 827b186，互动页帧序列泛化。
- v1.6.21/code87 打包：61,637,758B sha256 baf7c990…，包内 orbit 帧 504=7×72，
  全量 npm test PASS（单测+smoke+e2e-gate+verify-apk）。

## 未完成（明说）
- 真机装机验：2026-12-26 上午家里 Windows adb mdns 无发现、devices 空，
  手机旧 IP ping TTL 过期不在家里网内。糖糖拖动环绕手感+部位命中截图证据未拿到。
  手机连家里 WiFi 调试后：adb install -r super-agent-mobile-v1.6.21.apk 覆盖装保数据再验。
- 澜姐环绕视频未出：media.generate_video 后台通道被订阅限制拦截
  （scheduled task 无视频权限，重试无效），角色卡+锚点在
  workspace/video-projects/9466cf79-5971-5212-867b-2a23b2e97ce0/，
  需用户聊天内请求生成后抽帧登记 lanjie:72。当前澜姐回落单图 2.5D 界面明说。

## 边界
未看聊天记录、未卸载贴贴包、未发 Release（公开仍 v1.6.2）。
