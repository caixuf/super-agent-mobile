// 只读视图共享件（R14 架构 P3 抽件）：readOnlyUiView 原寄居
// C15 connect 容器，R14 深冻结记忆增量使 connect.js 破 800 行
// 门禁，按架构席记账抽为独立共享件，connect 只 import+再导出
// 保旧口径。零依赖原生 ESM，不引用 token/DOM。
//
// 分区只读 ui 视图（R11+R12-2④+R13-1/3）：ctx.ui/p/config 不直交本体可写
// 对象——get 活读（本体写后下一次渲染读到新值，含嵌套），set/delete/define/
// setPrototypeOf/preventExtensions 一律抛错（freeze 视图不冻本体），本体自写
// 不受影响。口径：①形状只许标量/Set/Map/数组/普通对象，非普通对象（Date/
// 类实例等自带 mutator）访问抛错不漏本体；②普通对象/数组方法与 getter
// this 绑视图，Set/Map 绑本体（内部槽）但 mutator 拦、返回值/迭代器/forEach
// 参数再包装，数组迭代器同走 wrapIterator，map/filter 新鲜数组副本原样给；
// ③descriptor.value 包装；④继承 constructor 给受控构造器（可构造、
// @@species 指回真构造器，prototype 冻结自有、污染不到全局；取舍：
// view.x.constructor!==Object/Array、deepStrictEqual(view.x,本体) 判不等）；
// getPrototypeOf 直交真原型（影子原型伤相等判定），同 realm 第一方代码本就
// 能改全局原型——视图是纯度守卫非安全边界，防误写不防蓄意污染；⑤深冻结
// 原样返回（isFrozen 保真），浅冻结克隆一层包装（不撞 invariant，isFrozen
// 不保真），锁定只读属性指向可变对象访问抛错明说。形状约束：闭包捕获本体
// 直接写的函数字段拦不住，ui/p/config 不许放闭包 mutator，只许经 this。
// 深冻结结论 WeakSet 记忆（R14 架构 P3）：冻结不可逆、深冻结结论单调，
// 记真不记假（浅冻结子对象后补冻仍可转深冻结）；判定迭代遍历不递归，
// 深嵌套（5000 层探针）不爆栈、宽树重复 get 不全树重走。
const DEEP_FROZEN_MEMO = new WeakSet();
export function readOnlyUiView(ui, label = 'ui') {
  const cache = new WeakMap(); const ctorCache = new WeakMap();
  const mutators = new Set(['add', 'set', 'delete', 'clear', 'push', 'pop',
    'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin']);
  const isPlain = (t) => [Object.prototype, null].includes(Object.getPrototypeOf(t));
  const wrappable = (v) => Array.isArray(v) || v instanceof Set
    || v instanceof Map || isPlain(v);
  const refuse = (prop) => {
    throw new TypeError(`connect 分区 ${label} 只读：字段 ${String(prop)} 是非普通对象`
      + '（Date/类实例等自带 mutator），不进只读视图，请改 ui 形状');
  };
  // 深冻结：全嵌套普通对象/数组冻结且无 getter/函数/Set/Map/Date 才真不可写。
  // 迭代 DFS（R14）：递归版 5000 层嵌套 RangeError 爆栈而非明说行为；
  // 成功时把整棵已验子树入 WeakSet 记忆，后续 get O(1) 命中。失败不记
  // （子对象补冻后可转深冻结，记假会永久误拒锁定属性）。
  const isDeepFrozen = (root) => {
    if (typeof root === 'function') return false;
    if (!root || typeof root !== 'object') return true;
    if (DEEP_FROZEN_MEMO.has(root)) return true;
    const seen = new Set();
    const stack = [root];
    while (stack.length) {
      const v = stack.pop();
      if (typeof v === 'function') return false;
      if (!v || typeof v !== 'object' || seen.has(v)
        || DEEP_FROZEN_MEMO.has(v)) continue;
      if (!wrappable(v) || v instanceof Set || v instanceof Map
        || !Object.isFrozen(v)) return false;
      seen.add(v);
      for (const k of Reflect.ownKeys(v)) {
        const d = Object.getOwnPropertyDescriptor(v, k);
        if (!d || !('value' in d)) return false;
        stack.push(d.value);
      }
    }
    for (const v of seen) DEEP_FROZEN_MEMO.add(v);
    return true;
  };
  const controlledCtor = (real) => {
    if (typeof real !== 'function') return real;
    let ctor = ctorCache.get(real);
    if (!ctor) {
      ctor = function (...args) { return Reflect.construct(real, args); };
      Object.defineProperties(ctor, {
        name: { value: real.name || 'ReadOnlyCtor' },
        prototype: { value: Object.freeze({}), writable: false },
        [Symbol.species]: { get: () => real },
      });
      ctorCache.set(real, ctor);
    }
    return ctor;
  };
  // 锁定只读属性指向对象/函数：深冻结原样安全，其余抛错明说。
  const lockedDesc = (t, prop) => {
    const d = Reflect.getOwnPropertyDescriptor(t, prop);
    return d && 'value' in d && !d.writable && !d.configurable && d.value
      && ['object', 'function'].includes(typeof d.value) ? d : null;
  };
  const refuseLocked = (prop) => { throw new TypeError(`connect 分区 ${label} 只读：字段 ${String(prop)} 是锁定只读属性指向可变对象，无法包装也不漏本体，请改 ui 形状`); };
  const wrapValue = (value, prop) => {
    if (!value || typeof value !== 'object') return value;
    if (!wrappable(value)) refuse(prop);
    if (cache.get(value)) return cache.get(value);
    if ((Array.isArray(value) || isPlain(value)) && Object.isFrozen(value)) {
      if (isDeepFrozen(value)) return value;
      const clone = Array.isArray(value) ? Object.assign([], value)
        : Object.assign(Object.create(Object.getPrototypeOf(value)), value);
      const view = wrap(clone); cache.set(value, view); return view;
    }
    return wrap(value);
  };
  const wrapIterator = (it, prop) => ({
    next() {
      const r = it.next();
      if (r.done) return r;
      const v = Array.isArray(r.value)
        ? r.value.map((x) => wrapValue(x, prop)) : wrapValue(r.value, prop);
      return { value: v, done: false };
    },
    [Symbol.iterator]() { return this; },
  });
  const isIterator = (r) => r && typeof r === 'object'
    && typeof r.next === 'function' && typeof r[Symbol.iterator] === 'function';
  const wrap = (target) => {
    let view = cache.get(target);
    if (view) return view;
    const deny = (what) => () => { throw new TypeError(`connect 分区 ${label} 只读，不许 ${what}`); };
    view = new Proxy(target, {
      get(t, prop) {
        // 自有 constructor 字段是数据按普通字段走，继承的给受控构造器。
        if (prop === 'constructor'
          && !Object.prototype.hasOwnProperty.call(t, prop)) {
          return controlledCtor(Reflect.get(t, prop, t));
        }
        const locked = lockedDesc(t, prop);
        if (locked) return isDeepFrozen(locked.value) ? locked.value : refuseLocked(prop);
        const isColl = t instanceof Set || t instanceof Map;
        const value = Reflect.get(t, prop, isColl ? t : view);
        if (typeof value !== 'function') return wrapValue(value, prop);
        if ((isColl || Array.isArray(t)) && mutators.has(prop)) return deny(String(prop));
        return (...args) => {
          if (isColl && prop === 'forEach' && typeof args[0] === 'function') {
            const cb = args[0];
            args = [(v, k) => cb(wrapValue(v, prop), wrapValue(k, prop), view),
              args[1]];
          }
          const r = value.apply(isColl ? t : view, args);
          if (isIterator(r)) return wrapIterator(r, prop);
          if (!isColl && Array.isArray(r)) return r; // 新鲜数组副本原样给
          return wrapValue(r, prop);
        };
      },
      set: (_t, prop) => deny(`写 ${String(prop)}`)(),
      deleteProperty: (_t, prop) => deny(`删 ${String(prop)}`)(),
      defineProperty: (_t, prop) => deny(`定义 ${String(prop)}`)(),
      setPrototypeOf: () => deny('改原型')(),
      preventExtensions: () => deny('freeze/封扩展')(),
      getOwnPropertyDescriptor(t, prop) {
        const desc = Reflect.getOwnPropertyDescriptor(t, prop);
        if (!desc) return desc;
        if ('value' in desc) {
          const locked = lockedDesc(t, prop);
          if (locked) return isDeepFrozen(locked.value) ? desc : refuseLocked(prop);
          return { ...desc, value: wrapValue(desc.value, prop) };
        }
        if (typeof desc.get === 'function') {
          const g = desc.get; const isColl = t instanceof Set || t instanceof Map;
          return { ...desc, get: () => wrapValue(g.call(isColl ? t : view), prop) };
        }
        return desc;
      },
    });
    cache.set(target, view);
    return view;
  };
  if (!wrappable(ui)) refuse('(root)');
  return wrapValue(ui, '(root)');
}
