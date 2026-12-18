const { setTimeout: delay } = require('node:timers/promises');
// Reads and replacement PUTs can be repeated after a dropped connection.
// A playlist-creation POST may already have succeeded, so never replay it blindly.
async function fetchWithRetry(url, options = {}, dependencies = {}) {
  const { fetchImpl = fetch, sleep = delay, log = console.warn, attempts = 5 } = dependencies;
  const method = (options.method ?? 'GET').toUpperCase();
  const safe = ['GET', 'HEAD', 'PUT'].includes(method);
  const target = `${method} ${new URL(url).hostname}${new URL(url).pathname}`;
  for (let attempt = 0; attempt < attempts; attempt++) {
    let response, body;
    try {
      response = await fetchImpl(url, { ...options, signal: AbortSignal.timeout(30000) });
      // Buffer the body too: network failures can happen after headers arrive.
      body = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      const code = error.cause?.code ?? error.code ?? error.name;
      if (!safe || attempt === attempts - 1) {
        throw new Error(`${target}: network request failed (${code}: ${error.message}). ${safe ? 'Retry limit reached; rerun to resume.' : 'Not retried because the write may already have succeeded; rerun to reconcile saved playlist IDs.'}`);
      }
      const seconds = Math.min(2 ** attempt, 30);
      log(`${target}: connection failed (${code}); retrying in ${seconds}s (${attempt + 1}/${attempts - 1}).`);
      await sleep(seconds * 1000);
      continue;
    }
    if (response.status === 429) {
      let detail;
      try { detail = JSON.parse(body.toString()).error; } catch { /* Preserve generic 429 handling. */ }
      const seconds = Math.max(Number(response.headers.get('retry-after')) || 5, 1);
      if (detail?.reason === 'QUOTA_EXCEEDED') {
        throw new Error(`${target}: HTTP 429 QUOTA_EXCEEDED. Stop requests and retry after at least ${seconds}s; no automatic retry.`);
      }
      if (attempt === attempts - 1) throw new Error(`${target}: HTTP 429 rate limit persists after ${attempts} attempts. Retry after at least ${seconds}s.`);
      log(`${target}: HTTP 429 rate limited; waiting Retry-After ${seconds}s (${attempt + 1}/${attempts - 1}).`);
      await sleep(seconds * 1000);
      continue;
    }
    if (response.status >= 500 && safe && attempt < attempts - 1) {
      const seconds = Math.min(2 ** attempt, 30);
      log(`${target}: HTTP ${response.status}; retrying in ${seconds}s (${attempt + 1}/${attempts - 1}).`);
      await sleep(seconds * 1000);
      continue;
    }
    return new Response(body.length ? body : null, { status: response.status, statusText: response.statusText, headers: response.headers });
  }
  throw new Error(`${target}: retry limit reached.`);
}
module.exports = { fetchWithRetry };
