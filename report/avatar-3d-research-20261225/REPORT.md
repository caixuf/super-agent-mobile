# 小桃全身真实 3D 形象落地路线调研

- 日期：2026-12-25
- 范围：super-agent-mobile（Capacitor Android WebView、JS 前端、现有 APK 约 49 MB、形象目前是 2D 图片体系）
- 性质：只读调研。未安装、未运行任何外部脚本/模型；价格与版本来自 2026 年公开页面与第三方汇总，落地前必须在厂商控制台复核（这类价格月月变）。
- 一句话结论：**运行时选 three.js + @pixiv/three-vrm（MIT、全开源、无遥测）没有悬念；真正的瓶颈不在渲染，在资产——“任意一张真人感图片 → 能眨眼说话做手势的全身 3D”今天没有一条全自动管线能直达，必须走“2.5D 保底全覆盖 + VRM 预置形象先行 + 图片转 3D 半自动管线逐步吃自定义形象”的三轨路线。**

---

## 0. 先把预期钉死：三条不可能三角

| 想要的 | 现实 |
|---|---|
| 任意自定义图片一键变真 3D | 图片转 3D 出的是**静态网格**：无表情 blendshape、头发衣服和身体焊死、手指脚趾常糊、背面靠猜。自动绑骨只给身体骨骼，不给脸。 |
| 真人感（照片级）+ 全身可动 + 手机流畅 | 真人感靠高面数+高清贴图+细腻材质；可动靠干净拓扑+权重+blendshape；流畅靠减面。照片级可动真人在手机 WebView 上目前是游戏 CG 级资产（人工建模），不是生成式一键产物。 |
| 本周全量上线 | 本周能上线的是：2.5D 活化（覆盖全部现有人设）+ VRM 运行时 spike/预置形象。自定义图片转 3D 是管线工程，按周迭代。 |

所以推荐形态不是“选一条路”，是**一个 Avatar 抽象层 + 三种渲染后端按资产能力降级**：

```
PersonaAsset { kind: 'image2.5d' | 'vrm' | 'glb-rigged', capabilities: {blink, lipSync, gesture, touchZones, lookAt} }
```

UI/情绪/语音层只发语义事件（`emotion:happy`、`speak:viseme`、`touch:head`、`gaze:target`），后端按能力消费——没有 blendshape 的资产就用图片交叉淡化/头部动作代替，绝不假装有。

---

## 1. VRM + three.js / @pixiv/three-vrm（运行时首选）

### 1.1 许可与安全

| 组件 | 许可 | 遥测/外联 | 备注 |
|---|---|---|---|
| three.js | MIT | 无 | 月更、0.x 不守 semver，**必须锁版本**（如 0.18x 精确版），升级走回归 |
| @pixiv/three-vrm（含 -core/-animation/-springbone 等子包） | MIT（© pixiv Inc.） | 无 | VRM 0.x + 1.0 双支持；v3 起有 WebGPU 路径（MToonNodeMaterial，需 three r174+），WebView 里先走 WebGL2，别追 WebGPU |
| VRM 规范本身 | 开放标准（glTF 2.0 扩展） | — | 模型文件内嵌 license meta，导入时应解析并展示/拦截 |
| VRMA 动作包（VRoid Project 官方 7 个等） | 各包自带条款 | — | 用前逐包读 readme，不能默认商用再分发 |
| Mixamo 动作/绑骨 | Adobe 条款：免版税商用（游戏/影视），**禁止原始文件再分发、禁止 ML 训练** | 网页服务 | 动作烘进 APK 属于“编译进产品”，原始 FBX 不能进公开仓/不能当资产包卖 |
| Quaternius Universal Animation Library | CC0 | 无 | 46+86 个 clip，最干净的动作来源，优先用它，Mixamo 补缺 |

安全结论：运行时零风险（纯本地 JS、无外联、无密钥）。供应链只防一件事：**不走 CDN**，npm 锁版 + esbuild 打进本地包（现有构建就是 esbuild，正好）；`THIRD_PARTY_NOTICES.md` 补 three/three-vrm 的 MIT 全文。

