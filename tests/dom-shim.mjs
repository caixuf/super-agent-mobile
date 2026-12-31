// 最小 DOM shim（评审 M5）：让 node --test 能真 mount 组件（app-shell/
// composer/states/chat-stream）跑键盘/焦点/编辑态链路，不引入 jsdom 依赖。
// 只实现组件实际用到的 API 子集；布局量一律 0，视觉验收仍走真 Chromium E2E。
// innerHTML 解析器只够组件自有模板（标签/属性/文本/自闭合 svg），不是通用 HTML5。

const VOID = new Set(['input', 'br', 'img', 'hr', 'meta', 'link', 'source']);
const decode = s => String(s)
  .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"')
  .replaceAll('&#39;', "'").replaceAll('&amp;', '&');

class ShimEvent {
  constructor(type, init = {}) {
    this.type = type;
    Object.assign(this, init);
    this.defaultPrevented = false;
    this.target = null;
    this.currentTarget = null;
    this._stopped = false;
  }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this._stopped = true; }
}

class ClassList {
  constructor(el) { this.el = el; }
  _set() { return new Set(String(this.el._className || '').split(/\s+/).filter(Boolean)); }
  _write(set) { this.el._className = [...set].join(' '); }
  add(...cs) { const s = this._set(); cs.forEach(c => c && s.add(c)); this._write(s); }
  remove(...cs) { const s = this._set(); cs.forEach(c => s.delete(c)); this._write(s); }
  toggle(c, force) {
    const s = this._set();
    const on = force === undefined ? !s.has(c) : !!force;
    if (on) s.add(c); else s.delete(c);
    this._write(s);
    return on;
  }
  contains(c) { return this._set().has(c); }
}

let docRef = null;

