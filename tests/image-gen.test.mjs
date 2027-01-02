// v1.1 线 B 验收：AI 生图适配器（mock 全链，零真 key）。
// 覆盖：能力标记（MiniMax 国内支持/DeepSeek·Kimi 无生图/未实测明说）、
// generations 与 edits 请求形态（端点/鉴权头/钉死 1K/参考图 data URI）、
// URL 立即下载转 dataURL 且下载不带 key、b64_json 兜底、错误人话分类
// （401/402/429/404/5xx/超时/断网）、非幂等零重试、key 不进错误、
// 私密模式 fail-closed、费用估算。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const {
  imageGenCapability, generateAvatarImages, estimateAvatarSetCost,
  imageGenUrl, ImageGenError, IMAGE_GEN_COST_PER_IMAGE_CNY,
} = await import('../src/modules/image-gen.js');
const { PROVIDERS, providerById } = await import('../src/modules/providers.js');

const KEY = 'test-minimax-key-13579';
const CFG = {
  base: 'https://api.minimax.cn/anthropic', key: KEY,
  protocol: 'anthropic', providerId: 'minimax-cn', presetId: 'minimax-cn',
};
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);

function jsonRes(status, obj) {
  const text = JSON.stringify(obj);
  return {
    ok: status >= 200 && status < 300, status,
    headers: { get: (n) => (n.toLowerCase() === 'content-type' ? 'application/json' : null) },
    body: {
      getReader: () => {
        let sent = false;
        return {
          read: async () => (sent
            ? { done: true }
            : (sent = true, { done: false, value: new TextEncoder().encode(text) })),
          cancel: async () => {}, releaseLock: () => {},
        };
      },
    },
    text: async () => text,
  };
}
function imageRes(bytes = JPEG_BYTES, contentType = 'image/jpeg') {
  return {
    ok: true, status: 200,
    headers: { get: (n) => (n.toLowerCase() === 'content-type' ? contentType : null) },
    body: {
      getReader: () => {
        let sent = false;
        return {
          read: async () => (sent
            ? { done: true }
            : (sent = true, { done: false, value: bytes })),
          cancel: async () => {}, releaseLock: () => {},
        };
      },
    },
  };
}
// 记录全部出站的 mock：POST 生图回 URL，GET 下载回图片字节。
function mockFetch({ postStatus = 200, postBody, postError } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (init.method === 'POST') {
      if (postError) throw postError;
      return jsonRes(postStatus, postBody ?? {
        data: [{ url: 'https://cdn.example.com/a.jpg?sig=1', revised_prompt: 'x' }],
      });
    }
    return imageRes();
  };
  return { calls, fetchImpl };
}

test('能力标记：目录每家都有 imageGen，未实测/无生图明说', () => {
  for (const p of PROVIDERS) {
    assert.ok(p.imageGen && typeof p.imageGen.supported === 'boolean', p.id);
    assert.ok(typeof p.imageGen.note === 'string' && p.imageGen.note.length > 4, p.id);
  }
  const mm = providerById('minimax-cn');
  assert.equal(mm.imageGen.supported, true);
  assert.equal(mm.imageGen.model, 'MiniMax-H3-Image');
  assert.match(mm.imageGen.note, /0\.143/);
  assert.match(mm.imageGen.note, /无透明背景/);
  for (const id of ['deepseek', 'kimi-cn', 'kimi-intl', 'anthropic']) {
    assert.equal(providerById(id).imageGen.supported, false, id);
    // 波4 人话文案（d6848c3）：明确不支持的家说清画不了+换哪家 key
    assert.match(providerById(id).imageGen.note, /画不了图；想画图就换 MiniMax 国内的 key/, id);
  }
  for (const id of ['minimax-intl', 'openai', 'alibaba-cn', 'zai', 'ark', 'openrouter']) {
    assert.equal(providerById(id).imageGen.supported, false, id);
    // 未适配/未开放的家明说暂时/还没接好，不冒充已支持
    assert.match(providerById(id).imageGen.note, /(暂时画不了图|画图还没接好)/, id);
  }
});