### 1.2 包体积（量化）

| 项 | minified | gzip/APK 内压缩后约 |
|---|---|---|
| three.js 核心（tree-shaken，WebGL） | ~490–600 KB | ~120–155 KB |
| + GLTFLoader | +~75 KB | +~20 KB |
| + @pixiv/three-vrm 全家桶 | 估 +150–300 KB（未实测，落地 spike 时以 esbuild metafile 为准） | 估 +50–100 KB |
| **合计增量** | **~0.8–1.0 MB JS** | **APK 约 +0.25–0.4 MB** |

对 49 MB 的 APK 是零头。真正的体积大头是**模型资产**：一个 VRoid 导出 VRM 常见 10–15 MB（2K 贴图多张）；优化后（贴图 1024、合并材质、meshopt 压缩）可压到 3–6 MB。策略：**预置形象随包 1 个，其余按需下载到 app 私有目录**，不要把 8 个人设的模型全塞 APK（那是 +40 MB 级）。

加载方式：3D 模块做**懒加载 chunk**（进入形象页/开启 3D 时才 import），聊天主路径零负担；这也符合“JS 零依赖前端”的现状——依赖只出现在形象子系统内。

### 1.3 WebView 性能

- Android System WebView = Chromium 内核，WebGL2 普遍可用，Capacitor 默认开硬件加速（`hardwareAccelerated=true` 需在 Manifest 复核，关了就是个位数 fps）。
- 单个全身角色的渲染负载对现代手机 GPU 很轻，前提是资产守预算（下表）。VRoid Hub 的经验教训是抗锯齿：WebGL2 可开 MSAA，但移动端更划算的是 **DPR 封顶 1.5–2.0 + FXAA 或直接靠高 DPR**，别 2x 超采样。
- 发热/耗电是真约束：常驻动画 = GPU 不休眠。对策：idle 降到 30 fps、页面不可见/聊天滚动时暂停渲染循环、静态时只在眨眼/呼吸关键帧附近渲染（或干脆 30 fps 常驻，实测功耗再定）。

**资产预算（真机验收线，建议写进管线校验器）**

| 指标 | 预算 |
|---|---|
| 三角面 | 30k–80k（全身；>150k 直接打回减面） |
| Draw call | < 30（合并材质/贴图图集） |
| 贴图 | 单张 ≤2048，总量 ≤4 张，优先 KTX2/ETC2 压缩 |
| 骨骼 | ≤ 80（含手指 30、spring 链另计但限链数） |
| Morph target | 脸部一套（见 §6），每 target 只影响脸部顶点 |
| 首帧 | 模型已下载时 < 1.5 s 出人（解析+贴图上传） |
| 帧率 | OnePlus 16 级别 60 fps；中端机 30 fps 不掉帧 |

残差明说：以上帧率是基于同类 WebGL 角色的经验推断，**未在真机实测**——本周 spike 的第一验收项就是拿一个现成 VRM 在 OnePlus 16 上跑满预算表。

### 1.4 VRM 给了什么（为什么它是对的契约）

- **Humanoid 骨骼映射**：55 根标准骨（15 必需 + 躯干/眼/颌/手指 30 根可选），动作可跨模型重定向——这是它碾压裸 GLB 的地方。
- **Expressions**：预设 happy/angry/sad/relaxed/surprised + 五元音 aa/ih/ou/ee/oh（口型同步）+ blink/blinkLeft/blinkRight + look 四向，权重 0–1，可叠加且有 override 规则（笑眼时不眨眼）。
- **LookAt**：骨骼转眼球或 blendshape 两种实现，带角度范围映射。
- **SpringBone**：头发/裙摆/配饰的二级物理，带球/胶囊碰撞体——“活人感”一半来自这里。
- **MToon**：卡通渲染材质。注意：MToon 是二次元向的；想要更真人的质感可以换 PBR 材质（three 标准材质），VRM 格式不强制 MToon。

---

## 2. 资产来源：VRoid / Ready Player Me / 其他

