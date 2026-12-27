// code-executor —— 内置代码执行器（2026-12-27 选型落地，
// 报告 report/code-executor-20261227/REPORT.md）。
//
// 选型结论：Web Worker 沙箱（零新增体积，复用 WebView 自带
// JS 引擎），不用 QuickJS-WASM（+503KB）、不用 Pyodide
// （core 解包 ~13MB）、不用 Chaquopy（原生 Python 数十 MB 级
// + Gradle/ABI 改造）。iframe 沙箱同为零体积但死循环与主线程
// 同线程、无法可靠终止，淘汰。
//
// 隔离模型（纵深三层，诚实边界见下）：
//   1) Worker 线程：无 DOM（document/window 不存在），主线程
//      UI 不被死循环冻住，超时 worker.terminate() 硬终止。
//   2) Worker 全局去能：执行前把 fetch/XMLHttpRequest/
//      WebSocket/EventSource/importScripts/indexedDB/caches/
//      Worker/BroadcastChannel/navigator/location 等置为
//      undefined 并尽量锁死——即使用户代码经
//      ({}).constructor.constructor 逃逸出参数遮蔽，落点仍是
//      这个被去能的 Worker 全局，拿不到网络/存储/DOM。
//   3) 参数遮蔽：用户代码以 AsyncFunction 参数形式注入
//      canvas/ctx/console/print/sleep，其余危险名全部遮蔽为
//      undefined（self/globalThis/document/fetch/eval/...）。
// 诚实边界：这不是操作系统级沙箱。用户代码仍可烧 CPU（靠
// 超时终止兜底）、占内存（靠命令/日志/代码长度上限收敛）、
// 经 postMessage 伪造结果（宿主只认校验过的绘图命令与日志，
// 伪造也只是画一张图）。不承诺防 WebView 引擎本身的漏洞。
//
// 绘图模型：记录式 canvas。Worker 内 ctx 是命令记录器
// （白名单方法/属性），命令回宿主后在真 canvas 上回放出
// PNG dataUrl。不依赖 OffscreenCanvas（老 WebView 支持不一），
// 且 Node 测试可注入假 canvas 验回放。代价：只支持子集
// API（见 CTX_METHODS/CTX_PROPS），drawImage/getImageData/
// createPattern 不支持并明说；measureText 为近似估宽。

export const CODE_LIMITS = Object.freeze({
  codeMax: 20_000,
  timeoutDefaultMs: 2_000,
  timeoutMaxMs: 5_000,
  widthDefault: 720,
  heightDefault: 720,
  sizeMin: 64,
  sizeMax: 1024,
  commandsMax: 20_000,
  logLinesMax: 100,
  logCharsMax: 4_000,
  resultCharsMax: 2_000,
});

export const CTX_METHODS = Object.freeze([
  'save', 'restore', 'translate', 'scale', 'rotate', 'transform',
  'setTransform', 'resetTransform', 'beginPath', 'closePath',
  'moveTo', 'lineTo', 'quadraticCurveTo', 'bezierCurveTo',
  'arc', 'arcTo', 'ellipse', 'rect', 'roundRect',
  'fill', 'stroke', 'clip', 'fillRect', 'strokeRect', 'clearRect',
  'fillText', 'strokeText', 'setLineDash',
]);
export const CTX_PROPS = Object.freeze([
  'fillStyle', 'strokeStyle', 'lineWidth', 'lineCap', 'lineJoin',
  'miterLimit', 'globalAlpha', 'globalCompositeOperation',
  'font', 'textAlign', 'textBaseline', 'shadowColor', 'shadowBlur',
  'shadowOffsetX', 'shadowOffsetY', 'lineDashOffset',
]);
const DRAW_OPS = new Set(['fill', 'stroke', 'fillRect', 'strokeRect', 'fillText', 'strokeText']);

