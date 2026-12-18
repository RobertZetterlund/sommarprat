const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { ROOT } = require('./import-sr.cjs');
const REDIRECT = 'http://127.0.0.1:8888/callback';
const TOKEN_FILE = path.join(ROOT, '.cache/spotify-session.json');

const BASE_SCOPES = ['playlist-modify-public', 'playlist-read-private', 'user-read-private'];
function missingScopes(session, required) {
  const granted = new Set((session?.scope ?? '').split(/\s+/));
  return required.filter(scope => !granted.has(scope));
}
async function readSpotifyResponse(response) {
  const body = await response.text();
  return body.trim() ? JSON.parse(body) : null;
}
async function spotifyClient({ uploadImages = false } = {}) {
  const requiredScopes = [...BASE_SCOPES, ...(uploadImages ? ['ugc-image-upload'] : [])];
  try { process.loadEnvFile(path.join(ROOT, '.env')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const clientId = process.env.CLIENT_ID;
  if (!/^[a-f0-9]{32}$/i.test(clientId ?? '')) {
    throw new Error('Set a real CLIENT_ID in the ignored .env file. Register http://127.0.0.1:8888/callback in Spotify.');
  }
  let session;
  try { session = JSON.parse(await fs.readFile(TOKEN_FILE, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (session?.clientId !== clientId) session = undefined;

  async function exchange(params) {
    const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
    if (process.env.CLIENT_SECRET) headers.Authorization = 'Basic ' +
      Buffer.from(`${clientId}:${process.env.CLIENT_SECRET}`).toString('base64');
    const response = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST', headers, body: new URLSearchParams({ client_id: clientId, ...params }),
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(`Spotify token exchange failed (HTTP ${response.status}). Check app credentials and redirect URI.`);
    const data = await response.json();
    session = { clientId, access_token: data.access_token, refresh_token: data.refresh_token ?? session?.refresh_token,
      scope: data.scope ?? session?.scope ?? '', expiresAt: Date.now() + data.expires_in * 1000 };
    await fs.mkdir(path.dirname(TOKEN_FILE), { recursive: true, mode: 0o700 });
    await fs.writeFile(TOKEN_FILE, JSON.stringify(session), { mode: 0o600 });
  }

  async function signIn() {
    const state = crypto.randomBytes(32).toString('hex');
    const verifier = crypto.randomBytes(48).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    await new Promise((resolve, reject) => {
      let exchanging = false;
      const server = http.createServer(async (req, res) => {
        const url = new URL(req.url, REDIRECT);
        if (url.pathname === '/login') {
          const authorize = new URL('https://accounts.spotify.com/authorize');
          authorize.search = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: REDIRECT,
            state, code_challenge_method: 'S256', code_challenge: challenge,
            scope: requiredScopes.join(' ') });
          res.writeHead(302, { Location: authorize.href }); res.end(); return;
        }
        if (url.pathname !== '/callback') {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end('<a href="/login">Sign in to Spotify to import Sommarprat playlists</a>'); return;
        }
        if (url.searchParams.get('state') !== state || !url.searchParams.get('code') || exchanging) {
          res.writeHead(400); res.end('Spotify sign-in was not completed. Return to /login to try again.'); return;
        }
        exchanging = true;
        try {
          await exchange({ grant_type: 'authorization_code', code: url.searchParams.get('code'),
            redirect_uri: REDIRECT, code_verifier: verifier });
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('Spotify connected. You can close this tab; the import is running.');
          server.close(); clearTimeout(timeout); resolve();
        } catch (error) {
          res.writeHead(500); res.end(error.message); server.close(); clearTimeout(timeout); reject(error);
        }
      });
      const timeout = setTimeout(() => { server.close(); reject(new Error('Spotify sign-in timed out. Run the command again.')); }, 15 * 60 * 1000);
      server.on('error', error => { clearTimeout(timeout); reject(error); });
      server.listen(8888, '127.0.0.1', () => console.log('Spotify sign-in: http://127.0.0.1:8888/login'));
    });
  }
  if (!session || missingScopes(session, requiredScopes).length) await signIn();
  if (missingScopes(session, requiredScopes).length) throw new Error("Spotify did not grant all required permissions; authorize the requested scopes and retry.");

  async function api(endpoint, options = {}) {
    const url = endpoint.startsWith('https://api.spotify.com/v1/') ? endpoint : `https://api.spotify.com/v1/${endpoint}`;
    for (let attempt = 0; attempt < 8; attempt++) {
      if (Date.now() >= session.expiresAt - 60000) await exchange({ grant_type: 'refresh_token', refresh_token: session.refresh_token });
      await delay(250);
      const response = await fetch(url, { ...options, headers: {
        Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json', ...options.headers,
      }, signal: AbortSignal.timeout(30000) });
      if (response.status === 401 && attempt === 0) { session.expiresAt = 0; continue; }
      if (response.status === 429) { await delay(Math.max(Number(response.headers.get('retry-after')) || 5, 1) * 1000); continue; }
      if (!response.ok) {
        // Never retry ambiguous writes: a successful creation whose response was
        // lost is found again by its SR episode marker on the next run.
        if (response.status >= 500 && !options.method) { await delay(2 ** attempt * 1000); continue; }
        const body = await response.text();
        let detail = body;
        try { const parsed = JSON.parse(body); detail = parsed.error?.message ?? parsed.error_description ?? body; }
        catch { /* Spotify also returns plain-text account entitlement errors. */ }
        throw new Error(`Spotify HTTP ${response.status} for ${new URL(url).pathname}: ${String(detail).slice(0, 1000)}`);
      }
      return readSpotifyResponse(response);
    }
    throw new Error('Spotify rate-limit/retry budget reached. Run the same command later to resume.');
  }
  return api;
}
module.exports = { spotifyClient, missingScopes, readSpotifyResponse };
