# v1.6.2 装机 + 贴贴包 v2.3.0 导入真机验（2026-12-25 13:18 CST 起）

设备 OnePlus 16（PYB110）USB 连公司电脑 caixuf2，Tailscale 代理 SSH + adb + WebView CDP。
只读插件包/亲密度状态、走设置页粘贴导入真路径，未看聊天记录，未卸载贴贴包。

## v1.6.2 装机 ✅
- 装前 v1.6.1/code67 → 覆盖装 v1.6.2/code68，保数据（firstInstallTime 2026-12-21 23:42:55 不变）
- APK 51,264,235 B，sha256 `8188b6c1…c90ad5c`，公司机 certutil 与本地一致
- 装机中 SSH 超时一次，复核版本确认已装上，未盲目重装

## 贴贴包 v2.3.0 首次导入 ✅ 但重启被降级 ❌（实锤 bug）
- 设置页粘贴导入：预览 v2.3.0、亲密度 999、规则 9 条、种子 26 条、话题 11 类
- 导入回执：种子记下 26 条，旧包种子覆盖清掉 23 条不叠加；八形象 companion
- force-stop 冷重启后：active 被自动降回内置 v2.2.5、种子记账 0
- 根因：`maybeAutoUpgradeTietie` 只比相等不比大小，本地更新版（2.3.0 > 内置 2.2.5）
  启动即被内置覆盖。导入白做。

## 修复（隔离 worktree，未碰并行线脏树）
- 分支 `fix/tietie-no-downgrade-20261225`，提交 `cc42668`：
  自动升级只升不降，本地更新版返回 `newer-local` 不抢
- 回归测试新增，定向 plugin-pack 11/11 PASS
- 候选包 v1.6.3/code69（未发 Release、未推 main）：51,477,104 B，
  sha256 `c8340c99…1129658`；构建补齐未入 git 的 embedding 模型、
  sherpa AAR、local-llm native 库，APK 内容与 v1.6.2 对账只差指纹名

## v1.6.3 装机 + 重新导入 + 冷重启粘性 ✅
- 覆盖装 Success，versionName 1.6.3/code69，firstInstallTime 不变保数据
- 重新粘贴导入 v2.3.0：种子记下 26 条，旧种子覆盖清 26 条不叠加
- force-stop 冷重启后复核：active 仍 v2.3.0、seedIds 26 不变（installedAt 未变）
- 八形象 xiaotao/lanjie/shuangxu/nuanjie/tu-er/xiao-emo/qingchun/tangtang
  全部 score=999、mode=companion

## 残差明说
- v1.6.3 是候选包未发 Release、修复分支未合 main；并行线脏树已有
  贴贴包 2.2.6 等改动，合并/发版需主聊对账版本号，避免双 1.6.3
- 自动升级装内置包时种子记账为 0 的现象（2.2.5 状态行）未深查：
  本轮导入路径记账正常 26 条；疑启动时 memory 未就绪/种子被吸收
- 真模型问答调教接招样本未跑（避聊天记录），待用户真聊反馈
- 清理：adb forward 已移除、stayon 已恢复、临时计划任务已删
