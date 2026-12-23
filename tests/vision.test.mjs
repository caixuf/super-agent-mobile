// P0-② 多模态识图测试：供应商 vision 标记、双协议图片块、本地图片存储、
// 识图候选文本。真 key 探活记录见 docs/vision.md（2026-12-22 MiniMax 三模型通）。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const { PROVIDERS, visionSupport } = await import('../src/modules/providers.js');
const {
  createVisionStore, parseDataUrl, visionCandidateText, isVisionDataUrl,
} = await import('../src/modules/vision.js');
const { llm, chatComplete } = await import('../src/modules/llm.js');

const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

test('供应商目录 15 家全标 vision 能力', () => {
  assert.equal(PROVIDERS.length, 15);
  for (const p of PROVIDERS) {
    assert.ok(p.vision, `${p.id} 缺 vision 标记`);
    assert.ok([true, false, 'unknown'].includes(p.vision.supported), p.id);
    assert.ok(p.vision.note, `${p.id} 缺人话说明`);
  }
});

test('visionSupport：探活通的明说支持，纯文本模型明说不支持，未知可试发', () => {
  assert.equal(visionSupport('minimax-cn', 'MiniMax-M3.1-Flash').supported, true);
  assert.equal(visionSupport('minimax-cn', 'deepseek-flash').supported, true);
  assert.equal(visionSupport('anthropic', 'claude-sonnet-4').supported, true);
  assert.equal(visionSupport('deepseek', 'deepseek-chat').supported, 'unknown');
  const no = visionSupport('openai', 'text-embedding-3-small');
  assert.equal(no.supported, false);
  assert.match(no.note, /换一个视觉模型/);
});

test('vision 本地存储：存/取/删/淘汰，非法图拒绝', () => {
  const vs = createVisionStore(globalThis.localStorage);
  const { id } = vs.put(PNG_1PX);
  assert.equal(vs.get(id).dataUrl, PNG_1PX);
  assert.equal(vs.list().length, 1);
  assert.throws(() => vs.put('data:text/html;base64,PHNjcmlwdD4='), /只支持/);
  assert.equal(vs.remove(id), true);
  assert.equal(vs.get(id), null);
  assert.equal(vs.remove(id), false);
});

test('parseDataUrl / isVisionDataUrl', () => {
  assert.deepEqual(parseDataUrl(PNG_1PX).mediaType, 'image/png');
  assert.equal(parseDataUrl('https://example.com/a.png'), null);
  assert.equal(isVisionDataUrl(PNG_1PX), true);
  assert.equal(isVisionDataUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
});

test('识图候选文本：首段成候选，太短不产', () => {
  const cand = visionCandidateText('这张票据总额是 128.50 元，日期是 2026-12-22。这是第二句。');
  assert.match(cand, /128\.50 元/);
  assert.equal(visionCandidateText('哇！这家拉面看着也太香了，汤色奶白配葱花'), null);
  assert.equal(visionCandidateText('好的'), null);
});

async function captureBody(protocol) {
  await llm.save({
    base: 'https://vision.example.com', key: 'test-key-vision',
    model: 'MiniMax-M3.1-Flash', protocol, providerId: 'minimax-cn',
    confirmKeyReuse: true,
  });
  let captured = null;
  const fetchImpl = async (url, init) => {
    captured = { url, body: JSON.parse(init.body) };
    return new Response(JSON.stringify(
      protocol === 'anthropic'
        ? { content: [{ type: 'text', text: '看到红方蓝圆' }] }
        : { choices: [{ message: { content: '看到红方蓝圆' } }] },
    ), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const parsed = parseDataUrl(PNG_1PX);
  const out = await chatComplete([{
    role: 'user',
    content: [
      { type: 'image', mediaType: parsed.mediaType, data: parsed.data },
      { type: 'text', text: '这是什么' },
    ],
  }], { fetchImpl, retries: 0 });
  assert.equal(out, '看到红方蓝圆');
  return captured;
}

test('Anthropic 协议图片块：image/source base64（MiniMax 探活同形）', async () => {
  const { url, body } = await captureBody('anthropic');
  assert.match(url, /\/v1\/messages$/);
  const part = body.messages[0].content[0];
  assert.equal(part.type, 'image');
  assert.equal(part.source.type, 'base64');
  assert.equal(part.source.media_type, 'image/png');
  assert.ok(part.source.data.length > 20);
  assert.deepEqual(body.messages[0].content[1], { type: 'text', text: '这是什么' });
});

test('OpenAI 协议图片块：image_url data URL', async () => {
  const { url, body } = await captureBody('openai');
  assert.match(url, /\/chat\/completions$/);
  const part = body.messages[0].content[0];
  assert.equal(part.type, 'image_url');
  assert.match(part.image_url.url, /^data:image\/png;base64,/);
});

test('图片块校验：非法类型/超量明说拒绝，不发请求', async () => {
  await llm.save({
    base: 'https://vision.example.com', key: 'test-key-vision',
    model: 'MiniMax-M3.1-Flash', protocol: 'anthropic', confirmKeyReuse: true,
  });
  let called = 0;
  const fetchImpl = async () => { called += 1; throw new Error('不该发'); };
  await assert.rejects(
    chatComplete([{ role: 'user', content: [{ type: 'image', mediaType: 'image/svg+xml', data: 'PHN2Zz4=' }] }],
      { fetchImpl, retries: 0 }),
    /图片块不合法/,
  );
  const parsed = parseDataUrl(PNG_1PX);
  const five = Array.from({ length: 5 }, () => ({ type: 'image', mediaType: parsed.mediaType, data: parsed.data }));
  await assert.rejects(
    chatComplete([{ role: 'user', content: five }], { fetchImpl, retries: 0 }),
    /最多发 4 张图/,
  );
  assert.equal(called, 0);
});
