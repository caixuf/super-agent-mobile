# 聊天内生成新形象全链（2026-12-24）
设计稿 report/xiaoxiaofei-persona-20261224/design.html 落地，main 009592c。
链路：聊天说「生成一个新形象，练剑小仙侠，叫小小飞」→ create_persona 工具（本地规则解析，疑问/否定不触发）→ 费用确认卡（1张约¥0.143，未确认零生图）→ 生图+人设包草稿落盘（状态机 proposed/generating/preview_ready/failed，生成中断标状态未明不自动重试，幂等不双花）→ 聊天预览卡（图+就她了/不要了）→ 按钮发放一次性令牌（绑草稿哈希，模型口头入库不算）→ 入库独立实体：独立聊天线、亲密度0、普通助理档、皮肤不变、voice_style 映射音色、形象墙自定义区切换/二次确认删除。
测试：定向 custom-persona 5/5（含取消零生图、幂等、无令牌拒入库、硬线拒），全量 1507/1507，build ok。
包：v1.5.6/code62，51,210,443B，sha256 75c9b523…ecd3，本地/公司机 certutil 一致；Release https://github.com/caixuf/super-agent-mobile/releases/tag/v1.5.6
残差：真机全链未验——发版时公司电脑 adb 无设备（手机未插线），包已传 C:\Users\20247\sam156.apk，插线即可覆盖装走聊天生成小小飞全链；照片辅助入口未接草稿管线；改一改/重画按钮未做（不要了后重新生成）；8.9放行≠达标；许可证待定。