| 来源 | 现状 | 风格 | 许可要点 | 结论 |
|---|---|---|---|---|
| **VRoid Studio**（pixiv，免费，Win/Mac/iPad） | 在营 | **纯二次元**，捏脸滑杆+手绘头发衣服，不吃图片 | 导出模型可商用（含游戏）；基础网格/预设件版权归 pixiv（非 CC0）；**禁止用其部件做“角色生成器 app”**（需另行授权）；他人部件/Hub 模型各看各的条款 | 预置人设的 3D 化首选工具，但产出是动漫脸，和现在小桃的真人感图片是两种审美，要老李拍板接受 |
| **Ready Player Me** | **已关停**：2025-12 被 Netflix 收购，2026-01-31 创建器/API/托管全部下线 | 曾是半写实 | — | **排除，不要规划**。网上大量旧教程还在推它，全是过期信息 |
| VRoid Hub / BOOTH 等模型市场 | 在营 | 二次元为主 | 逐模型条款（很多禁止再分发/商用需确认，VRM 内嵌 meta 为准） | 可买/下载现成形象做预置，但每个都要过许可账 |
| Reallusion Character Creator | 在营（付费桌面软件） | 写实/半写实，骨骼+表情齐全 | 导出商用需对应许可档 | 真人感预置形象的专业路线，成本是软件费+学习/外包人力，不是 API |
| MetaHuman（Epic） | 在营 | 照片级 | 绑定 Unreal 生态，导出到 WebView 管线别扭且许可受限 | 不适合本项目 |
| Quaternius 等 CC0 角色包 | 在营 | 低多边形卡通 | CC0 | 只适合占位/测试管线，不是产品脸 |

**真人感差距（直说）**：

- VRoid = 精致的二次元手办感。皮肤无毛孔、无次表面散射的真人感，眼睛是贴图。用户若期待“照片里的人站起来”，VRoid 会被读成“换了个动漫妹子”。
- 图片转 3D（§3）= 轮廓和配色像原图，但脸糊、眼神死、头发是块状——**静态截图像 6 分，动起来掉到 4 分**，因为没有表情系统。
- 真正的“真人感 + 可动”= 专业建模资产（Character Creator/外包建模师），单个形象成本以千元~万元和天计，且换装/换人都要重做。

所以产品定义必须先选：**A. 二次元精致活人（VRoid 路线，快、活、但换审美）**；**B. 半写实生成形象（图片转 3D 路线，像原图但表情弱）**；**C. 2.5D 照片活化（保真人感、保自定义，但不是真 3D）**。推荐 C 保底 + A/B 并行试点，用真机效果让老李选，不在文档里替他选审美。

---

## 3. 图片转 3D API：Tripo / Meshy / Rodin / 开源

### 3.1 对比表（价格为 2026 年公开汇总，落地前复核）

| | Tripo（VAST） | Meshy | Rodin（Hyper3D/Deemos） | Hunyuan3D（腾讯） | TRELLIS.2（微软开源） |
|---|---|---|---|---|---|
| 单模型成本 | API 按量 ~$0.17–0.30/个（1 credit=$0.01）；Pro $20/月 3000 credits | Pro $20/月 1000 credits，约 $0.20–0.60/个；失败退款 | 预览免费、保留付费 ~$0.29–0.53/个；原生 API 门槛高（Business $120/月起一说），可经 fal.ai 按次 ~$0.40 | 托管 API ~$0.38–0.70/个；2.1 开源权重 | 免费（自备 GPU 16–24 GB VRAM） |
| 延迟（图转 3D 中位） | ~99 s（最快）；快速档 5–40 s、旗舰档 ~90 s+ | ~195 s | ~190 s | 1–3 min | 本地 30–60 s（24 GB 卡） |
| 拓扑 | 强项：原生四边形（500–25k 面）/Smart Low-Poly，P 系列专为游戏/绑骨优化 | 三角面，remesh 控制 100–300k | Smart Low-Poly / 高面四边形 | 面数可控 3k–1.5M | ~1M 三角原始输出，必须减面 |
| 自动绑骨 | 有：25 credits/次，8 种骨架类型，Mixamo 规格可选，预检免费；retarget 10 credits/动作，90–100+ 预设动作 | 有：绑骨+动画在付费档常为 0 credits，500+ 动作库；限双足、面朝 +Z、<380k 面 | 未见绑骨（以网格+PBR 为主） | 托管版有绑骨 API（10 credits，要求 T-pose 输入） | 无 |
| 表情 blendshape | **无** | **无** | **无** | **无** | **无** |
| 免费档许可 | 免费模型公开+**非商用** | 免费 CC BY 4.0（需署名） | 预览免费 | 开源版社区许可：排除欧盟/英国/韩国、有用户量上限 | MIT（但 DINOv3 编码器、nvdiffrast 纹理路径各有附加许可，商用前逐项核） |
| 导出 | GLB 原生，可转 FBX/USDZ/OBJ 等 | GLB/FBX/OBJ/USDZ/BLEND | GLB/FBX/USDZ 等 | GLB/OBJ | GLB |

