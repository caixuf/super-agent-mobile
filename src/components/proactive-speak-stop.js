// proactive-speak-stop —— 主动出声轻量停播入口（波5前置）
// 微信式去浮层卡后，出声中没有卡面「停止」钮，想立刻停播只能
// 点「暂停今天的主动」，粒度太粗。这里补一个出声期间才出现的
// 克制胶囊钮：挂 .phone 底部居中（tabbar/composer 上方），不进
// 消息列表/聊天页结构、不恢复浮层卡、不带亲密度等非好友信息；
// 出声结束（播完/停播/失败）装配层 hide 即摘除，不留常驻元素。
// 停播能力复用装配层已有 stop（__saVoice.stopSpeaking），本件
// 只管入口显隐与点击转发，不新造状态机。单例：新一句出声顶掉
// 旧句时只换绑 onStop，屏上永远至多一个钮。
import { el, iconEl } from './primitives.js';

let live = null; // { btn, onStop }

/** 出声开始：亮出「停止出声」钮。重复调用只换绑最新 onStop。 */
export function showProactiveSpeakStop({ onStop } = {}) {
  if (typeof onStop !== 'function') return { hide() {} };
  if (live?.btn.isConnected) {
    live.onStop = onStop;
    const entry = live;
    return { hide: () => { if (live === entry) hideProactiveSpeakStop(); } };
  }
  hideProactiveSpeakStop();
  const phone = document.querySelector('.phone') || document.body;
  const btn = el('button', 'proactive-speak-stop');
  btn.type = 'button';
  btn.setAttribute('aria-label', '停止出声');
  const ic = iconEl('pause', { size: 14, className: 'proactive-speak-stop__ic' });
  if (ic) btn.append(ic);
  btn.append(el('span', 'proactive-speak-stop__tx', '停止出声'));
  const entry = { btn, onStop };
  btn.addEventListener('click', () => {
    if (live !== entry) return; // 已被新一句换绑/已收起，旧钮不误停
    const cb = entry.onStop;
    hideProactiveSpeakStop(); // 先收入口再停播，点完即消失不等收尾
    cb();
  });
  live = entry;
  phone.append(btn);
  return { hide: () => { if (live === entry) hideProactiveSpeakStop(); } };
}

/** 出声结束/停播/失败：摘除入口（幂等）。 */
export function hideProactiveSpeakStop() {
  if (!live) return;
  live.btn.remove();
  live = null;
}