// Worker 源码：只依赖 self.onmessage / self.postMessage，
// 浏览器 Worker 与 Node worker_threads 适配层都能跑（测试真跑）。
export const WORKER_SOURCE = `
'use strict';
// ---- 全局去能（在任何用户代码运行前）----
const NEUTER = ['fetch','XMLHttpRequest','WebSocket','EventSource',
  'importScripts','indexedDB','caches','Worker','SharedWorker',
  'BroadcastChannel','Notification','navigator','location','eval',
  'localStorage','sessionStorage','document','window','close',
  'webkitRequestFileSystem','requestFileSystem'];
for (const name of NEUTER) {
  try {
    Object.defineProperty(self, name, {
      value: undefined, writable: false, configurable: false,
    });
  } catch (e) {
    try { self[name] = undefined; } catch (e2) { /* 锁不住也明说靠遮蔽层 */ }
  }
}
const CTX_METHODS = ${JSON.stringify(CTX_METHODS)};
const CTX_PROPS = ${JSON.stringify(CTX_PROPS)};
const LIMITS = ${JSON.stringify(CODE_LIMITS)};

function sanitizeArg(v) {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error('绘图参数不能是 NaN/Infinity');
    return v;
  }
  if (typeof v === 'string') return v.slice(0, 500);
  if (typeof v === 'boolean') return v;
  if (Array.isArray(v)) return v.slice(0, 64).map(sanitizeArg);
  if (v && typeof v === 'object' && Number.isInteger(v.__grad)) return { __grad: v.__grad };
  throw new Error('绘图参数类型不支持: ' + typeof v);
}

self.onmessage = async (ev) => {
  const msg = (ev && ev.data) || {};
  const { code, width, height } = msg;
  const commands = [];
  const logs = [];
  let logChars = 0;
  const pushLog = (level, args) => {
    if (logs.length >= LIMITS.logLinesMax || logChars >= LIMITS.logCharsMax) return;
    const text = args.map((a) => {
      if (typeof a === 'string') return a;
      try { return JSON.stringify(a) ?? String(a); } catch (e) { return String(a); }
    }).join(' ').slice(0, 500);
    logChars += text.length;
    logs.push(level === 'log' ? text : '[' + level + '] ' + text);
  };
  const record = (cmd) => {
    if (commands.length >= LIMITS.commandsMax) {
      throw new Error('绘图命令超过上限 ' + LIMITS.commandsMax + ' 条，已停止');
    }
    commands.push(cmd);
  };
  let gradSeq = 0;
  const makeGradient = (kind, args) => {
    const id = gradSeq++;
    record({ op: 'gradient', id, kind, args: args.map(sanitizeArg) });
    return {
      __grad: id,
      addColorStop(offset, color) {
        record({ op: 'colorStop', id, args: [sanitizeArg(offset), sanitizeArg(String(color))] });
      },
    };
  };
  const ctx = {};
  for (const m of CTX_METHODS) {
    ctx[m] = (...args) => record({ op: 'call', name: m, args: args.map(sanitizeArg) });
  }
  for (const p of CTX_PROPS) {
    let val;
    Object.defineProperty(ctx, p, {
      get: () => val,
      set: (v) => { val = v; record({ op: 'set', name: p, value: sanitizeArg(v) }); },
      enumerable: true,
    });
  }
  ctx.createLinearGradient = (...a) => makeGradient('linear', a);
  ctx.createRadialGradient = (...a) => makeGradient('radial', a);
  ctx.measureText = (text) => {
    const size = parseFloat(String(ctx.font || '').match(/(\\d+(?:\\.\\d+)?)px/)?.[1] || 16);
    return { width: String(text).length * size * 0.6 }; // 近似估宽，非真测量
  };
  for (const m of ['drawImage', 'getImageData', 'createPattern', 'putImageData']) {
    ctx[m] = () => { throw new Error('ctx.' + m + ' 在代码沙箱里不支持（只支持矢量绘图子集）'); };
  }
  const canvas = { width, height, getContext: (kind) => {
    if (kind !== '2d') throw new Error('只支持 canvas 2d');
    return ctx;
  } };
  const fakeConsole = {
    log: (...a) => pushLog('log', a),
    info: (...a) => pushLog('info', a),
    warn: (...a) => pushLog('warn', a),
    error: (...a) => pushLog('error', a),
  };
  const sleep = (ms) => new Promise((r) =>
    setTimeout(r, Math.max(0, Math.min(Number(ms) || 0, LIMITS.timeoutMaxMs))));
  // 参数遮蔽：注入面只有 canvas/ctx/console/print/sleep，
  // 其余危险名一律 undefined。
  const SHADOW = ['self','globalThis','window','document','fetch',
    'XMLHttpRequest','WebSocket','EventSource','importScripts',
    'indexedDB','caches','localStorage','sessionStorage','navigator',
    'location','Worker','SharedWorker','BroadcastChannel',
    'Function','postMessage','close','require','process','module',
    'exports','Buffer','alert','open','history','parent','top','frames'];
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  try {
    const fn = new AsyncFunction(
      'canvas', 'ctx', 'console', 'print', 'sleep', ...SHADOW,
      '"use strict";\\n' + code);
    const ret = await fn(canvas, ctx, fakeConsole,
      (...a) => pushLog('log', a), sleep,
      ...SHADOW.map(() => undefined));
    let resultText = '';
    if (typeof ret === 'string' || typeof ret === 'number' || typeof ret === 'boolean') {
      resultText = String(ret).slice(0, LIMITS.resultCharsMax);
    } else if (ret !== undefined && ret !== null) {
      try { resultText = (JSON.stringify(ret) ?? '').slice(0, LIMITS.resultCharsMax); }
      catch (e) { resultText = ''; }
    }
    self.postMessage({ ok: true, commands, logs, resultText });
  } catch (e) {
    self.postMessage({
      ok: false, commands, logs,
      error: String((e && e.message) || e).slice(0, 500),
    });
  }
};
`;