### 3.2 质量真相（对“全身真人感形象”这个具体目标）

1. **输入决定上限**：单张半身自拍 → 全身靠猜，腿/鞋/背面全是幻觉。管线必须先用生图把输入标准化成**全身、A/T-pose、正面+背面（+侧面）三视图**，再喂多视图模式。这一步小桃已有生图能力，是现成优势。
2. **脸是重灾区**：五官在贴图里糊成一片，眼球没有独立几何——眨眼、视线、表情全无从谈起。补救只有模板脸部 blendshape 迁移（wrap 到生成网格）或接受“面具脸 + 头部动作表达情绪”，两者都要额外工程/人工。
3. **头发衣服焊死**：长发和肩膀、裙子和腿是一整块网格，抬手就拉扯穿模；spring bone 无从下手。半自动管线里要做部件分割（Tripo 有 segmentation 付费项）或在输入阶段就选短发/贴身服装降低风险。
4. **手指**：生成网格手指常粘连，自动绑骨的手指权重基本不可用——手势表达要靠手腕/手臂大动作，别指望手指细节。
5. **拓扑可用性**：Tripo P 系列低面四边形是几家里最接近“能直接绑骨动画”的；其余默认输出是雕塑级高面三角面，减面后 UV/贴图要重烘。预算内流程：生成 → 减面到 30–60k → 绑骨 → 权重检查（腋下/胯部/颈部是穿模高发区）。

### 3.3 安全与密钥（重要）

- **API key 不能内置在 APK**：WebView 里的 key 等于公开。路线只能是 BYOK（用户自备 key，本地存储、直连厂商）——和小桃现有 BYOK 模型路线一致；或走自有后端代理（多一台服务器+滥用防护，现阶段不值）。
- **图片上传隐私**：自定义形象图要上传到第三方（Tripo/Meshy/腾讯）生成，必须在 UI 明示并取得同意；真人照片尤其敏感。免费档模型“公开”意味着别人能看到——**免费档绝不能用于用户真人图**，付费私有档才行。
- 厂商条款里“输出归谁、能否商用、是否用于训练”逐家不同，接入前把条款快照存档；生成资产进包再分发前确认商用权覆盖“随 app 分发”。

### 3.4 选型结论

- **首选试点 Tripo**：最快、拓扑最适合绑骨、API 按量付费无月费门槛、绑骨+retarget 一条龙。单次完整链路（生成+绑骨+1 动作）约 $0.30+$0.25+$0.10 ≈ **$0.65/形象**，失败重试翻倍算 $1.3，仍属可接受（对比生图成本同量级）。
- Meshy 作为第二试点：动作库大、绑骨便宜，但慢、拓扑弱一档。
- Rodin：网格质量口碑好但无绑骨，适合“静态展示”不适合活形象，暂缓。
- 开源 TRELLIS.2/Hunyuan3D 自托管：家里无 NVIDIA 卡（RX 6750 GRE），云 GPU 租用+运维成本超过 API 按量，现阶段不自托管；等量大了再算账。

