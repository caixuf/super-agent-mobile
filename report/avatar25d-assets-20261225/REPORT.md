# 糖糖 2.5D 八视角 + 四表情资产（MiniMax edits 双锚，2026-12-25）

结论先行：**新生成 9 张全部一次合格并入库**（补五角 front-left45 / back-left135 /
back-right225 / right90 / front-right315 + 表情 calm / smile / shy / love），
加已有三视图转 webp，`assets/avatar25d/tangtang/` 共 12 张齐套，全部 880×1184、
webp q82、单张 27–39 KB、合计 422,228 B。逐张目视无换脸/换装漂移（小瑕疵 3 处见下）。
费用估算 9 × ¥0.143 ≈ **¥1.29**（与批准口径一致；Token Plan 实际扣减未核，不冒充）。
引擎见 main 72876ba，本报告随资产一并提交。

## 方法

- 通路：生成脚本在本机运行，API key 只读入内存，未打印、未落文件、
  未进仓、未进本报告；图片 URL 立即下载，下载不带 key。
- 接口：`POST https://api.minimax.cn/v1/images/edits`，model=`MiniMax-H3-Image`，
  n=1，area=1K，aspect_ratio=3:4，jpeg，单图单视角（提示词明写不要拼图/多视图并排）。
- 双锚锁脸同服装：每张喂 2 张参考图。正面 `apose-front` 为身份锚，
  再配最近角度锚做角度插值；表情与 front-right315 配 hero
  `assets/presets/tangtang-hero.jpg` 强锁脸；back-left135 用 side+back 夹逼插值
  （该角度看不到脸，锁服装/发型为主）。
- 服装锚点逐字复用三视图口径：深棕长卷发垂腰、头右侧粉缎带蝴蝶结、白蕾丝短袖上衣
  领口粉小蝴蝶结、粉百褶短裙、白蕾丝边中筒袜、白色玛丽珍厚底鞋鞋面粉蝴蝶结；
  纯色浅灰底、均匀影棚光、居中全身、头顶鞋底留边距、双臂下垂微张（A-pose）。
  表情四张选全身（与视角图同构图，引擎换表情不用重新对位），只变表情/头角。
- 角度约定：front=0°，向画面左侧转依次 front-left45 → left90（已有 side，朝画面左）
  → back-left135 → back=180° → back-right225 → right90（朝画面右）→ front-right315。
- 原图 jpg 留档本目录（sha256 与生成记录一致），入库为 webp q82、宽 880（未超限）。

## 过程账（明说 5 次 400 与补跑）

| # | 调用 | 双锚 | HTTP | 耗时 | 结果 |
|---|---|---|---|---|---|
| 1 | view-front-left45 | front+side | 200 | 15.5s | ✅ 880×1184，184,175 B |
| 2 | view-back-left135 | side+back | 200 | 14.2s | ✅ 193,798 B |
| 3 | view-back-right225 | back+front | 200 | 14.2s | ✅ 181,188 B |
| 4 | view-right90 | front+back | 200 | 14.6s | ✅ 170,271 B |
| 5–9 | view-front-right315 / expr-calm / smile / shy / love（首跑） | front+hero | **400** | ~0.4s | ❌ `images[1]: jpeg data is truncated`，未出图 |
| 5–9 | 同上 5 张（修参考图后补跑） | front+hero | 200 | 13.6–21.3s | ✅ 全部出图（191,111 / 167,271 / 162,533 / 166,373 / 193,333 B） |

- 400 根因：本机参考图 ref-hero.jpg 在拷贝校验 md5 正确后
  被截断（177,770 → 146,944 B，原因未明，疑 WSL 文件系统/时钟异常，同期生成记录
  出现一次负耗时）。从旧目录恢复并 PIL
  重编码校验后补跑 5 张。
- 零重试口径说明：400 为入参校验失败、未生成图片，按接口惯例不应扣费（实际扣减未核）；
  补跑后成功总数仍为批准的 9 张、估算费用不变。若 Plan 对 400 也计费，
  上限多 5 × ¥0.143 ≈ ¥0.72，请主线知悉。
