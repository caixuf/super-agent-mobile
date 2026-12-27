// 工具层真主机联调（在主机本机跑，token 经环境变量注入、不打印不落盘）：
//   set -a; . ~/.config/superagent/workbench/workbench.env; set +a
//   node scripts/tool-layer-host-verify.mjs
// 派单任务为无害只回复型，不动文件不跑命令。输出 JSON 摘要。
import { createConnect } from '../src/modules/connect.js';
import { createToolLayer } from '../src/modules/tool-layer.js';

const token = process.env.SUPER_AGENT_WORKBENCH_TOKEN;
if (!token) {
  console.log(JSON.stringify({ ok: false, error: 'SUPER_AGENT_WORKBENCH_TOKEN 未注入' }));
  process.exit(2);
}
const base = process.env.SAM_HOST_BASE || 'http://127.0.0.1:8765';
const map = new Map();
const connect = createConnect({
  secureStore: {
    backend: 'memory-test', ready: Promise.resolve(),
    get: (k) => map.get(k) ?? null,
    getAsync: async (k) => map.get(k) ?? null,
    set: async (k, v) => { map.set(k, String(v)); },
    remove: async (k) => { map.delete(k); },
  },
  isPrivateMode: () => false,
  autoProbe: false, autoReconnect: false,
});
const receipts = [];
// 账本存储必须真存真读：派单前落盘 sending 并回读校验，假桩（get 恒 null）
// 会让 delegate 以 queue-storage 拒绝派单（2026-12-27 真主机联调实证）。
const ledger = new Map();
const layer = createToolLayer({
  connect,
  storage: {
    get: (k) => ledger.get(k) ?? null,
    set: (k, v) => { ledger.set(k, String(v)); },
  },
  onReceipt: (r) => receipts.push({
    type: r.type, phase: r.capsule?.phase, line: r.capsule?.line,
    rawHead: r.rawText ? String(r.rawText).slice(0, 200) : undefined,
  }),
});

const out = { base, steps: {} };
await connect.ready;
await connect.configureManual({ base, token });
const health = await connect.probe();
out.steps.probe = { state: health.state, latency_ms: health.latency_ms, transport: health.transport, last_error: health.last_error };
console.log('PROBE', JSON.stringify(out.steps.probe));

out.steps.needs_you = await layer.execute({ name: 'needs_you', args: {} })
  .then((r) => ({ ok: r.ok, count: r.capsules?.length, error: r.error }));
out.steps.task_status = await layer.execute({ name: 'task_status', args: {} })
  .then((r) => ({ ok: r.ok, count: r.capsules?.length, error: r.error }));
out.steps.host_recall = await layer.execute({ name: 'host_recall', args: { query: 'super-agent', limit: 3 } })
  .then((r) => ({ ok: r.ok, count: r.items?.length, error: r.error }));
console.log('READS', JSON.stringify({
  needs_you: out.steps.needs_you, task_status: out.steps.task_status, host_recall: out.steps.host_recall,
}));
// 提案工具必须明说不可用、不假成功（主机 /api/pair、/api/memories/sync 未实现）。
for (const name of ['pair_device', 'memory_sync']) {
  const r = await layer.execute({ name, args: {} });
  out.steps[name] = { ok: r.ok, error: r.error || r.human || r.forModel };
}
console.log('PROPOSED', JSON.stringify({ pair_device: out.steps.pair_device, memory_sync: out.steps.memory_sync }));

const del = await layer.execute({
  name: 'delegate_task',
  args: {
    task: '工具层联调探针：只回复一句话「工具层联调成功」，不要执行任何文件、命令或外部操作。',
    title: '工具层联调探针',
  },
});
out.steps.delegate = { ok: del.ok, accepted: !!del.accepted, queued: !!del.queued, error: del.error };
console.log('DELEGATE', JSON.stringify(out.steps.delegate));
if (del.queued) { console.log('QUEUED, flush after probe'); await connect.probe(); void layer.flushQueue(); }
const deadline = Date.now() + (del.accepted || del.queued ? 240_000 : 0);
while (Date.now() < deadline
  && !receipts.some((r) => ['done', 'failed', 'unknown'].includes(r.type))) {
  await new Promise((r) => setTimeout(r, 2000));
  if (receipts.length) console.log(`...等待派单回执 ${receipts.map((r) => r.type).join(',')}`);
}
out.receipts = receipts;
out.ok = health.state === 'connected' && receipts.some((r) => r.type === 'done');
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
