// 选择性更新路由（评审 M3）：store 变化不再广播全部已装配组件。
// - 按 route 声明依赖的 store 字段，只有相关字段变化才标脏；
// - 隐藏屏只标脏，切入时才 update（不为看不见的屏全量重渲染）；
// - 可见屏正在编辑（焦点在输入控件内）时延后 update，失焦/切屏再 flush，
//   保护 memory/tasks/settings/connect 的编辑态与草稿不被冲掉；
// - props 数据签名不变时跳过 update（回调引用由装配层稳定化，签名只比数据）；
// - 切入屏无条件签名比对（R2 N2）：派生快照（秘书/首页/连接）不在 store deps
//   里，数据真源变了而 store 没变时，flushRoute 也能把新快照送进去，签名
//   去重保证没变时零 update，成本只是一次 propsFor；
// - focusout flush 防 click 竞态（R2 N3 + R3 残洞收口）：relatedTarget 仍在
//   屏内、或为 null（iOS Safari 点按钮不聚焦的常态，click 还没落）时都延
//   一帧再 flush；延帧 deliver 前复查 isEditing，用户已重新聚焦输入框则
//   继续延后不冲编辑态；force 只绕过签名外的「切入即比对」门，不绕编辑
//   保护、也不绕 click 竞态延帧（R4 工程：force+relatedTarget 在屏内
//   曾同步 deliver 吞 click）——force 时正在编辑同样延后并标脏，
//   失焦/切屏补送（数据不丢，只是延一帧）；
// - 异步来源 force（R6 条件 5）：生产四处 force（主机/权限/秘书 drain/
//   清痕后全屏）都是异步刷新落点，用户可能正点屏内按钮，装配层统一
//   传 deferFrame+screenEl 延一帧 deliver，click 先落；只传
//   {force:true} 的同步调用保持同步语义（单测/切入补送依赖）。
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
    /**
     * 切入某屏 / 编辑失焦时补 update；force 用于数据真源变化（主机/权限刷新）。
     * N2：不再以 dirty 为门——切入即签名比对，派生快照变化也能更新；
     * 签名未变 deliver 内部跳过，重复 flush 零成本。
     * N3：传 relatedTarget + screenEl 且焦点仍落屏内时，延一帧 flush，
     * 让 click 先完成（装配层 onFocusOut 透传 e.relatedTarget 与屏元素）。
     * R6：deferFrame=true（异步来源 force 的生产形态）无条件延一帧，
     * 不依赖 relatedTarget 猜测用户是否正点按——异步落点与点按相撞
     * 时重渲染换掉按钮节点会吞 click，延帧后补送不丢数据。
     */
    flushRoute(route, { force = false, relatedTarget = null, screenEl = null, fromFocusOut = false, deferFrame = false } = {}) {
      const entry = entries.get(route);
      if (!entry) return false;
      const editingNow = () => route === getRoute() && isEditing(route);
      if (editingNow()) {
        entry.dirty = true; // 编辑中延后（含 force），失焦/切屏再补
        return false;
      }
      // relatedTarget 在屏内（正点屏内按钮）或 focusout 时为 null
      // （iOS 点按钮不聚焦，click 尚未落）：延一帧，deliver 前复查编辑态。
      const focusRace = deferFrame || (relatedTarget
        ? !!screenEl?.contains?.(relatedTarget)
        : (fromFocusOut || screenEl != null)); // screenEl 在 focusout/force 路径传，null relatedTarget 同延帧
      if (focusRace) { // force 也不绕 click 竞态延帧（R4）
        raf(() => {
          if (entries.get(route) !== entry) return;
          if (editingNow()) { entry.dirty = true; return; }
          deliver(route, entry);
        });
        return false;
      }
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
