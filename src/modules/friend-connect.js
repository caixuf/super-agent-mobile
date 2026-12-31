// friend-connect —— 主动通知直达 + super-agent 借能力路由（线 E W5）
// - 通知：标题带她名字、deepLink xiaotao://chat/<friendId> 直达
//   她会话（原生 postCare 已带 personaId 深链，本模块给 JS 侧
//   payload/解析单源，A 线通知点击与冷启动共用 parse）。
// - 借能力：dispatch 带 friendId/friendName/purpose（metadata，
//   后端 bot 身份不变），终态文本只落回她会话（friend-model
//   message 表 + sa_chat_v1 线程双写同 id 去重），不串其他好友。
// - 离线降级明说：Tailscale/主机离线、未配对、鉴权失败分别给
//   人话，不假装已派；排队归 tool-layer 既有队列，本模块不另造。

import { createFriendStore, isFriendId } from './friend-model.js';
import { appendProactiveMessage } from './chat-threads.js';

export function friendDeepLink(friendId) {
  return isFriendId(friendId) ? `xiaotao://chat/${friendId}` : '';
}

/** 解析通知深链：xiaotao://chat/<id> / xiaotao://care/<id>（原生旧格式）
 *  / 裸 friendId。非法返回 null，不落默认好友冒充直达。 */
export function parseFriendDeepLink(input) {
  if (typeof input !== 'string' || !input.trim()) return null;
  const s = input.trim();
  const m = s.match(/^xiaotao:\/\/(?:chat|care)\/([a-zA-Z0-9_-]{1,64})(?:[/?#].*)?$/);
  if (m) return { friendId: m[1], route: 'chat', deepLink: friendDeepLink(m[1]) };
  if (isFriendId(s)) return { friendId: s, route: 'chat', deepLink: friendDeepLink(s) };
  return null;
}

/** 通知 payload 单源：标题=她名字（提醒类带后缀由调用方 title 覆盖时
 *  仍保证含她名字），personaId/friendId 双带兼容原生 postCare。 */
export function friendNotificationPayload({
  id, friendId, friendName, title, body, signal = '', muted = false,
} = {}) {
  const name = (typeof friendName === 'string' && friendName.trim())
    ? friendName.trim().slice(0, 32) : '';
  const rawTitle = typeof title === 'string' && title.trim() ? title.trim() : name;
  return {
    id: id || `care-${friendId}-${signal}`,
    signal,
    title: name && !rawTitle.includes(name) ? `${name}：${rawTitle}` : rawTitle,
    body: typeof body === 'string' ? body : '',
    personaId: friendId,
    friendId,
    friendName: name,
    muted: muted === true,
    deepLink: friendDeepLink(friendId),
  };
}

const OFFLINE_CODES = new Set([
  'connect/offline', 'connect/not-configured', 'connect/auth',
  'connect/pairing-expired', 'connect/pairing-invalid',
  'connect/pairing-rejected', 'connect/endpoint-missing',
  'connect/insecure-url', 'security/insecure-url', 'connect/weak-token',
]);

/** 离线/未连降级人话。state: connect.state 或错误 code。 */
export function offlineDegradeNotice(stateOrCode, friendName = '') {
  const who = friendName ? `${friendName}这边` : '这边';
  switch (stateOrCode) {
    case 'connect/not-configured':
    case 'not-configured':
      return `${who}还没连上你的电脑（没配对），借能力暂时办不了；聊天和记忆本地照常，去「连接」配对后我再派`;
    case 'connect/auth':
    case 'auth-failed':
      return `${who}连电脑的鉴权失效了，借能力先不派，免得白等；重新配对后我再办，聊天本地照常`;
    case 'connect/pairing-expired':
    case 'connect/pairing-invalid':
    case 'connect/pairing-rejected':
      return `${who}和电脑的配对过期/被拒了，借能力暂时办不了；重新配对后我再派`;
    default:
      return `${who}暂时连不上你的电脑（多半是 Tailscale 没连上或主机离线），借能力这件先没派出去、不会假装办完；聊天和记忆本地照常，连上后喊我重派`;
  }
}

export const isOfflineError = (e) => !!e && OFFLINE_CODES.has(e.code || e.error || '');

/**
 * 借能力并把结果回她会话。
 * connect: {dispatch, configured?, state?}（connect.js 工厂产物）
 * 返回 {ok, friendId, text?, cards?, appended, offline?, notice?}
 * 失败不落假消息；成功但无文本（只有卡）明说 appended:false。
 */
export function createFriendDelegate({
  connect, storage, now = () => Date.now(), allowPersist = () => true,
} = {}) {
  const store = createFriendStore({ storage, now });
  return {
    async delegateForFriend({
      friendId, friendName = '', purpose = '', text, messages,
      onEvent, signal, viewingFriendId = '',
    } = {}) {
      if (!isFriendId(friendId)) {
        return { ok: false, reason: 'bad-friend-id', notice: '没说清是替哪位好友借能力，先不派' };
      }
      if (!connect || typeof connect.dispatch !== 'function') {
        return { ok: false, offline: true, friendId,
          notice: offlineDegradeNotice('connect/not-configured', friendName) };
      }
      if (connect.configured === false) {
        return { ok: false, offline: true, friendId,
          notice: offlineDegradeNotice('connect/not-configured', friendName) };
      }
      if (connect.state === 'auth-failed') {
        return { ok: false, offline: true, friendId,
          notice: offlineDegradeNotice('connect/auth', friendName) };
      }
      let res;
      try {
        res = await connect.dispatch({
          text, messages, onEvent, signal,
          friendId, friendName, purpose: purpose || text,
        });
      } catch (e) {
        if (isOfflineError(e)) {
          return { ok: false, offline: true, friendId, code: e.code,
            notice: offlineDegradeNotice(e.code, friendName) };
        }
        return { ok: false, friendId, code: e?.code || '',
          notice: `借能力没办成：${e?.message || e}，结果没落进${friendName || '她'}的会话` };
      }
      const resultText = typeof res?.text === 'string' ? res.text.trim() : '';
      if (!resultText) {
        return { ok: true, friendId, text: '', cards: res?.cards || [],
          appended: false,
          notice: '后台受理了但没回文本结果，进度看任务卡，我没往会话里塞假消息' };
      }
      const at = now();
      const msgId = `delegate-${friendId}-${at}`;
      let appended = false;
      let appendReason = '';
      if (allowPersist(friendId) === true) {
        // 六表 message + 旧聊天线程双写同 id：新旧列表都看得到，去重防双份
        const r1 = store.appendMessage(friendId, {
          id: msgId, role: 'assistant', body: resultText, ts: at,
          footnote: '借后台能力办的', delegate: true,
        }, { unreadDelta: viewingFriendId === friendId ? 0 : 1 });
        appended = !!(r1.ok && (r1.value?.added || r1.added));
        appendReason = r1.reason || r1.value?.reason || '';
        try {
          const r2 = appendProactiveMessage(storage, friendId,
            { id: msgId, text: resultText, at, kind: 'delegate' },
            { allowPersist: true });
          if (r2.added) appended = true;
        } catch { /* 线程写失败六表已落，appended 口径不变 */ }
      } else {
        appendReason = 'not-allowed';
      }
      return {
        ok: true, friendId, text: resultText, cards: res?.cards || [],
        appended, appendReason,
        notice: appended
          ? `办好了，结果已经回到${friendName || '她'}的会话里`
          : `办好了，但结果没能落进${friendName || '她'}的会话（${appendReason || '落盘失败'}），原文在这里别丢`,
      };
    },
  };
}