---

## 4. Gaussian Splatting 手机渲染可行性

| 维度 | 结论 |
|---|---|
| 渲染可行性 | **可行**。Spark（World Labs，MIT，three.js 插件，WebGL2）是当前主流；官方预算：Android 1–2M splats、iPhone 1–3M 维持 60 fps 量级；移动端实际舒适区 0.5–1.5M。SPZ 压缩后文件可控（原始 PLY 动辄几十~几百 MB，必须压缩+LOD） |
| 资产获取 | 需要多视角照片/视频重建，或单图生成式 GS（质量与一致性更差）。用户一张自拍变 GS 真人 = 幻觉背面+糊脸，和图转 3D 同病且更甚 |
| 动画 | **致命伤**：splat 没有骨骼、没有 blendshape、没有语义部件。眨眼/说话/手势/触摸部位全部无从实现；骨骼驱动 GS 是研究课题，不是产品管线 |
| 触摸/交互 | 无网格可射线检测，只能用包围盒/深度近似，部位语义不存在 |
| 视觉 | 静态/缓动视角下照片感最强，但边缘毛糙、透明排序伪影、和 UI 叠加时的深度混合都别扭；发热与排序开销高于等效网格 |

结论：**不做形象本体**。唯一合理用途是未来做“照片级场景/房间背景”或静态纪念模式，现阶段连试点都不排——它解决的是“像”，而小桃缺的是“活”。

---

## 5. Live2D / 2.5D 分层过渡

### 5.1 Live2D Cubism

| 维度 | 结论 |
|---|---|
| 效果 | 二次元 2D 活化天花板：呼吸、眨眼、视线、口型、物理摆动都成熟，手机性能开销极低 |
| 许可 | Cubism Core 是**专有闭源二进制**；年销售额 <1000 万日元的个人/小企业免发布许可费（小桃当前在免费区），但 Core 随包再分发受其专有许可约束，开源仓里放它有污染问题；编辑器 FREE 版限制多（1 张 2048 贴图、100 ArtMesh、30 参数），PRO Indie 约 $13/月。pixi-live2d-display 封装层是 MIT，但底下 Core 不是 |
| 资产成本 | **真瓶颈**：每个形象要分层 PSD + 专业 rigging（参数/变形器/物理），人工以天计；AI 自动分层+自动 rig 目前质量达不到产品线。8 个人设+自定义形象全覆盖 = 不可能 |
| 真人感 | 照片分层做 Live2D 效果差（它为手绘分层设计），等于换二次元审美 |

结论：**不选**。许可不干净 + 资产不可规模化 + 自定义形象无解，三条任意一条都够否决。

### 5.2 自研 2.5D（本周就能落地，覆盖全部人设）

基于现有图片体系做“活化层”，零新依赖、纯 Canvas/WebGL 小网格：

1. **呼吸/待机微动**：整图极小幅缩放+纵移（0.3–0.6% 量级）+ 头部区域网格 warp 微倾，频率 0.2–0.3 Hz 带随机相位——克制是关键，幅度大了像果冻。
2. **视线/头部跟随**：指针/触摸位置驱动 warp 网格的头部区域偏移（2D 仿射近似），松手缓回。
3. **眨眼**：真人图上硬贴眼皮贴图风险高（对不齐就恐怖谷）。优先用现有**表情图交叉淡化**（闭眼表情图）或极短的纵向压缩闪烁；没有闭眼图的形象不做假眨眼。
4. **说话**：口型同理不硬做；用头部微点头+表情图切换+声波律动暗示。真口型留给 3D 后端。
5. **分层视差**：前景人物抠图 + 背景模糊层，陀螺仪/触摸驱动双层错位——需要抠图（本地小模型或生图时直接出透明底）。这是 2.5D 里“立体感”性价比最高的一项。
6. **触摸反馈**：按图片坐标分区（头/脸/肩/身的归一化矩形，随形象构图配置）触发表情+台词+震动，语义和未来 3D 的 touchZones 对齐，UI 层不用改。

