// greeting-card —— 主动问候卡（进 App/回前台，她先开口）
// 浮在 tabbar 上方：头像+名字+问候句+情境 chips；点卡去聊天，
// 关闭钮或 9 秒自动收起。卡只是入口：这句话已落进她的聊天流，
// 收起不蒸发。foot 简化一行（今天第几次）+「暂停今天」一键停，
// 账本细节在形象页。触摸/聚焦卡面暂停 9 秒计时（正在看不收走），
// 移开/失焦后重新计时。出声时卡面明示正在说+路由诚实口径
// （连着耳机只说连着、走哪条以系统为准，不冒充耳机里）
// + 停止钮；关卡即停播（onDismiss 由装配层停 TTS）。
// 不抢焦点、不挡输入（pointer 只在卡面）。
import { el, iconEl } from './primitives.js';

let live = null;
const AUTO_DISMISS_MS = 9000;

export function showGreetingCard({
  name, avatarSrc, body, chips = [], foot = '', note = '',
  onTap, onPause, onDismiss,
} = {}) {
  dismissGreetingCard();
  const phone = document.querySelector('.phone') || document.body;
  const card = el('section', 'greeting-card');
  card.setAttribute('role', 'status');
  card.setAttribute('aria-label', `${name || '她'}的主动问候`);
  const img = el('img', 'greeting-card__img');
  img.alt = '';
  if (avatarSrc) img.src = avatarSrc;
  const tx = el('div', 'greeting-card__tx');
  const head = el('div', 'greeting-card__head');
  head.append(el('b', 'greeting-card__name', name || ''),
    el('span', 'greeting-card__tag', '主动问候'));
  tx.append(head, el('p', 'greeting-card__body', body || ''));
  if (chips.length) {
    const row = el('div', 'greeting-card__facts');
    for (const c of chips) row.append(el('span', 'greeting-card__fact', c));
    tx.append(row);
  }
  // 出声行（装配层 setSpeaking 点亮）：正在说·路由 + 停止钮；
  // 出声失败 setSpeakFailed 明说原因，不静默。
  const speakRow = el('div', 'greeting-card__speak');
  speakRow.hidden = true;
  const speakLabel = el('span', 'greeting-card__speak-label', '');
  const stopBtn = el('button', 'greeting-card__speak-stop', '停止');
  stopBtn.type = 'button';
  stopBtn.setAttribute('aria-label', '停止朗读这句主动问候');
  speakRow.append(speakLabel, stopBtn);
  tx.append(speakRow);
  if (note) tx.append(el('p', 'greeting-card__note', note));
  if (foot || typeof onPause === 'function') {
    const footRow = el('div', 'greeting-card__foot');
    if (foot) footRow.append(el('span', 'greeting-card__ledger', foot));
    if (typeof onPause === 'function') {
      const pause = el('button', 'greeting-card__pause', '暂停今天');
      pause.type = 'button';
      pause.setAttribute('aria-label', '暂停今天的主动问候');
      pause.addEventListener('click', (e) => {
        e.stopPropagation();
        dismissGreetingCard();
        onPause();
      });
      footRow.append(pause);
    }
    tx.append(footRow);
  }
  const close = el('button', 'greeting-card__close');
  close.type = 'button';
  close.setAttribute('aria-label', '收起问候');
  close.append(iconEl('x', { className: 'greeting-card__close-ic' }));
  card.append(img, tx, close);
  phone.append(card);
  requestAnimationFrame(() => card.classList.add('is-in'));

  // 9 秒自动收起；触摸/悬停/聚焦期间暂停计时（正在看/正要操作），
  // 离开后重新计满 9 秒。出声期间同样不收走（停播钮要够得着）。
  let timer = null;
  let speaking = false;
  // 出声终态（播完/用户停/失败）：终态后异步回填的路由不许
  // 把「正在说」行复活；一张卡只念一句，终态即封口。
  let speakDone = false;
  const armTimer = () => {
    clearTimeout(timer);
    timer = setTimeout(() => dismissGreetingCard(), AUTO_DISMISS_MS);
    timer?.unref?.();
    if (live) live.timer = timer;
  };
  const holdTimer = () => { clearTimeout(timer); timer = null; if (live) live.timer = null; };
  live = { card, timer: null, onDismiss };
  armTimer();
  for (const ev of ['pointerdown', 'touchstart', 'mouseenter', 'focusin']) {
    card.addEventListener(ev, holdTimer);
  }
  for (const ev of ['pointerup', 'touchend', 'mouseleave', 'focusout']) {
    card.addEventListener(ev, () => { if (!speaking) armTimer(); });
  }
  stopBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    speaking = false;
    speakDone = true;
    speakRow.hidden = true;
    if (typeof live?.onStopSpeak === 'function') live.onStopSpeak();
    armTimer();
  });
  close.addEventListener('click', (e) => { e.stopPropagation(); dismissGreetingCard(); });
  card.addEventListener('click', () => {
    dismissGreetingCard();
    if (typeof onTap === 'function') onTap();
  });
  return {
    dismiss: dismissGreetingCard,
    /** 出声开始/路由回填：route='speaker'|'headset'|'unknown'。
     *  诚实口径：原生只测得到连没连耳机，测不到媒体流实际
     *  走哪条——连着耳机明说以系统为准，不冒充「耳机里」。 */
    setSpeaking({ route = 'unknown', onStop } = {}) {
      if (!live || live.card !== card || speakDone) return;
      speaking = true;
      live.onStopSpeak = onStop;
      holdTimer();
      speakLabel.textContent = route === 'headset'
        ? '正在说 · 连着耳机，走哪条以系统为准'
        : route === 'speaker' ? '正在说 · 没连耳机，扬声器出声'
          : '正在说 · 扬声器或耳机以系统为准';
      stopBtn.hidden = false;
      speakRow.hidden = false;
    },
    /** 出声结束（播完）：收起出声行，恢复自动收起计时。 */
    setSpoken() {
      if (!live || live.card !== card) return;
      speaking = false;
      speakDone = true;
      speakRow.hidden = true;
      armTimer();
    },
    /** 出声失败明说（模型没下好等），不静默 console；
     *  用户已停播后迟到的失败不复活出声行。 */
    setSpeakFailed(message) {
      if (!live || live.card !== card || speakDone) return;
      speaking = false;
      speakDone = true;
      speakLabel.textContent = message || '没能出声，文字在聊天里';
      stopBtn.hidden = true;
      speakRow.hidden = false;
      armTimer();
    },
  };
}

export function dismissGreetingCard() {
  if (!live) return;
  clearTimeout(live.timer);
  const { card, onDismiss } = live;
  live = null;
  // 关卡即停播：装配层 onDismiss 停 TTS（点卡进聊天/暂停/自动收起同口径）
  try { onDismiss?.(); } catch { /* 停播失败不挡收卡 */ }
  card.classList.remove('is-in');
  card.classList.add('is-hidden');
  setTimeout(() => card.remove(), 240)?.unref?.();
}
