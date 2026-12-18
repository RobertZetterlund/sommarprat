const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fetchWithRetry } = require('./http-retry.cjs');
const url = 'https://api.spotify.com/v1/playlists';
function deps(fetchImpl) { const waits = [], logs = []; return { fetchImpl, sleep: async ms => waits.push(ms), log: value => logs.push(value), waits, logs }; }
test('reads retry transport failures with backoff and preserve response body', async () => {
  let calls = 0;
  const d = deps(async () => { if (++calls < 3) throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }); return new Response('{"ok":true}'); });
  assert.deepEqual(await (await fetchWithRetry(url, {}, d)).json(), { ok: true });
  assert.deepEqual(d.waits, [1000, 2000]);
  assert.match(d.logs[0], /ECONNRESET/);
});
test('ambiguous playlist creation is not replayed', async () => {
  let calls = 0;
  await assert.rejects(fetchWithRetry(url, { method: 'POST' }, deps(async () => { calls++; throw new TypeError('fetch failed'); })), /Not retried.*may already have succeeded/);
  assert.equal(calls, 1);
});
test('replacement cover uploads retry a dropped response body and accept empty 202', async () => {
  let calls = 0;
  const d = deps(async () => ++calls === 1 ? { arrayBuffer: async () => { throw new TypeError('terminated'); } } : new Response(null, { status: 202 }));
  const response = await fetchWithRetry(url + '/id/images', { method: 'PUT', body: 'base64-image' }, d);
  assert.equal(response.status, 202);
  assert.equal(await response.text(), '');
  assert.equal(calls, 2);
});
test('rate limits honor Retry-After and log the pause', async () => {
  let calls = 0;
  const d = deps(async () => ++calls === 1 ? new Response('{"error":{"message":"Too many requests"}}', { status: 429, headers: { 'Retry-After': '11' } }) : new Response('{}'));
  await fetchWithRetry(url, { method: 'POST' }, d);
  assert.deepEqual(d.waits, [11000]);
  assert.match(d.logs[0], /429.*11s/);
});
test('quota errors stop without retrying; ordinary forbidden responses are returned', async () => {
  const d = deps(async () => new Response('{"error":{"reason":"QUOTA_EXCEEDED"}}', { status: 429, headers: { 'Retry-After': '3600' } }));
  await assert.rejects(fetchWithRetry(url, {}, d), /QUOTA_EXCEEDED.*3600s/);
  assert.deepEqual(d.waits, []);
  const denied = await fetchWithRetry(url, {}, deps(async () => new Response('Denied', { status: 403 })));
  assert.equal(denied.status, 403);
});
test('retry budget is bounded and errors identify endpoint and method', async () => {
  let calls = 0;
  const d = deps(async () => { calls++; throw new TypeError('fetch failed'); });
  await assert.rejects(fetchWithRetry(url, {}, { ...d, attempts: 2 }), /GET api.spotify.com\/v1\/playlists:.*Retry limit reached/);
  assert.equal(calls, 2);
});