定位：2.5D 不是“假装 3D”，是**自定义形象的长期保底后端**——哪怕 3D 管线成熟，也总有生成失败/用户只给一张脸的形象要靠它兜底。

---

## 6. 自主动作技术栈（3D 后端）

分层叠加、语义驱动，全部程序化+clip 混合，不依赖动捕：

| 层 | 实现 | 要点 |
|---|---|---|
| 基础 idle | CC0 动作库 idle clip 循环 + 程序化呼吸（chest/spine 微旋、肩部起伏，0.2–0.3 Hz）+ 重心微晃 | clip 与程序化分开，呼吸永远在，换 clip 不断气 |
| 眨眼 | blink blendshape 程序化调度：间隔 2–6 s 随机、闭合 80–120 ms、偶发双眨；说话/惊讶时频率调制 | VRM expression override 保证笑眼不眨 |
| 视线 | LookAt（眼球骨/blendshape）+ 头部跟随（head/neck 骨骼 slerp，滞后于眼球 100–200 ms）；目标源：触摸点、摄像头方向、随机扫视（saccade：快速跳+停留） | 眼先动头后跟是活人感关键；长时间盯着用户不动是恐怖谷 |
| 表情 | emotion 语义 → expression 权重包（happy=happy 0.8+blink 0.2…），权重平滑过渡 200–400 ms，强度随亲密度/语境缩放 | 与现有 emotion.js 对齐同一套情绪枚举 |
| 口型 | TTS 播放时：有音素时间轴用五元音 blendshape；没有就用音频振幅包络驱动 aa + 随机 ih/ou 混入 | MiniMax TTS 若能拿字幕/时间戳优先用真音素，振幅法是兜底 |
| 手势/全身动作 | 动作 clip 库（挥手、点头、歪头、叉腰、转圈等）按语义标签触发，AnimationMixer crossfade 0.25–0.4 s；上半身动作与 idle 用骨骼遮罩叠加 | 动作来源 CC0 优先（Quaternius UAL），Mixamo 补缺（注意再分发红线）；VRMA 格式可直接喂 three-vrm-animation |
| 二级物理 | SpringBone（发/裙/配饰），碰撞体防穿模 | 链数和迭代次数守预算，低端机可关 |
| 触摸反应 | 部位语义 → 反应 clip/表情/台词（摸头闭眼蹭、戳脸鼓腮等），带冷却与连戳递进 | 与亲密度系统联动，反应强度分级 |
| 状态机 | idle / talking / listening / reacting / sleeping 等状态，层权重由状态调制（如 talking 时手势概率↑、眨眼↓） | 状态来自现有对话/语音管线，不新造一套 |

工程形态：一个 `avatar3d/` 子模块（懒加载），对外只暴露语义 API：`setEmotion() / speak(viseme|amplitude) / gaze(x,y) / gesture(name) / onTouch(zone)`。渲染循环与聊天 UI 解耦，帧率分档（60 交互 / 30 idle / 0 隐藏）。

---

## 7. 触摸部位射线检测与命名规范

### 7.1 检测方法（按推荐序）

1. **骨骼父级胶囊/球碰撞体（主力）**：给 head、chest、upperArmL/R、forearmL/R、handL/R、hips、upperLegL/R 等挂不可见胶囊体（three 的 CapsuleGeometry + Raycaster），随骨骼动画自动跟随。十几个胶囊的射线检测是微秒级，部位语义精确，容错大（手指粗，胶囊要比视觉轮廓略胖）。
2. **网格射线 + 皮肤权重反查（精修）**：SkinnedMesh 原生 raycast 逐三角面测，30–80k 面单次点击可接受（几 ms~几十 ms），**只能点击时测、绝不能 pointermove 每帧测**；命中后用重心坐标插值 skinIndex/skinWeight，最大权重骨骼即部位。用于胶囊分不清的细部位（如脸颊 vs 额头）或校验。
3. **不用 three-mesh-bvh 做角色**：BVH 建在静止姿势上，动画后命中错位；它适合静态场景，不适合蒙皮角色。