test('imageGenCapability：provider 对象/id/cfg 三种入参，费用口径一致', () => {
  for (const input of [providerById('minimax-cn'), 'minimax-cn', CFG,
    { baseUrl: 'https://api.minimax.cn', apiKey: KEY },
    { presetId: 'minimax-flash', base: CFG.base, key: KEY }]) {
    const cap = imageGenCapability(input);
    assert.equal(cap.supported, true, JSON.stringify(input).slice(0, 60));
    assert.equal(cap.providerId, 'minimax-cn');
    assert.equal(cap.model, 'MiniMax-H3-Image');
    assert.equal(cap.costPerImageCny, IMAGE_GEN_COST_PER_IMAGE_CNY);
    assert.ok(cap.reason.length > 4);
  }
  const ds = imageGenCapability({ providerId: 'deepseek', base: 'https://api.deepseek.com/anthropic', key: KEY });
  assert.equal(ds.supported, false);
  assert.match(ds.reason, /DeepSeek 画不了图；想画图就换 MiniMax 国内的 key/);
  assert.equal(imageGenCapability(null).supported, false);
  assert.equal(imageGenCapability({ ...CFG, privateMode: true }).supported, false);
  assert.match(imageGenCapability({ ...CFG, privateMode: true }).reason, /私密模式/);
});

test('estimateAvatarSetCost：张数×0.143，无浮点长尾', () => {
  assert.equal(estimateAvatarSetCost(1), 0.143);
  assert.equal(estimateAvatarSetCost(4), 0.572);
  assert.equal(estimateAvatarSetCost(10), 1.43);
  assert.equal(estimateAvatarSetCost(0), 0);
  assert.equal(estimateAvatarSetCost(-3), 0);
  assert.equal(estimateAvatarSetCost('x'), 0);
});

test('imageGenUrl：聊天 base 剥后缀拼生图端点，不拼双层', () => {
  assert.equal(imageGenUrl('https://api.minimax.cn/anthropic', 'generations'),
    'https://api.minimax.cn/v1/images/generations');
  assert.equal(imageGenUrl('https://api.minimax.cn/v1', 'edits'),
    'https://api.minimax.cn/v1/images/edits');
  assert.equal(imageGenUrl('https://api.minimax.cn/v1/images/generations', 'edits'),
    'https://api.minimax.cn/v1/images/edits');
  assert.equal(imageGenUrl('https://api.minimax.cn', 'generations'),
    'https://api.minimax.cn/v1/images/generations');
});

test('generations：请求形态（端点/Bearer/钉死 1K）+ URL 立即下载转 dataURL', async () => {
  const { calls, fetchImpl } = mockFetch();
  const out = await generateAvatarImages({
    cfg: CFG, prompt: '一位御姐形象，黑色长发', count: 1, fetchImpl,
  });
  assert.equal(calls.length, 2); // 1 POST + 1 下载
  const post = calls[0];
  assert.equal(post.url, 'https://api.minimax.cn/v1/images/generations');
  assert.equal(post.init.method, 'POST');
  assert.equal(post.init.headers.Authorization, `Bearer ${KEY}`);
  assert.equal(post.init.redirect, 'error');
  const body = JSON.parse(post.init.body);
  assert.equal(body.model, 'MiniMax-H3-Image');
  assert.equal(body.prompt, '一位御姐形象，黑色长发');
  assert.equal(body.n, 1);
  assert.equal(body.area, '1K'); // 钉死控费，不吃官方默认 4K
  assert.equal(body.aspect_ratio, '1:1');
  assert.equal(body.response_format, 'url');
  assert.ok(!('images' in body));
  // 下载不带 key（签名链接去 CDN 域）
  const dl = calls[1];
  assert.equal(dl.url, 'https://cdn.example.com/a.jpg?sig=1');
  assert.ok(!dl.init.headers.Authorization);
  assert.equal(out.images.length, 1);
  assert.equal(out.images[0].mime, 'image/jpeg');
  assert.ok(out.images[0].dataUrl.startsWith('data:image/jpeg;base64,'));
  const roundTrip = Buffer.from(out.images[0].dataUrl.split(',')[1], 'base64');
  assert.deepEqual([...roundTrip], [...JPEG_BYTES]);
  assert.equal(out.costCny, 0.143);
  assert.equal(out.transport, 'injected');
});