// 内置爱心示例：本地指令「画个爱心」与模型工具说明共用同一份。
export const HEART_CODE = `// 画一颗爱心（canvas ${CODE_LIMITS.widthDefault}x${CODE_LIMITS.heightDefault}）
const W = canvas.width, H = canvas.height;
const bg = ctx.createLinearGradient(0, 0, 0, H);
bg.addColorStop(0, '#fff5f7');
bg.addColorStop(1, '#ffe0e8');
ctx.fillStyle = bg;
ctx.fillRect(0, 0, W, H);

const cx = W / 2, cy = H / 2 - 30, s = W / 340;
ctx.beginPath();
ctx.moveTo(cx, cy + 150 * s);
ctx.bezierCurveTo(cx - 230 * s, cy - 20 * s, cx - 130 * s, cy - 190 * s, cx, cy - 80 * s);
ctx.bezierCurveTo(cx + 130 * s, cy - 190 * s, cx + 230 * s, cy - 20 * s, cx, cy + 150 * s);
ctx.closePath();
const heart = ctx.createLinearGradient(0, cy - 190 * s, 0, cy + 160 * s);
heart.addColorStop(0, '#ff7d9c');
heart.addColorStop(0.55, '#f43f6e');
heart.addColorStop(1, '#d81b4e');
ctx.fillStyle = heart;
ctx.shadowColor = 'rgba(216,27,78,0.35)';
ctx.shadowBlur = 36 * s;
ctx.shadowOffsetY = 14 * s;
ctx.fill();
ctx.shadowBlur = 0;
ctx.shadowOffsetY = 0;

// 高光
ctx.beginPath();
ctx.ellipse(cx - 82 * s, cy - 92 * s, 36 * s, 20 * s, -0.6, 0, Math.PI * 2);
ctx.fillStyle = 'rgba(255,255,255,0.55)';
ctx.fill();

// 小星星点缀
ctx.fillStyle = '#ffb3c6';
for (const [x, y, r] of [[64, 84, 10], [656, 76, 8], [70, 540, 7], [648, 520, 11], [150, 652, 6], [570, 655, 6]]) {
  ctx.beginPath();
  ctx.arc(x * W / 720, y * H / 720, r * s, 0, Math.PI * 2);
  ctx.fill();
}
print('爱心画好啦');
`;

function clampInt(v, fallback, min, max) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