- 传输插曲（不计费）：传图多次被截断，后改本地拷贝；成品图拉回，
  sha256 前缀与生成记录逐张对齐。

## 逐张目视验收（9 张新图全尺寸看过，拼图 contact-sheet.jpg）

- `view-front-left45` ✅：左前 45°四分之三侧面朝画面左前方，脸同型同妆，
  蝴蝶结在她头右侧（画面右）与转体方向自洽；服装/鞋袜全齐，纯灰底全身完整。
- `view-back-left135` ✅：背偏左，看不到脸（左侧一点脸颊轮廓），长发垂背，
  上衣/百褶裙背面偏左侧，鞋跟朝向正确。⚠️ 小瑕疵：蝴蝶结显在画面左侧，
  严格推敲与她头右侧的锚点略有出入（与已有 left90 同类问题），不值得重出。
- `view-back-right225` ✅：背偏右，右侧一点侧脸轮廓，蝴蝶结大而清晰在朝镜头侧，
  服装背面一致，纯灰底全身完整。
- `view-right90` ✅：真 90°右侧面朝画面右、不回头，与已有 left90 成镜像对，
  蝴蝶结清晰，侧面轮廓/服装/鞋袜一致。
- `view-front-right315` ✅：右前 45°四分之三侧面朝画面右前方，脸锁住，
  蝴蝶结朝镜头侧清晰，服装全齐。
- `expr-calm` ✅：正面平静、嘴角放松不笑、平视镜头，与 view-front 同构图同 A-pose。
- `expr-smile` ✅：开怀笑、眼睛弯成月牙、露齿整齐，脸不漂。
- `expr-shy` ✅：脸颊明显红晕、低头垂眼抿笑，害羞成立。
  ⚠️ 小瑕疵：双臂比 A-pose 更贴身（引擎若做全身换图会有轻微姿态跳变，
  若只裁脸部区域无影响）。
- `expr-love` ✅：红晕+亮晶晶含情眼+甜笑，无爱心贴纸/比心手势。
  ⚠️ 小瑕疵：腮红偏饱和、呈两团圆形，略贴纸感，表情可读性没问题。

整体一致性：身高比例、裙长、发长、鞋袜 12 张一致；新图人物在画面中占比
与已有三视图接近（略小一丝，引擎对位时以脚底/头顶锚点校准即可）。

## 入库清单（assets/avatar25d/tangtang/，webp q82，880×1184）

| 文件 | 体积 B | 来源 |
|---|---|---|
| view-front.webp | 31,874 | 已有 apose-front.jpg 转码 |
| view-front-left45.webp | 35,104 | 新生成 |
| view-left90.webp | 27,160 | 已有 apose-side.jpg 转码 |
| view-back-left135.webp | 38,884 | 新生成 |
| view-back.webp | 38,996 | 已有 apose-back.jpg 转码 |
| view-back-right225.webp | 38,292 | 新生成 |
| view-right90.webp | 28,196 | 新生成 |
| view-front-right315.webp | 37,198 | 新生成 |
| expr-calm.webp | 37,106 | 新生成 |
| expr-smile.webp | 34,952 | 新生成 |
| expr-shy.webp | 36,576 | 新生成 |
| expr-love.webp | 37,890 | 新生成 |
| **合计** | **422,228** | 12 张 |

12 张 webp 均已本地解码校验（WEBP 880×1184）。本目录另有：
`contact-sheet.jpg`（1760×1878，12 格带标签）、9 张新图原图 jpg、
`gen-avatar25d.py` 生成脚本。

## 残差

- 费用为 1K 口径估算，Plan 实际扣减未核；5 次 400 若计费上限多约 ¥0.72（见过程账）。
- WSL 上 ref-hero 被截断原因未查明（恢复后正常）；WSL 时钟/文件系统建议主线留意。
- 分辨率 880×1184（1K 档）；要更高清需升 area 档另付费，未擅自升。
- 成年虚构角色全程穿衣；参考图仅仓内生成资产（apose 三视图 + tangtang hero），
  未用任何真人照片。
- 未改生产代码、未装机、未提交 git；引擎线按 `assets/avatar25d/tangtang/` 路径接。
