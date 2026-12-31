// 发现页（微信式，设计稿 05）：分组行入口，朋友圈有新动态只亮红点。
// 只放真入口：朋友圈/搜一搜/记忆/日程/贴身秘书/连接主机，不造假功能行。
import { el, iconEl } from './primitives.js';

export function mountDiscover(root, props) {
  if (!root) throw new Error('mountDiscover: 挂载点不存在');
  let p = props || {};
  root.classList.add('discover');

  function row({ icon, label, goto, action, dot, tone }) {
    const b = el('button', 'discover-row m-press-soft');
    b.type = 'button';
    b.dataset.action = action || 'goto';
    if (goto) b.dataset.goto = goto;
    b.setAttribute('aria-label', dot ? `${label}，有新动态` : label);
    const ic = el('span', `discover-row__ic discover-row__ic--${tone || 'rose'}`);
    ic.append(iconEl(icon, { size: 22, strokeWidth: 1.7 }));
    b.append(ic, el('span', 'discover-row__label', label));
    if (dot) {
      const d = el('i', 'discover-row__dot');
      d.setAttribute('aria-hidden', 'true');
      b.append(d);
    }
    b.append(iconEl('chevron-right', { size: 18, className: 'discover-row__chev', strokeWidth: 1.7 }));
    return b;
  }

  function render() {
    const c = p.counts || {};
    const groups = [
      [{ icon: 'image', label: '朋友圈', goto: 'moments', dot: (c.momentsUnread || 0) > 0, tone: 'rose' }],
      [{ icon: 'search', label: '搜一搜', action: 'search', tone: 'plum' }],
      [
        { icon: 'heart', label: '记忆', goto: 'memory', tone: 'rose' },
        { icon: 'calendar', label: '日程提醒', goto: 'tasks', tone: 'gold' },
        { icon: 'bell', label: '贴身秘书', goto: 'secretary', tone: 'plum' },
      ],
      [{ icon: 'monitor', label: '连接主机', goto: 'connect', tone: 'ink' }],
    ];
    root.replaceChildren(...groups.map((g) => {
      const sec = el('section', 'discover-group');
      sec.append(...g.map(row));
      return sec;
    }));
  }

  function onClick(e) {
    const b = e.target.closest('button[data-action]');
    if (!b || !root.contains(b)) return;
    if (b.dataset.action === 'search') { p.onSearch?.(); return; }
    if (b.dataset.goto) p.onGoto?.(b.dataset.goto);
  }
  root.addEventListener('click', onClick);
  render();
  return {
    update(next) { p = { ...p, ...(next || {}) }; render(); },
    destroy() { root.removeEventListener('click', onClick); root.replaceChildren(); root.classList.remove('discover'); },
  };
}