手势消歧：pointerdown/up 位移 < 阈值（~8 px）且时长 < 300 ms = 点按（部位反应）；拖动 = 旋转视角/抚摸轨迹（连续命中部位序列可触发“摸头”类持续反应）；双指 = 缩放/上下构图。旋转角度限幅（左右 ±60°、上下 ±20°），转到背面露出生成幻觉区是自曝其短。

### 7.2 命名规范（管线契约，写进校验器）

- 骨骼：以 VRM humanoid 名为唯一真相（`hips/spine/chest/upperChest/neck/head/leftUpperArm/...`），生成资产的 Mixamo 骨名（`mixamorig:LeftArm` 等）在管线里映射成 VRM 名或维护映射表，运行时只认 VRM 名。
- 网格：`mesh_body / mesh_hair / mesh_cloth_top / mesh_cloth_bottom / mesh_shoes / mesh_accessory_*`，材质 `mat_skin / mat_hair / mat_cloth_*`——分割命名是 spring bone 和换装的前提，生成资产没有就靠分割步骤补。
- 表情：VRM 预设名（happy/angry/sad/relaxed/surprised/aa/ih/ou/ee/oh/blink…）+ 自定义前缀 `custom_*`。
- 触摸区：语义名 `head/face/hair/chest/armL/armR/handL/handR/waist/legL/legR`，与 2.5D 的图片分区共用同一枚举，反应逻辑只写一份。
- 资产清单 manifest：`{id, kind, file, version, license, capabilities{...}, budgets{tris, textures}, touchZones:[...]}`，导入时校验预算与许可，超标拒绝并明说原因。

---

## 8. 安全审查汇总

| 对象 | 许可 | 遥测/密钥 | 处置 |
|---|---|---|---|
| three.js / @pixiv/three-vrm / Spark | MIT | 无外联 | 可用；锁版本、本地打包、不走 CDN、补第三方声明 |
| Quaternius 动作库 | CC0 | — | 首选动作来源 |
| Mixamo | 免版税商用，禁原始再分发/ML 训练 | Adobe 账号网页服务 | 动作烘入产品可用；原始文件不进公开仓、不做资产包 |
| VRoid Studio 产出 | 模型可商用；禁做角色生成器 app；部件版权归 pixiv | 桌面软件 | 预置形象可用；不能把“VRoid 捏人”做进小桃 |
| VRoid Hub/市场模型 | 逐模型（内嵌 meta） | — | 逐个过账，默认不可再分发 |
| Live2D Cubism Core | 专有闭源；<1000 万日元年收免发布费 | 二进制黑盒 | 不选（许可+资产双否决） |
| Ready Player Me | 已关停 | — | 排除 |
| Tripo/Meshy/Rodin/混元 API | 付费档商用（逐家核条款）；免费档多为公开/非商用/CC BY | **key 不可内置**，BYOK 直连；图片上传需用户明示同意 | 试点可用，接入前存条款快照 |
| TRELLIS.2 / Hunyuan3D 开源 | MIT+附加许可 / 社区许可（地域限制） | 自托管无外联 | 暂不自托管（无 N 卡、运维贵） |

---

## 9. 推荐分期

### 本周（能真机验收的）

1. **2.5D 活化层**（覆盖全部现有人设+自定义）：呼吸微动、头部跟随、表情交叉淡化、图片分区触摸反应。零依赖、零许可风险，先让“她活着”成立。
2. **VRM 运行时 spike**：懒加载 chunk + three/three-vrm 锁版，一个许可干净的现成 VRM（自捏 VRoid 或 CC0/可商用样本），实现 idle 呼吸/眨眼/视线跟随/表情/胶囊触摸/拖动旋转，**在 OnePlus 16 真机测满 §1.3 预算表**（fps、首帧、发热、APK 增量）。spike 过了，运行时路线就定了；不过就调预算，不换路线。
3. **审美决策点**：把 VRoid 二次元形象和现有真人图 2.5D 并排给老李看——选 A/B/C 主推方向（§2），这决定后面资产投入往哪砸。

