# OpenDesign 中国站配置终局（2026-12-25 夜）

- 预设：供应商目录第 16 家 `opendesign-cn`，base `https://api.opendesign.cn/v1`，OpenAI 兼容，填 key 自动发现；main `cd23ced` 已推 origin，key 不进仓/报告/日志。
- 模型清单真测 35 个：聊天 26（DeepSeek V4/V4.1 Flash 多模态、GLM 5.2/5.3/5.4、Kimi K2.7/K3 系、MiniMax M3/M4、Qwen3.7/3.8/4、MiMo V2.6、hy4）、生图 3（Seedream 5.0-flash/5.0-pro/5.5）、视频 6（Seedance 2.0/2.5/2.5-flash/2.6、Wan 2.7/3.0）。
- 生图/视频可见性：清单内可见；小桃生图链路未适配这家接口（预设明说），视频生成链路未接，未真生成扣费。
- 打包：v1.6.19/code85，APK 51,964,349 B，sha256 `021f9377…`，全量 npm test PASS；家里并行分段下载 sha 一致后 WiFi adb 覆盖装 Success 保数据，未发 Release。
- 真机配置：CDP 驱动设置页选 OpenDesign 中国站、填 key、测试连接、保存（按钮已保存），当前模型 `deepseek-v4.1-flash-eco`；聊天真发一句真回一句。
- 道具可选口径：代码默认 `none`（无道具），道具栏主动选才启用、可切回无；真机存量选择原为 massager 已重置 none，互动页点按后 prop overlay `isOn=false`，默认摸摸无道具出现。
- 残差：Seedream 生图/Seedance 视频生成链路未接；识图真样本未跑；key 贴过聊天建议用户轮换。
