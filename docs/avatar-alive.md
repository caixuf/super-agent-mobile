# 活形象活化波（2026-12-22）

用户反馈「小桃形象也不会生动活泼」后的打磨。病根三条：状态只接
idle/thinking（说话/开心不触发、害羞吃醋没有）、律动幅度 1% 级
肉眼不可见、小圆图裁切像静态照片。

## 落地
- 七状态：idle / thinking / speaking / happy / shy / jealous / love，
  `deriveAvatarState` 纯函数推导（speaking > busy > 事件态 >
  needYou > idle），事件态 1–8s 过期回落不常驻。
- 真信号接线：聊天 busy→thinking、流式首字→speaking、
  回复完成→happy 事件态 4s；状态变化原地 update 舞台不重挂。
- idle 微生活常驻：11s 头颈漂移（长停顿+小动作）、4.2s 呼吸、
  5.6s 双眨眼；说话/开心幅度翻倍；害羞低头侧脸+腮红、
  吃醋别脸小摇、心动双搏+爱心微粒。
- arch 拱门沉浸形（首页）：大图+底部渐隐融底色，去小圆照片感；
  circle 保留给列表/聊天小图。舞台改用 hero 大图不再怼脸。
- 性能：全 transform/opacity 合成层，hidden 暂停，
  reduced-motion/animate=false 静帧（腮红保留可读表情）。

## 残差明说
- 静态图无真眼睑/口型，眨眼与说话是光影+律动近似；
  真活视频仅兔耳一款，其余形象待补生成多状态视频。
- shy/jealous/love 事件触发源目前只有 happy（回复完成）真接线；
  被夸→shy、提别人→jealous、亲密度涨→love 待情绪引擎合并后接。
- 模拟器/真机帧率耗电未测；真渲染截图在 report/avatar-alive/shots/。
