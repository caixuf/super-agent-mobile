// greeting-card —— 主动问候卡（进 App/回前台，她先开口）
// 浮在 tabbar 上方：头像+名字+问候句+情境 chips；点卡去聊天，
// 关闭钮或 9 秒自动收起。不抢焦点、不挡输入（pointer 只在卡面）。
import { el, iconEl } from './primitives.js';

let live = null;

export function showGreetingCard({ name, avatarSrc, body, chips = [], onTap } = {}) {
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
  const close = el('button', 'greeting-card__close');
  close.type = 'button';
  close.setAttribute('aria-label', '收起问候');
  close.append(iconEl('x', { className: 'greeting-card__close-ic' }));
  card.append(img, tx, close);
  phone.append(card);
  requestAnimationFrame(() => card.classList.add('is-in'));

  const timer = setTimeout(() => dismissGreetingCard(), 9000);
  timer?.unref?.();
  live = { card, timer };
  close.addEventListener('click', (e) => { e.stopPropagation(); dismissGreetingCard(); });
  card.addEventListener('click', () => {
    dismissGreetingCard();
    if (typeof onTap === 'function') onTap();
  });
  return { dismiss: dismissGreetingCard };
}

export function dismissGreetingCard() {
  if (!live) return;
  clearTimeout(live.timer);
  const { card } = live;
  live = null;
  card.classList.remove('is-in');
  card.classList.add('is-hidden');
  setTimeout(() => card.remove(), 240)?.unref?.();
}