### 第 2–3 周（资产管线 v1）

4. **图片转 3D 半自动管线**（离线脚本，不进 app）：生图标准化三视图（全身 A-pose）→ Tripo 生成+绑骨（BYOK key，老李自己的）→ 减面/贴图压缩/骨名映射/manifest 生成 → 导入 app 验证。先拿 1 个预置人设跑通全链路，记录成功率、单次成本、人工修补点（腋下/颈部权重、头发粘连）。
5. 动作库接入：Quaternius CC0 idle/手势 clip 重定向到 VRM 骨骼，语义标签化；口型振幅法接 TTS。
6. 形象资产按需下载与缓存（app 私有目录），预置 1 个随包。

### 第 4 周起（按试点数据决定）

7. 自定义形象转 3D 进 app：BYOK key 设置页 + 上传同意明示 + 生成进度/失败兜底回 2.5D。成功率不达标就不上线这个入口，宁可半自动人工过一遍。
8. 脸部补强评估：模板 blendshape 迁移（wrap）试点——这是生成形象从“面具”变“活人”的关键一跃，难度最高，单独排期单独验收。
9. 换装/发型部件化（依赖网格分割质量），GS 场景背景（可选，低优先）。

### 残差明说

- **真人感上限**：生成路线到不了照片级可动真人；要那个级别只能专业建模资产（钱+时间），或接受二次元/半写实。文档不替老李选。
- **表情缺失**：图转 3D 资产天生无 blendshape，v1 只能靠头部动作+身体语言表达情绪，脸是静的——这是试点时最可能被一眼看穿的点，验收时直说。
- **头发/裙摆物理**：生成资产部件未分割前没有 spring bone，长发形象动作幅度要收着。
- **手指**：生成+自动绑骨的手指基本不可用，手势靠手臂。
- **价格/条款漂移**：API 价格与免费档许可月月变，接入与每次发版前复核；RPM 关停就是前车之鉴——**不把任何单一厂商写死进架构**，管线产出的是标准 GLB/VRM 契约，厂商可换。
- **未实测项**：three-vrm 打包增量、真机 fps/发热、Tripo 实际生成质量与绑骨成功率——全部要在 spike/试点里拿真数据，不拿本文推断当验收。

---

## 附：主要信息源（2026 年公开页面，价格类以厂商控制台为准）

- pixiv/three-vrm 仓库与文档（MIT、VRM 0.x/1.0、WebGPU 路径）：https://github.com/pixiv/three-vrm
- VRM 规范（humanoid 55 骨、expressions 预设、lookAt、springBone）：https://mint.gg/guides/what-is-a-vrm-file
- Tripo 开发者文档（异步任务、10–120 s、rig-check→rig→retarget 链路）：https://developers.tripo3d.ai/en/docs/quick-start
- Meshy/Tripo/Rodin 价格与绑骨对比汇总：https://aigamingdev.com/blog/meshy-vs-tripo-vs-rodin-3d-game-assets/ ；https://oryn.dev/blog/meshy-vs-tripo
- Ready Player Me 关停（Netflix 收购、2026-01-31 下线）与 VRoid 许可汇总：https://bake3d.ai/guides/free-ai-3d-character-maker
- Spark GS 渲染器与移动端 splat 预算：https://docsearch.algolia.com/mcp/docs/repo/sparkjsdev/spark
- Live2D 许可（Core 专有、1000 万日元门槛）：https://www.live2d.com/en/sdk/license/running_plan01/
- three.js 包体积实测汇总：https://sceneaxi.raijuna.com/blog/do-you-need-threejs-to-show-3d-on-a-website
- SkinnedMesh 射线检测与胶囊碰撞体实践：https://sbcode.net/threejs/raycast-to-skinnedmesh/
- 开源图转 3D（TRELLIS.2/Hunyuan3D 许可与无骨骼现状）：https://assetfurnace.com/blog/open-source-image-to-3d-tested
- Mixamo 许可（免版税商用、禁原始再分发）：https://framesfield.com/specs/adobe-mixamo