test('edits：参考图走 edits，data URI 进 images[].image_url，多张计数计费', async () => {
  const ref = 'data:image/jpeg;base64,/9j/4AAQ';
  const { calls, fetchImpl } = mockFetch({
    postBody: { data: [{ url: 'https://cdn.example.com/1.jpg' }, { url: 'https://cdn.example.com/2.jpg' }] },
  });
  const out = await generateAvatarImages({
    cfg: CFG, prompt: '保持同一角色，换成微笑状态',
    referenceImages: [ref, { dataUrl: ref }], count: 2, fetchImpl,
  });
  assert.equal(calls[0].url, 'https://api.minimax.cn/v1/images/edits');
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual(body.images, [{ image_url: ref }, { image_url: ref }]);
  assert.equal(body.n, 2);
  assert.equal(out.images.length, 2);
  assert.equal(out.costCny, 0.286);
});

test('b64_json 兜底：服务端直回 base64 不再下载', async () => {
  const b64 = Buffer.from(JPEG_BYTES).toString('base64');
  const { calls, fetchImpl } = mockFetch({ postBody: { data: [{ b64_json: b64 }] } });
  const out = await generateAvatarImages({ cfg: CFG, prompt: 'x', fetchImpl });
  assert.equal(calls.length, 1);
  assert.equal(out.images[0].dataUrl, `data:image/jpeg;base64,${b64}`);
});

test('错误分类人话 + 零重试：401/402/429/404/500 各只发一次 POST', async () => {
  const cases = [
    [401, 'auth', /key 被拒绝/], [403, 'auth', /key 被拒绝/],
    [402, 'balance', /余额不足/], [429, 'rate-limit', /限流/],
    [404, 'not-supported', /这家画不了图（404）：换 MiniMax 国内或 OpenDesign 中国站的 key 才能画图/], [500, 'server', /服务出错/],
    [400, 'content', /上游原因：upstream says/],
  ];
  for (const [status, kind, re] of cases) {
    const { calls, fetchImpl } = mockFetch({
      postStatus: status,
      postBody: { error: { message: `upstream says ${KEY} bad` } },
    });
    await assert.rejects(
      generateAvatarImages({ cfg: CFG, prompt: 'x', fetchImpl }),
      (e) => {
        assert.ok(e instanceof ImageGenError);
        assert.equal(e.kind, kind, String(status));
        assert.equal(e.status, status);
        assert.match(e.message, re);
        assert.ok(!e.message.includes(KEY), 'key 不进 message');
        assert.ok(!(e.detail || '').includes(KEY), 'key 不进 detail');
        return true;
      });
    assert.equal(calls.filter((c) => c.init.method === 'POST').length, 1,
      `${status} 非幂等零重试`);
  }
});

test('超时/断网：明说可能已扣费，零重试', async () => {
  // 超时：fetch 挂到 abort
  let posts = 0;
  const hangFetch = (url, init) => new Promise((_, reject) => {
    posts += 1;
    init.signal.addEventListener('abort', () => {
      const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
    });
  });
  await assert.rejects(
    generateAvatarImages({ cfg: CFG, prompt: 'x', fetchImpl: hangFetch, timeoutMs: 30 }),
    (e) => e.kind === 'timeout' && /可能仍在生成并计费/.test(e.message));
  assert.equal(posts, 1);
  // 断网
  const { calls, fetchImpl } = mockFetch({ postError: new Error(`fetch failed ${KEY}`) });
  await assert.rejects(
    generateAvatarImages({ cfg: CFG, prompt: 'x', fetchImpl }),
    (e) => e.kind === 'network' && /可能已到达服务端并计费/.test(e.message)
      && !(e.detail || '').includes(KEY));
  assert.equal(calls.length, 1);
});

test('出站前拒绝零 fetch：不支持的供应商/私密/无 key/坏入参', async () => {
  const { calls, fetchImpl } = mockFetch();
  await assert.rejects(
    generateAvatarImages({
      cfg: { providerId: 'deepseek', base: 'https://api.deepseek.com/anthropic', key: KEY },
      prompt: 'x', fetchImpl,
    }),
    (e) => e.kind === 'not-supported' && /DeepSeek 画不了图；想画图就换 MiniMax 国内的 key/.test(e.message));
  await assert.rejects(
    generateAvatarImages({ cfg: { ...CFG, privateMode: true }, prompt: 'x', fetchImpl }),
    (e) => e.kind === 'private');
  await assert.rejects(
    generateAvatarImages({ cfg: { ...CFG, key: '' }, prompt: 'x', fetchImpl }),
    (e) => e.kind === 'no-key');
  await assert.rejects(
    generateAvatarImages({ cfg: CFG, prompt: '  ', fetchImpl }),
    (e) => e.kind === 'bad-input');
  await assert.rejects(
    generateAvatarImages({ cfg: CFG, prompt: 'x', count: 11, fetchImpl }),
    (e) => e.kind === 'bad-input');
  await assert.rejects(
    generateAvatarImages({
      cfg: CFG, prompt: 'x', fetchImpl,
      referenceImages: Array(17).fill('data:image/png;base64,AAAA'),
    }),
    (e) => e.kind === 'bad-input' && /最多 16/.test(e.message));
  await assert.rejects(
    generateAvatarImages({
      cfg: CFG, prompt: 'x', fetchImpl, referenceImages: ['not-an-image'],
    }),
    (e) => e.kind === 'bad-input');
  assert.equal(calls.length, 0, '全部出站前拒绝，零 fetch');
});

