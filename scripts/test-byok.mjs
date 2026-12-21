// BYOK 链路真测（本地 OpenAI 兼容 mock 服务：验流式解析+抽取解析；真 key 需用户填，明说）
import { createServer } from 'node:http';
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
const srv = createServer((req, res) => {
  let body = ''; req.on('data', c => body += c); req.on('end', () => {
    const j = JSON.parse(body);
    if (j.stream) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (const d of ['你好', '呀', '，冰美式', '安排上♡'])
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: d } }] })}\n\n`);
      res.end('data: [DONE]\n\n');
    } else {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: '["用户喜欢喝冰美式"]' } }] }));
    }
  });
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const port = srv.address().port;
const { llm, chatStream, extractByLLM } = await import('../src/llm.js');
llm.save({ base: `http://127.0.0.1:${port}/v1`, key: 'test-key', model: 'mock-1' });
console.log('configured:', llm.configured);
let acc = '';
const full = await chatStream([{ role: 'user', content: 'hi' }], d => acc += d);
console.log('stream full:', full, '| deltas acc match:', acc === full);
const facts = await extractByLLM('我喜欢冰美式', full);
console.log('extract:', facts);
srv.close();
process.exit(full.includes('冰美式') && facts.length === 1 ? 0 : 1);
