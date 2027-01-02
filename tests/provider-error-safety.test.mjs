import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { randomUUID } from 'node:crypto';

test('translation API suppresses provider error details and never falls back from a supplied key', async () => {
  const oldFetch = globalThis.fetch;
  const env = Object.fromEntries(['VERCEL_ENV', 'AI_API_KEY', 'AI_BASE_URL'].map(k => [k, process.env[k]]));
  const userKey = 'dummy-user-' + randomUUID();
  process.env.VERCEL_ENV = 'preview';
  process.env.AI_API_KEY = 'dummy-server-' + randomUUID();
  process.env.AI_BASE_URL = 'http://127.0.0.1:1/mock-provider';
  const calls = [];
  let upstreamStatus = 422;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, process.env.AI_BASE_URL + '/chat/completions');
    calls.push(options.headers.Authorization === 'Bearer ' + userKey);
    return Response.json({ error: { message: 'Internal diagnostic ' + userKey } }, { status: upstreamStatus });
  };

  let server;
  try {
    const { default: translate } = await import('../api/translate.js');
    server = createServer(translate);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const send = key => new Promise((resolve, reject) => {
      const headers = { 'Content-Type': 'application/json' };
      if (key) headers['X-Gemini-Api-Key'] = key;
      const req = request({
        host: '127.0.0.1', port: server.address().port, path: '/api/translate',
        method: 'POST', headers, agent: false,
      }, res => {
        let body = '';
        res.on('data', chunk => { body += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, body }));
        res.on('error', reject);
      });
      req.on('error', reject);
      req.end(JSON.stringify({ image: 'data:image/png;base64,AA==' }));
    });

    const withoutKey = await send();
    assert.equal(JSON.parse(withoutKey.body).code, 'MISSING_KEY');
    assert.deepEqual(calls, []);

    const diagnostic = await send(userKey);
    assert.equal(diagnostic.status, 502);
    assert.equal(diagnostic.body.includes(userKey), false);
    assert.equal(diagnostic.body.includes('Internal diagnostic'), false);
    assert.deepEqual(calls, [true]);

    process.env.VERCEL_ENV = 'production';
    upstreamStatus = 401;
    const rejected = await send(userKey);
    assert.equal(rejected.status, 502);
    assert.equal(rejected.body.includes(userKey), false);
    assert.deepEqual(calls, [true, true]);
  } finally {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    globalThis.fetch = oldFetch;
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
