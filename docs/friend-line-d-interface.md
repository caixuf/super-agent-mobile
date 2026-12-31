# 线 D 接口约定（我的/设置/创建/资料 ↔ 线 A 消息列表）

定版口径（2026-12-31 用户改令）：UI 照微信布局密度，只换桃白配色；
亲密度/心动/专属/当前不许上表面列表——好友墙/我的表面像微信
通讯录与「我」，亲密度只放好友资料页深处。

## 创建好友完成（线 D 已落账）

`commitNewFriend()` 顺序：

1. `customPersonaStore.createDraft → updateDraft(preview_ready) →
   issueCommitToken → commitDraft`（人设包真源）
2. `friendPrefs.markAdded(persona.id, at)`（加入时间，排序键）
3. `appendProactiveMessage(localStorage, persona.id,
   {id:'friend-added-<id>', text:greetingForCustom(persona), at,
   kind:'friend-added'})` 第一条招呼进她的线程
4. `proactive.noteUnread(persona.id)` 未读 +1（custom_ 直通，
   不记到小桃头上；已修 proactive 的 resolvePersona 回落 bug）
5. 派发 `window` 事件 `sa:friend-added`
   `detail={personaId,name,greeting,at,greeted}`，并回调
   `props.onFriendAdded`（装配层可选接）

私密模式开着时不落招呼、不记未读，UI 明说。

## 线 A 消费约定

- 置顶/免打扰单真源（合并波统一）：线 E friend-model
  `conversationMeta()`。`friendPrefs` 只是 D 接口适配层，
  pinned/muted 读写直达 E，旧账一次性折入后只剩 addedAt；
  消息列表排序/灰点读 E meta，不再读第二份账。
- 通讯录墙排序：`friendPrefs.all()`（E 真源读数）+
  `sortByFriendPrefs(rows, prefs)`：置顶先，其余按
  `max(lastAt, addedAt)` 倒序——新好友招呼 at=addedAt，天然顶部。
- 免打扰：E meta `muted` 时不弹通知、角标降灰点；
  未读账照记（`proactive.unreadCounts().byBot[id]`），点开清。
- 加好友完成装配回调已接：`props.onFriendAdded` →
  assembly `onFriendAdded` 入 E friend 表 + 刷列表。
- 置顶行微信式灰底（`--bg-2`）。
- 资料入口：消息列表长按/点头像可传 `update({openProfileId})`
  给 avatar-picker，直达好友资料页。
- 表面列表不出现亲密度/心动/专属/当前陪伴字样与标记。

## 主题皮肤与好友解耦

皮肤（桃白/夜桃，`THEMES` xiaotao/nova）只换 App 颜色，
经 `onThemeChange` 单写权落 body[data-theme]；换皮肤不换好友、
不碰聊天/记忆。设置「陪伴设置/主题皮肤」文案明说；
青禾/雾蓝无真实主题，不摆假色卡。

## 残差

- 通话浮层：真计时 + 真 TTS 招呼 + 挂断停播；无双工 STT 循环，
  视频未开通并明说。
- 无账号体系，设置不摆假退出登录。
- 视觉精修等新设计稿（用户暂停令）；当前为微信密度功能排版。
