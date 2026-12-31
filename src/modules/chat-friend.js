// 多好友聊天兼容层（线 B，2026-12-31）——线 A 接口未定前的约定真源。
//
// 【接口约定，线 A 接入时照此对齐，勿另造第二套】
// 1) 导航：shell.navigate('chat', { friendId }) 进入与某位好友的聊天；
//    hash 形态 #/chat/<friendId>（深链/刷新恢复）；返回消息列表
//    navigate('home') 即结束本次聊天，store.chatFriendId 清空。
//    不依赖 currentPersona 全局切换：进聊天不 setPreset，
//    全局当前形象只作 friendId 缺省时的兜底。
// 2) store 字段：chatFriendId（string|null）、chatFriend
//    （{id,name,initial,avatarSrc,sub,subOff}|null，装配层解析后写入，
//    壳顶栏只读它渲染标题/在线态）、chatPresence（string，
//    在线态文案覆盖，如「在线 · 正在听你说」，空则用 chatFriend.sub）。
// 3) 聊天 props（props.js chat 分支）：friendId、assistant（该好友
//    形象对象）、persona（该好友人设 prompt）、intimacy（该好友
//    相处档）、friends（[{id,name,avatarSrc}] 转发目标清单）、
//    toast。chat-stream 以 friendId 为线程键，每好友独立记录
//    （chat-threads 按 id 分线）；friendId 变化即换线载入。
// 4) 发送：composer onSend(text, images, { quote, voice })，
//    quote={name,text}|null（引用回复），voice={durationSec}|null
//    （语音条时长，真录音计时）；装配层 sendText 透传给
//    chat.send(text, images, opts)。
// 5) 线 A 若提供好友模型（friend 实体/列表接口），只需让装配层
//    resolveFriend(friendId) 返回同形对象、openConversation(friendId)
//    写 store 后 navigate，聊天侧零改动。

/** hash -> { route, friendId }。#/chat/lanjie -> chat+lanjie。 */
export function parseRouteHash(hash) {
  const raw = String(hash || '').replace(/^#\/?/, '');
  const [route, friendId] = raw.split(/[/?]/);
  return {
    route: route || null,
    friendId: route === 'chat' && friendId ? decodeURIComponent(friendId) : null,
  };
}

export function routeHash(route, friendId) {
  return route === 'chat' && friendId
    ? `#/chat/${encodeURIComponent(friendId)}`
    : `#/${route}`;
}

/**
 * 聊天顶栏在线态（屏 02/08/11/33/36）：离线 > 语音聆听 > 生成中 >
 * 借能力后台 > 夜桃深夜 > 她当前生活状态 > 默认在线。
 * lifeLine 为 alive.lifeNowFor(friendId).statusLine（真作息表）。
 */
export function presenceLine({
  online = true, listening = false, busy = false, delegateRunning = false,
  theme = 'xiaotao', lifeLine = '', fallbackSub = '在线',
} = {}) {
  if (!online) return '离线 · 话先存本地';
  if (listening) return '在线 · 正在听你说';
  if (busy) return '在线 · 正在想';
  if (delegateRunning) return '在线 · 贴身秘书';
  if (theme === 'nova') return '在线 · 深夜酒廊模式';
  if (lifeLine) return `在线 · ${lifeLine}`;
  return fallbackSub || '在线';
}

/**
 * 借能力任务卡模型（屏 11）：把胶囊消息（phase + line + footnote）
 * 收敛成结构卡 { title, phaseLabel, steps, footer }。
 * steps 只来自真实状态：已完成步由调用方传入的 stepLines
 * （工具回执逐行），无真步数时不编造 2/3，只报阶段。
 */
export function capsuleCardModel({ phase = '', line = '', stepLines = [] } = {}) {
  const title = {
    running: '借能力干活中', queued: '借能力排队中',
    'needs-you': '借能力 · 等你确认', done: '借能力 · 已办完',
    failed: '借能力 · 没办成', unknown: '借能力 · 状态未明',
    cleared: '借能力 · 已清账',
  }[phase] || '借能力干活中';
  const steps = (Array.isArray(stepLines) ? stepLines : [])
    .filter((s) => s && typeof s.label === 'string' && s.label.trim())
    .slice(0, 6)
    .map((s) => ({
      label: s.label.trim().slice(0, 80),
      state: ['done', 'running', 'todo'].includes(s.state) ? s.state : 'done',
    }));
  const doneCount = steps.filter((s) => s.state === 'done').length;
  const phaseLabel = steps.length
    ? `${phase === 'done' ? '已完成' : '进行中'} · ${doneCount}/${steps.length}`
    : { running: '进行中', queued: '排队中', 'needs-you': '等你确认',
        done: '已完成', failed: '没办成', unknown: '状态未明',
        cleared: '已清账' }[phase] || '进行中';
  return {
    title, phaseLabel, steps,
    body: steps.length ? '' : String(line || '').slice(0, 300),
    footer: phase === 'done' ? '后台任务 · 结果在上面'
      : '后台任务 · 可离开聊天，好了她会喊你',
  };
}

/** 生图进度（屏 07）：百分比是按约 8 秒的估算，封顶 92 不假报完成；
 *  elapsedSec 是真等待秒数，文案以它为准。 */
export function imageGenProgress(startedAt, now = Date.now()) {
  const elapsedSec = Math.max(0, Math.floor((now - startedAt) / 1000));
  const percent = Math.min(92, Math.max(4, Math.round((elapsedSec / 8) * 100)));
  return { elapsedSec, percent };
}

/** 语音条时长文案：12" / 0:07 / 12"（屏 02/08）。 */
export function voiceDurationLabel(sec) {
  const s = Math.max(1, Math.round(Number(sec) || 0));
  return `${s}″`;
}
export function voiceClockLabel(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