test('下载失败明说再扣费；空 data 明说可能已扣费', async () => {
  const dlFail = async (url, init) => (init.method === 'POST'
    ? jsonRes(200, { data: [{ url: 'https://cdn.example.com/gone.jpg' }] })
    : { ok: false, status: 410, headers: { get: () => null }, body: null });
  await assert.rejects(
    generateAvatarImages({ cfg: CFG, prompt: 'x', fetchImpl: dlFail }),
    (e) => e.kind === 'download' && /再扣费/.test(e.message));
  const { fetchImpl } = mockFetch({ postBody: { data: [] } });
  await assert.rejects(
    generateAvatarImages({ cfg: CFG, prompt: 'x', fetchImpl }),
    (e) => e.kind === 'bad-shape' && /可能已扣费/.test(e.message));
});

test('OpenDesign Seedream 便宜档：能力/费用/文生图+参考图请求形态', async () => {
  const cfg = {
    base: 'https://api.opendesign.cn/v1', key: 'test-od-key-24680',
    protocol: 'openai', providerId: 'opendesign-cn',
  };
  const cap = imageGenCapability(cfg);
  assert.equal(cap.supported, true);
  assert.equal(cap.model, 'seedream-5.0-flash');
  assert.equal(cap.costPerImageCny, 0.12);
  assert.equal(estimateAvatarSetCost(4, cfg), 0.48);
  assert.equal(estimateAvatarSetCost(4), 0.572); // MiniMax 默认不变
  // host 兜底认得出
  assert.equal(imageGenCapability({ base: 'https://api.opendesign.cn' }).supported, true);

  const { calls, fetchImpl } = mockFetch();
  const r = await generateAvatarImages({
    cfg, prompt: '粉色裙子自拍', count: 1, aspectRatio: '3:4',
    referenceImages: ['data:image/jpeg;base64,AAAA'], fetchImpl,
  });
  assert.equal(calls[0].url, 'https://api.opendesign.cn/v1/images/generations');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.model, 'seedream-5.0-flash');
  assert.equal(body.size, '1K');
  assert.deepEqual(body.image, ['data:image/jpeg;base64,AAAA']);
  assert.equal(body.area, undefined);
  assert.equal(r.costCny, 0.12);
  assert.ok(r.images[0].dataUrl.startsWith('data:image/jpeg;base64,'));
  // 下载不带 key
  assert.equal(calls[1].init.headers.Authorization, undefined);
});

test('OpenDesign 402 人话降级指向 OpenDesign 后台', async () => {
  const cfg = {
    base: 'https://api.opendesign.cn/v1', key: 'test-od-key-24680',
    protocol: 'openai', providerId: 'opendesign-cn',
  };
  const { fetchImpl } = mockFetch({
    postStatus: 402, postBody: { error: { message: 'insufficient balance' } },
  });
  await assert.rejects(
    generateAvatarImages({ cfg, prompt: 'x', fetchImpl }),
    (e) => e.kind === 'balance' && /OpenDesign/.test(e.message),
  );
});

test('MiniMax 402 明说换 Plan key（2027-01-02 真探：标准key余额不足）', async () => {
  const cfg = {
    base: 'https://api.minimax.cn', key: 'test-mm-key-13579',
    protocol: 'openai', providerId: 'minimax-cn',
  };
  const { fetchImpl } = mockFetch({
    postStatus: 402,
    postBody: { type: 'error', error: { type: 'insufficient_balance_error', message: 'insufficient balance (1008)' } },
  });
  await assert.rejects(
    generateAvatarImages({ cfg, prompt: 'x', fetchImpl }),
    (e) => e.kind === 'balance' && /Plan key/.test(e.message),
  );
});
