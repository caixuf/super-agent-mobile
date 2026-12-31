# 多好友数据层接口（线 E W3-W5，2026-12-31）

研究报告第 3-4 节六表 + 迁移 + 会话机制 + 主动/联调的数据层落地。
A-D 线只经下列 API 接，不直接摸 `sa_friend_model_v1` 原文。

## 六表（`src/modules/friend-model.js`）

落盘一键 `sa_friend_model_v1`（WebView 无 SQL，表以数组/映射存）：
`friend[] / conversation{friendId} / message[] / memory[] /
intimacy{friendId} / moment[]`，字段 camelCase（friendId/createdAt…）。
备份键 `sa_friend_model_backup_v1`。两键已登记清痕清单
（session+all，含聊天副本不清会复活）。

```js
import { createFriendStore } from '../modules/friend-model.js';
const store = createFriendStore({ storage: localStorage });
store.isMigrated()                 // 未迁移先跑 migrateFriends
store.listFriends({includeArchived}) / getFriend(id)
store.upsertFriend(raw, {overwrite}) // 同 id 默认合并补缺不覆盖
store.archiveFriend(id) / restoreFriend(id)
store.deleteFriend(id)             // 级联删聊天/记忆/动态/亲密度，返回计数
store.messagesFor(id) / appendMessage(id, msg, {unreadDelta}) // 同 id 去重
store.searchMessages(q, {privateMode}) // [{friendId,messageId,messageIndex,locate}]
store.intimacyOf(id) / setIntimacy(id, patch)
store.memoriesFor(id)              // 她专属 + 共享（friendId=null）
store.momentsFor(id)
store.counts()                     // 对账计数
```

## W3 迁移（`src/modules/friend-migrate.js`）

启动时（消息列表首渲染前）由装配层调用一次，幂等：

```js
import { migrateFriends } from '../modules/friend-migrate.js';
const r = migrateFriends({
  storage: localStorage,
  presets: ASSISTANT_PRESETS,              // 头像/标签真源
  memoryItems: [...memory.list('active'), ...memory.list('candidate')],
});
// r.ok / r.already / r.counts / r.notice / r.exportJson / r.filename
// 失败 r.ok=false + r.error 人话（已自动回滚，旧键未动），UI 明说
```

- persona 逐行变 friend（预设+自定义+未知 id 建 orphan，消息不丢）；
  聊天回填 friendId，无归属旧聊天归小桃；`currentPersona` 只用于
  首次置顶她，之后无「当前形象」概念。
- 迁移前备份落 `sa_friend_model_backup_v1` + `exportJson` 供保存/分享
  （头像大图只记校验和不复制，配额纪律）；备份写不下中止不动数据。
- 对账：好友数/消息总数+逐好友/亲密度逐好友一致才过，落盘回读再对；
  坏动态/坏记忆行计数明说（droppedMoments/droppedMemories）。
- 没注入 `memoryItems` 时 `memorySkipped=true` 明说，记忆真源未动。
- 显式回滚 `rollbackFriendMigration({storage})`（用户确认后才调，
  会覆盖迁移后写进旧键的数据）。

### 贴贴包 v2.3.0 = 批量加好友

包格式新增可选 `friends[]`（每项 id/friendId/name/tagline/voice/
persona/anchor/mode/intimacyScore 白名单）与 `memorySeeds[].friendId`；
旧包无 friends 时按八预设展开。导入两步都做才算完成：

```js
import { planTietieFriendImport, applyTietieFriendImport }
  from '../modules/friend-migrate.js';
const plan = planTietieFriendImport(packJson, { storage: localStorage });
// plan.newFriends / plan.conflicts / plan.requiresConfirmation / plan.notice
// 有冲突先给用户看 plan.notice 确认，再：
applyTietieFriendImport({ storage: localStorage, pack: packJson, confirmMerge: true });
// 同 id 合并：现有聊天保留、亲密度取大、资料补缺、种子去重
// 之后照旧 installPluginPack（人设深度/主动/语音）
```

## W4 会话机制

store 侧（左滑/长按菜单调用）：`setPinned / setMuted / setDraft /
clearDraft / archiveConversation / restoreConversation / markUnread /
markRead / addUnread / conversationMeta()`。

列表侧 `buildConversations({personas, threads, unreadByBot,
conversationMeta, includeArchived, privateMode})` 行字段新增：
`friendId, pinned, muted, draft, hasDraft, previewKind('draft'|'message'|'empty'),
markedUnread, badge('count'|'dot'|'none'), archived`。
排序置顶区在上（后置顶在前）其余按最后消息倒序；草稿预览
`[草稿] …` 优先（UI 按 previewKind 染红）；免打扰 badge='dot' 灰点；
归档默认不进列表。assembly 已接 conversationMeta 真源。

搜索 `buildSearchIndex` 聊天命中带 `locate:{friendId,messageId,index}`，
`searchIndex` 命中带 `highlights:[{start,end}]` 供高亮；点命中进她
会话按 messageId/index 滚到那条。私密模式索引为空、草稿不露。

## W5 主动与联调

`createProactive` 设置新增每好友独立主动（全局每日上限仍在）：

```js
proactive.updateSettings({ friends: { [friendId]: {
  enabled: true, dailyCap: 2, muted: false } } });
proactive.friendSettings(friendId)
proactive.ledger() // 新增 byFriend:{id:{sentToday,dailyCap,enabled,muted}}
```

- evaluate 输入带 `friendName`（自定义好友标题带她名字）、`muted`、
  `friendDailyCap` 可覆盖设置；harem 候选同字段透传。
- 拦截 reason 新增 `friend-disabled / friend-daily-cap / muted-friend`
  （免打扰普通主动不发，提醒/日程照发带 muted 标记给投递层静默）。
- 投递/result 带 `friendId, deepLink:'xiaotao://chat/<id>', muted`；
  自定义/导入好友未读/日志按自己 id 分账，不塌回小桃。

通知直达与借能力（`src/modules/friend-connect.js`）：

```js
import { parseFriendDeepLink, friendNotificationPayload,
  createFriendDelegate, offlineDegradeNotice } from '../modules/friend-connect.js';
parseFriendDeepLink('xiaotao://chat/lanjie') // {friendId, route:'chat'}
friendNotificationPayload({friendId, friendName, title, body}) // 标题含她名字
const delegate = createFriendDelegate({ connect, storage: localStorage });
await delegate.delegateForFriend({ friendId, friendName, purpose, text,
  viewingFriendId });
// dispatch 请求体 metadata:{source,friend_id,friend_name,purpose}，
// 后端 bot 身份不变、messages 不塞私密上下文；终态文本只落回她会话
// （六表+sa_chat_v1 双写同 id 去重），离线返回 offline+notice 人话
// （Tailscale/未配对/鉴权分开说），不假装已派、不落假消息。
```

## 未接线项（合并波处理）

- 启动自动迁移调用点（装配层首渲染前 + 失败 toast + 导出保存入口）；
- 左滑/长按菜单、草稿输入回填、搜索定位滚动、资料页开关的 UI（A/B/D 线）；
- 原生 postCare 静默投递（muted 字段已随行，旧原生忽略未知字段）；
- 后端 metadata 消费（旧主机忽略，结果路由本机已保证回她会话）。
