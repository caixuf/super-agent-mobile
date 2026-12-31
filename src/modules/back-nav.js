// back-nav — 系统返回键导航决策（纯逻辑可测）
// 口径：浮层先关 > 子页回上一页 > 首页双击退出（先提示）。
// 直接退桌面不人性化（用户 2026-12-31 原话），子页返回必须回上一页。
export function decideBack({ overlayOpen = false, subviewOpen = false, route = 'home', stack = [], lastExitAt = 0, now = 0, exitWindowMs = 2000 } = {}) {
  if (overlayOpen) return { action: 'close-overlay' };
  if (subviewOpen) return { action: 'subview-back' };
  const prev = [...stack].reverse().find((r) => r && r !== route);
  if (route !== 'home' && prev) return { action: 'navigate', route: prev };
  if (route !== 'home') return { action: 'navigate', route: 'home' };
  if (now - lastExitAt <= exitWindowMs && lastExitAt > 0) return { action: 'exit' };
  return { action: 'toast-exit' };
}

export function pushRoute(stack, route, max = 30) {
  if (!route || stack[stack.length - 1] === route) return stack;
  const next = [...stack, route];
  return next.length > max ? next.slice(next.length - max) : next;
}
