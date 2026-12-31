// chat-import — 导入聊天记录生成人设（屏 25，线 D）。
// 本地解析微信/QQ 导出的 txt/html，提炼说话风格草稿；
// 记录只在本机内存里过一遍，不上传、不落盘（调用方解析完即弃原文）。
// 纯函数可测：parseChatRecord(text) -> 统计；personaDraftFromRecord(stats)
// -> {summary, personaText}，用户确认/改完才进创建流程。

const MAX_LINES = 20000;
const SYSTEM_NOISE = /撤回了一条消息|拍了拍|加入了群聊|退出了群聊|系统消息|以上是打招呼的内容|图片|表情|语音|视频|文件|位置|红包|转账/u;

/** 去 HTML 标签与实体，只留文本行。 */
export function stripHtml(text) {
  return String(text || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '\n')
    .replace(/<style[\s\S]*?<\/style>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

const HEAD_PATTERNS = [
  /^\[?\d{4}[-/]\d{1,2}[-/]\d{1,2}[ T]\d{1,2}:\d{2}(?::\d{2})?\]?\s+([^:：]{1,30})[:：]?\s*$/,
  /^([^:：]{1,30})\s+\d{4}[-/]\d{1,2}[-/]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?\s*$/,
  /^\[?\d{4}[-/]\d{1,2}[-/]\d{1,2}[ T]\d{1,2}:\d{2}(?::\d{2})?\]?\s+([^:：]{1,30})[:：]\s*(.+)$/,
  /^([^:：]{1,20})[:：]\s*(.+)$/,
];

function cleanMsg(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

export function parseChatRecord(rawText) {
  const text = stripHtml(rawText);
  const lines = text.split(/\r?\n/).slice(0, MAX_LINES);
  const bySpeaker = new Map();
  let current = null;
  let total = 0;
  const push = (name, msg) => {
    const m = cleanMsg(msg);
    if (!m || m.length > 500 || SYSTEM_NOISE.test(m)) return;
    if (!bySpeaker.has(name)) bySpeaker.set(name, []);
    bySpeaker.get(name).push(m);
    total += 1;
  };
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    let matched = false;
    for (let i = 0; i < HEAD_PATTERNS.length; i++) {
      const m = line.match(HEAD_PATTERNS[i]);
      if (!m) continue;
      if (i === 3 && /[\s，。！？、；,.!?;]/.test(m[1])) continue;
      current = cleanMsg(m[1]);
      if (m[2]) push(current, m[2]);
      matched = true;
      break;
    }
    if (!matched && current) push(current, line);
    else if (!matched && !current) push('', line);
  }
  const speakers = [...bySpeaker.entries()]
    .filter(([, msgs]) => msgs.length)
    .map(([name, msgs]) => {
      const lens = msgs.map((m) => m.length);
      const freq = new Map();
      for (const m of msgs) {
        if (m.length >= 2 && m.length <= 8) freq.set(m, (freq.get(m) || 0) + 1);
        const head = m.slice(0, 3);
        if (head.length === 3) freq.set(head, (freq.get(head) || 0) + 0.5);
      }
      const catchphrases = [...freq.entries()]
        .filter(([, n]) => n >= 3)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([s]) => s);
      return {
        name: name || '她',
        count: msgs.length,
        avgLen: Math.round(lens.reduce((a, b) => a + b, 0) / msgs.length),
        shortRatio: Math.round(
          (msgs.filter((m) => m.length <= 15).length / msgs.length) * 100) / 100,
        questionRatio: Math.round(
          (msgs.filter((m) => /[?？]$/.test(m)).length / msgs.length) * 100) / 100,
        catchphrases,
        samples: msgs.slice(0, 3),
      };
    })
    .sort((a, b) => b.count - a.count);
  const target = speakers.find((s) => !/^(我|me|myself)$/i.test(s.name))
    || speakers[0] || null;
  return { total, speakers, target };
}

export function personaDraftFromRecord(stats) {
  const t = stats?.target;
  if (!t || !t.count) {
    return { ok: false, error: '没从这份记录里读出说话风格，换一份导出的 txt/html 再试' };
  }
  const style = [];
  style.push(t.shortRatio >= 0.6 ? '说话短句连发，一句一个意思' : '说话不紧不慢，一次说清一件事');
  if (t.questionRatio >= 0.2) style.push('爱反问逗他，不自说自话');
  if (t.catchphrases.length) {
    style.push(`口头禅有「${t.catchphrases.slice(0, 3).join('」「')}」，自然带出来别硬塞`);
  }
  style.push('关心人先问日常小事，再谈正事');
  const summary = `${t.name} · ${t.count} 条消息 · 平均 ${t.avgLen} 字`
    + (t.catchphrases.length ? ` · 口头禅「${t.catchphrases[0]}」` : '');
  return {
    ok: true,
    name: t.name === '她' ? '' : t.name.slice(0, 12),
    summary,
    concept: `从聊天记录里走出来的她：${style.join('；')}。`,
    personality: style.join('；'),
  };
}