function defaultCreateWorker(source) {
  if (typeof Worker === 'undefined' || typeof Blob === 'undefined'
    || typeof URL === 'undefined' || !URL.createObjectURL) {
    throw new Error('当前环境不支持 Web Worker，代码执行不可用');
  }
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  try {
    const worker = new Worker(url);
    worker.__revokeUrl = url;
    return worker;
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

function defaultCanvasFactory(width, height) {
  if (typeof document === 'undefined' || !document.createElement) return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** 把记录命令在真 canvas 上回放，返回 PNG dataUrl（无 canvas 回 null）。 */
export function renderCommands(commands, width, height, canvasFactory = defaultCanvasFactory) {
  const canvas = canvasFactory(width, height);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  const gradients = new Map();
  const decode = (v) => (v && typeof v === 'object' && Number.isInteger(v.__grad)
    ? gradients.get(v.__grad) : v);
  for (const cmd of commands || []) {
    if (!cmd || typeof cmd !== 'object') continue;
    if (cmd.op === 'gradient') {
      const make = cmd.kind === 'radial' ? 'createRadialGradient' : 'createLinearGradient';
      gradients.set(cmd.id, ctx[make](...(cmd.args || [])));
    } else if (cmd.op === 'colorStop') {
      gradients.get(cmd.id)?.addColorStop(cmd.args[0], cmd.args[1]);
    } else if (cmd.op === 'set' && CTX_PROPS.includes(cmd.name)) {
      ctx[cmd.name] = decode(cmd.value);
    } else if (cmd.op === 'call' && CTX_METHODS.includes(cmd.name)
      && typeof ctx[cmd.name] === 'function') {
      ctx[cmd.name](...(cmd.args || []).map(decode));
    }
    // 未知命令一律跳过：Worker 回包不可信，宿主只回放白名单
  }
  return typeof canvas.toDataURL === 'function'
    ? canvas.toDataURL('image/png') : null;
}

/**
 * 在 Worker 沙箱里执行 JS 代码。
 * opts: { width, height, timeoutMs, createWorker, canvasFactory }
 * 返回 { ok, logs, resultText, commands, imageDataUrl, width,
 *        height, durationMs, error? }，永不抛（失败明说）。
 */
export function runCode(code, opts = {}) {
  const started = Date.now();
  const width = clampInt(opts.width, CODE_LIMITS.widthDefault,
    CODE_LIMITS.sizeMin, CODE_LIMITS.sizeMax);
  const height = clampInt(opts.height, CODE_LIMITS.heightDefault,
    CODE_LIMITS.sizeMin, CODE_LIMITS.sizeMax);
  const timeoutMs = clampInt(opts.timeoutMs, CODE_LIMITS.timeoutDefaultMs,
    100, CODE_LIMITS.timeoutMaxMs);
  const done = (r) => ({ width, height, durationMs: Date.now() - started, ...r });
  if (typeof code !== 'string' || !code.trim()) {
    return Promise.resolve(done({
      ok: false, error: 'empty-code', logs: [], commands: [], imageDataUrl: null,
      resultText: '', human: '代码是空的，没什么可跑的。',
    }));
  }
  if (code.length > CODE_LIMITS.codeMax) {
    return Promise.resolve(done({
      ok: false, error: 'code-too-long', logs: [], commands: [], imageDataUrl: null,
      resultText: '', human: `代码超过 ${CODE_LIMITS.codeMax} 字上限，没跑。`,
    }));
  }
  let worker;
  try {
    worker = (opts.createWorker || defaultCreateWorker)(WORKER_SOURCE);
  } catch (e) {
    return Promise.resolve(done({
      ok: false, error: 'worker-unavailable', logs: [], commands: [],
      imageDataUrl: null, resultText: '',
      human: `代码沙箱没起来：${String(e?.message || e).slice(0, 160)}`,
    }));
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { worker.terminate?.(); } catch { /* 已终止 */ }
      if (worker.__revokeUrl && typeof URL !== 'undefined') {
        try { URL.revokeObjectURL(worker.__revokeUrl); } catch { /* 忽略 */ }
      }
      resolve(done(r));
    };
    const timer = setTimeout(() => finish({
      ok: false, error: 'timeout', logs: [], commands: [], imageDataUrl: null,
      resultText: '',
      human: `代码跑超过 ${timeoutMs}ms 被沙箱终止了（可能死循环），界面没受影响。`,
    }), timeoutMs);
    worker.onmessage = (ev) => {
      const msg = (ev && ev.data) || {};
      const commands = Array.isArray(msg.commands)
        ? msg.commands.slice(0, CODE_LIMITS.commandsMax) : [];
      const logs = Array.isArray(msg.logs)
        ? msg.logs.slice(0, CODE_LIMITS.logLinesMax).map((l) => String(l).slice(0, 500))
        : [];
      const hasDrawing = commands.some((c) => c?.op === 'call' && DRAW_OPS.has(c.name));
      let imageDataUrl = null;
      if (hasDrawing) {
        try {
          imageDataUrl = renderCommands(commands, width, height, opts.canvasFactory);
        } catch { imageDataUrl = null; }
      }
      if (msg.ok) {
        finish({
          ok: true, logs, commands, imageDataUrl,
          resultText: String(msg.resultText || '').slice(0, CODE_LIMITS.resultCharsMax),
          human: imageDataUrl ? '画好啦，图在下面。'
            : hasDrawing ? '代码跑完了，但这台设备没能把图渲染出来。'
            : '代码跑完啦。',
        });
      } else {
        finish({
          ok: false, error: 'runtime-error', logs, commands, imageDataUrl,
          resultText: '',
          human: `代码跑到一半出错了：${String(msg.error || '未知错误').slice(0, 300)}`,
        });
      }
    };
    worker.onerror = (e) => finish({
      ok: false, error: 'worker-error', logs: [], commands: [], imageDataUrl: null,
      resultText: '',
      human: `代码沙箱出错了：${String(e?.message || '未知错误').slice(0, 200)}`,
    });
    try {
      worker.postMessage({ code, width, height });
    } catch (e) {
      finish({
        ok: false, error: 'worker-error', logs: [], commands: [], imageDataUrl: null,
        resultText: '', human: `代码没送进沙箱：${String(e?.message || e).slice(0, 160)}`,
      });
    }
  });
}
