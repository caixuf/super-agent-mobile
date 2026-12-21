// 选择性更新路由（评审 M3）：store 变化不再广播全部已装配组件。
// - 按 route 声明依赖的 store 字段，只有相关字段变化才标脏；
// - 隐藏屏只标脏，切入时才 update（不为看不见的屏全量重渲染）；
// - 可见屏正在编辑（焦点在输入控件内）时延后 update，失焦/切屏再 flush，
//   保护 memory/tasks/settings/connect 的编辑态与草稿不被冲掉；
// - props 数据签名不变时跳过 update（回调引用由装配层稳定化，签名只比数据）。
// 本模块不碰 DOM：isEditing 由装配层注入，纯逻辑可单测。

function signature(props) {
  try {
    return JSON.stringify(props, (k, v) => (typeof v === 'function' ? undefined : v));
  } catch {
    return null; // 循环引用等异常时不跳过，宁可多 update 一次
  }
}

export function createUpdateRouter({ getRoute, isEditing = () => false, schedule } = {}) {
  const raf = schedule || (fn => requestAnimationFrame(fn));
  const entries = new Map(); // route -> {handle, propsFor, deps:Set, dirty, lastSig}
  let queued = false;

  function deliver(route, entry) {
    const props = entry.propsFor();
    const sig = signature(props);
    entry.dirty = false;
    if (sig !== null && sig === entry.lastSig) return false;
    entry.lastSig = sig;
    try { entry.handle.update?.(props); } catch (e) { console.error(`[app] ${route}.update failed`, e); }
    return true;
  }

  function flushVisible() {
    queued = false;
    const route = getRoute();
    const entry = entries.get(route);
    if (!entry?.dirty) return;
    if (isEditing(route)) return; // 编辑中延后，flushRoute 在失焦时补
    deliver(route, entry);
  }

  return {
    register(route, handle, propsFor, deps) {
      entries.set(route, { handle, propsFor, deps: new Set(deps), dirty: false, lastSig: signature(propsFor()) });
    },
    unregister(route) { entries.delete(route); },
    /** store 变化通知：changed 为字段名数组。 */
    notify(changed) {
      let visibleDirty = false;
      for (const [route, entry] of entries) {
        if (changed.some(k => entry.deps.has(k))) {
          entry.dirty = true;
          if (route === getRoute()) visibleDirty = true;
        }
      }
      if (visibleDirty && !queued) { queued = true; raf(flushVisible); }
    },
    /** 切入某屏 / 编辑失焦时补 update；force 用于数据真源变化（主机/权限刷新）。 */
    flushRoute(route, { force = false } = {}) {
      const entry = entries.get(route);
      if (!entry) return false;
      if (force) entry.dirty = true;
      if (!entry.dirty) return false;
      if (route === getRoute() && isEditing(route) && !force) return false;
      return deliver(route, entry);
    },
    isDirty(route) { return !!entries.get(route)?.dirty; },
  };
}

/** 焦点是否落在某屏的编辑控件内（装配层注入用，document 可替换便于测试）。 */
export function editingInScreen(doc, route) {
  const active = doc?.activeElement;
  if (!active || active === doc.body) return false;
  const tag = String(active.tagName || '').toUpperCase();
  const editable = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active.isContentEditable;
  if (!editable) return false;
  const screen = doc.querySelector?.(`#screen-${route}`);
  return !!screen && typeof screen.contains === 'function' && screen.contains(active);
}