class Node {
  constructor() {
    this.childNodes = [];
    this.parentNode = null;
    this._listeners = new Map();
  }
  get children() { return this.childNodes.filter(n => n.nodeType === 1); }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get lastElementChild() { const c = this.children; return c[c.length - 1] || null; }
  get firstElementChild() { return this.children[0] || null; }
  get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null; }
  get isConnected() {
    let n = this;
    while (n) { if (n === docRef) return true; n = n.parentNode; }
    return false;
  }
  append(...nodes) {
    for (const node of nodes.flat()) {
      const child = typeof node === 'string' ? docRef.createTextNode(node) : node;
      if (!child) continue;
      if (child.nodeType === 11) { // fragment: 搬空子节点
        for (const c of [...child.childNodes]) this.append(c);
        continue;
      }
      child.remove();
      child.parentNode = this;
      this.childNodes.push(child);
    }
  }
  appendChild(node) { this.append(node); return node; }
  insertBefore(node, ref) {
    if (!ref) { this.append(node); return node; }
    node.remove();
    const at = this.childNodes.indexOf(ref);
    if (at < 0) throw new Error('insertBefore: 参考节点不在父节点内');
    node.parentNode = this;
    this.childNodes.splice(at, 0, node);
    return node;
  }
  replaceChildren(...nodes) {
    for (const c of [...this.childNodes]) c.remove();
    this.append(...nodes);
  }
  remove() {
    if (!this.parentNode) return;
    const siblings = this.parentNode.childNodes;
    const at = siblings.indexOf(this);
    if (at >= 0) siblings.splice(at, 1);
    this.parentNode = null;
  }
  contains(other) {
    let n = other;
    while (n) { if (n === this) return true; n = n.parentNode; }
    return false;
  }
  addEventListener(type, fn, opts) {
    if (opts?.signal?.aborted) return;
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
    if (opts?.signal) opts.signal.addEventListener?.('abort', () => this.removeEventListener(type, fn));
    if (opts?.once) {
      const wrap = e => { this.removeEventListener(type, wrap); fn(e); };
      this._listeners.get(type).delete(fn);
      this._listeners.get(type).add(wrap);
    }
  }
  removeEventListener(type, fn) { this._listeners.get(type)?.delete(fn); }
  dispatchEvent(event) {
    if (!event.target) event.target = this;
    let node = this;
    while (node) {
      event.currentTarget = node;
      for (const fn of [...(node._listeners?.get(event.type) || [])]) fn(event);
      if (event._stopped || event.bubbles === false) break;
      node = node.parentNode || (node === docRef?.body ? docRef : null);
      if (node === docRef) {
        event.currentTarget = docRef;
        for (const fn of [...(docRef._listeners.get(event.type) || [])]) fn(event);
        break;
      }
    }
    return !event.defaultPrevented;
  }
  get textContent() {
    if (this.nodeType === 3) return this._text;
    return this.childNodes.map(c => c.textContent).join('');
  }
  set textContent(value) {
    if (this.nodeType === 3) { this._text = String(value ?? ''); return; }
    this.replaceChildren();
    if (value != null && value !== '') this.append(docRef.createTextNode(String(value)));
  }
  matches(sel) { return this.nodeType === 1 && matchesChain(this, sel); }
  closest(sel) {
    let node = this;
    while (node && node.nodeType === 1) {
      if (matchesChain(node, sel)) return node;
      node = node.parentElement;
    }
    return null;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel) {
    const parts = sel.split(',').map(s => s.trim()).filter(Boolean);
    const out = [];
    const walk = node => {
      for (const child of node.childNodes) {
        if (child.nodeType !== 1) continue;
        if (parts.some(p => matchesChain(child, p))) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
}

function matchesSimple(el, simple) {
  // 支持 tag / #id / .class / [attr] / [attr="v"] / :not(:disabled) / :disabled
  if (simple.includes(':not(:disabled)') && el.disabled) return false;
  if (/(^|[^\w-]):disabled/.test(simple.replace(':not(:disabled)', '')) && !el.disabled) return false;
  simple = simple.replace(/:not\(:disabled\)/g, '').replace(/:disabled/g, '');
  const tokens = simple.match(/([#.]?[\w-]+|\[[^\]]+\])/g) || [];
  return tokens.every(tok => {
    if (tok.startsWith('#')) return el.id === tok.slice(1);
    if (tok.startsWith('.')) return el.classList.contains(tok.slice(1));
    if (tok.startsWith('[')) {
      const m = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(tok);
      if (!m) return false;
      const v = el.getAttribute(m[1]);
      return m[2] === undefined ? v !== null : v === m[2];
    }
    return el.tagName === tok.toUpperCase();
  });
}
function matchesChain(el, chain) {
  const simples = chain.split(/\s+/).filter(Boolean);
  if (!matchesSimple(el, simples[simples.length - 1])) return false;
  let node = el.parentElement;
  for (let i = simples.length - 2; i >= 0; i--) {
    while (node && !matchesSimple(node, simples[i])) node = node.parentElement;
    if (!node) return false;
    node = node.parentElement;
  }
  return true;
}

class Element extends Node {
  constructor(tag) {
    super();
    this.nodeType = 1;
    this.tagName = String(tag).toUpperCase();
    this._attrs = new Map();
    this._className = '';
    this.classList = new ClassList(this);
    this.dataset = new Proxy({}, {
      get: (_, k) => this.getAttribute(`data-${String(k).replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`) ?? undefined,
      set: (_, k, v) => { this.setAttribute(`data-${String(k).replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`, v); return true; },
    });
    this.style = {
      _props: {},
      setProperty(k, v) { this._props[k] = v; },
      getPropertyValue(k) { return this._props[k] || ''; },
      removeProperty(k) { delete this._props[k]; },
    };
    this.hidden = false;
    this.disabled = false;
    this.value = '';
    this.checked = false;
    this.tabIndex = -1;
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 0;
    this.offsetWidth = 0;
    this.offsetHeight = 0;
    this.offsetParent = null;
    if (this.tagName === 'TEMPLATE') this.content = new Fragment();
    if (this.tagName === 'DIALOG') this.open = false;
  }
  get className() { return this._className; }
  set className(v) { this._className = String(v || ''); }
  get id() { return this._attrs.get('id') || ''; }
  set id(v) { this.setAttribute('id', v); }
  get htmlFor() { return this._attrs.get('for') || ''; }
  set htmlFor(v) { this.setAttribute('for', v); }
  setAttribute(name, value) {
    this._attrs.set(name, String(value));
    if (name === 'class') this._className = String(value);
    if (name === 'hidden') this.hidden = true;
    if (name === 'tabindex') this.tabIndex = Number(value);
  }
  getAttribute(name) {
    if (name === 'class') return this._className || null;
    return this._attrs.has(name) ? this._attrs.get(name) : null;
  }
  hasAttribute(name) { return this.getAttribute(name) !== null; }
  removeAttribute(name) {
    this._attrs.delete(name);
    if (name === 'hidden') this.hidden = false;
  }
  get innerHTML() { return this.childNodes.map(serialize).join(''); }
  set innerHTML(html) {
    const target = this.tagName === 'TEMPLATE' ? this.content : this;
    target.replaceChildren();
    if (html) parseInto(target, String(html));
  }
  click() {
    if (this.disabled) return;
    this.dispatchEvent(new ShimEvent('click', { bubbles: true, detail: 1 }));
  }
  focus() {
    if (docRef) docRef.activeElement = this;
    this.dispatchEvent(new ShimEvent('focus', { bubbles: false }));
    this.dispatchEvent(new ShimEvent('focusin', { bubbles: true }));
  }
  blur() {
    if (docRef?.activeElement === this) docRef.activeElement = docRef.body;
    this.dispatchEvent(new ShimEvent('blur', { bubbles: false }));
    this.dispatchEvent(new ShimEvent('focusout', { bubbles: true }));
  }
  scrollTo() {}
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  getClientRects() { return []; }
  setSelectionRange() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
  requestSubmit() { this.dispatchEvent(new ShimEvent('submit', { bubbles: true })); }
}

class TextNode extends Node {
  constructor(text) { super(); this.nodeType = 3; this._text = String(text); }
  get nodeValue() { return this._text; }
  set nodeValue(v) { this._text = String(v ?? ''); }
}
class Fragment extends Node {
  constructor() { super(); this.nodeType = 11; }
}

function serialize(node) {
  if (node.nodeType === 3) return node._text;
  const attrs = [...node._attrs.entries()].map(([k, v]) => ` ${k}="${v}"`).join('');
  return `<${node.tagName.toLowerCase()}${attrs}>${node.childNodes.map(serialize).join('')}</${node.tagName.toLowerCase()}>`;
}

function parseInto(parent, html) {
  const stack = [parent];
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)((?:\s+[\w-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(html))) {
    const [, closing, tag, attrStr, selfClose, text] = m;
    if (text !== undefined) {
      const t = decode(text);
      if (t) stack[stack.length - 1].append(docRef.createTextNode(t));
      continue;
    }
    if (!tag) continue;
    const name = tag.toLowerCase();
    if (closing) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName === name.toUpperCase()) { stack.length = i; break; }
      }
      continue;
    }
    const el = docRef.createElement(name);
    for (const am of String(attrStr || '').matchAll(/([\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
      el.setAttribute(am[1], decode(am[2] ?? am[3] ?? am[4] ?? ''));
    }
    if (el.hasAttribute('hidden')) el.hidden = true;
    stack[stack.length - 1].append(el);
    if (!selfClose && !VOID.has(name)) stack.push(el);
  }
}

class Document extends Node {
  constructor() {
    super();
    this.nodeType = 9;
    this.body = new Element('body');
    this.body.parentNode = this;
    this.childNodes = [this.body];
    this.activeElement = this.body;
  }
  createElement(tag) { return new Element(tag); }
  createElementNS(_ns, tag) { return new Element(tag); }
  createTextNode(text) { return new TextNode(text); }
  createDocumentFragment() { return new Fragment(); }
}

/** 安装全局 DOM/window/localStorage，返回句柄供测试驱动。 */
export function installDom({ hash = '' } = {}) {
  const document = new Document();
  docRef = document;
  const storage = new Map();
  const localStorage = {
    getItem: k => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: k => storage.delete(k),
    clear: () => storage.clear(),
  };
  const rafQueue = [];
  const windowListeners = new Map();
  const windowObj = {
    document, localStorage,
    innerHeight: 932, innerWidth: 430,
    visualViewport: null,
    location: { hash, reload() {} },
    history: {
      pushState(_s, _t, url) { windowObj.location.hash = String(url || '').replace(/^[^#]*/, ''); },
      replaceState(_s, _t, url) { windowObj.location.hash = String(url || '').replace(/^[^#]*/, ''); },
    },
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      windowListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { windowListeners.get(type)?.delete(fn); },
    dispatchEvent(event) {
      if (!event.target) event.target = windowObj;
      for (const fn of [...(windowListeners.get(event.type) || [])]) fn(event);
      return true;
    },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: fn => { rafQueue.push(fn); return rafQueue.length; },
    cancelAnimationFrame: () => {},
    getComputedStyle: () => ({ lineHeight: '24px' }),
  };
  const g = globalThis;
  const globals = {
    document, window: windowObj, localStorage,
    location: windowObj.location, history: windowObj.history,
    navigator: { onLine: true },
    matchMedia: windowObj.matchMedia,
    requestAnimationFrame: windowObj.requestAnimationFrame,
    cancelAnimationFrame: windowObj.cancelAnimationFrame,
    getComputedStyle: windowObj.getComputedStyle,
    Event: ShimEvent,
    KeyboardEvent: ShimEvent,
    MouseEvent: ShimEvent,
  };
  for (const [k, v] of Object.entries(globals)) {
    Object.defineProperty(g, k, { value: v, writable: true, configurable: true });
  }
  return {
    document, window: windowObj, localStorage,
    /** 跑完当前 rAF 队列（含回调中新排的）。 */
    flushRaf() { while (rafQueue.length) rafQueue.splice(0).forEach(fn => fn(performance.now())); },
    keydown(el, key, init = {}) {
      const e = new ShimEvent('keydown', { bubbles: true, key, ...init });
      el.dispatchEvent(e);
      return e;
    },
    fire(el, type, init = {}) {
      const e = new ShimEvent(type, { bubbles: true, ...init });
      el.dispatchEvent(e);
      return e;
    },
  };
}

/** 按 index.html 结构搭 phone 骨架（与真页面同 id）。 */
export function buildPhone(document) {
  const phone = document.createElement('div');
  phone.className = 'phone'; phone.id = 'phone';
  const mk = (tag, id, cls) => {
    const n = document.createElement(tag);
    n.id = id; if (cls) n.className = cls;
    phone.append(n);
    return n;
  };
  mk('header', 'topbarMount');
  mk('div', 'modeBarMount');
  for (const route of ['home', 'chat', 'memory', 'tasks', 'discover', 'me', 'secretary', 'connect', 'avatar', 'user-avatar', 'moments']) {
    const main = mk('main', `screen-${route}`, 'screen');
    main.setAttribute('data-route', route);
    if (route !== 'home') main.hidden = true;
  }
  const footer = mk('footer', 'footerMount');
  // 与 src/index.html 对齐：voiceMount 在 composerMount 之前
  const voice = document.createElement('div'); voice.id = 'voiceMount';
  const composer = document.createElement('div'); composer.id = 'composerMount';
  const tabbar = document.createElement('nav'); tabbar.id = 'tabbarMount';
  footer.append(voice, composer, tabbar);
  document.body.append(phone);
  return phone;
}
