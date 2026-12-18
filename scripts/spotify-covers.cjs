const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const execFile = promisify(require('node:child_process').execFile);
const { ROOT } = require('./import-sr.cjs');
const { fetchWithRetry } = require('./http-retry.cjs');
function coverPayload(bytes) {
  if (bytes.subarray(0, 3).toString('hex') !== 'ffd8ff') throw new Error('Spotify cover must be a JPEG.');
  const body = bytes.toString('base64');
  if (Buffer.byteLength(body) > 256 * 1024) throw new Error('Spotify cover base64 payload exceeds 256 KB.');
  return { body, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
}
async function prepareCover(episode, overrides) {
  const directory = path.join(ROOT, '.cache/spotify-covers');
  await fs.mkdir(directory, { recursive: true });
  const input = path.join(directory, `${episode.srEpisodeId}-source`);
  const output = path.join(directory, `${episode.srEpisodeId}.jpg`);
  const override = overrides[episode.srEpisodeId];
  if (override) await fs.copyFile(path.join(ROOT, override.assetPath), input);
  else {
    const response = await fetchWithRetry(episode.imageurl, { signal: AbortSignal.timeout(30000) });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) throw new Error(`Could not download cover for ${episode.title}: HTTP ${response.status}`);
    await fs.writeFile(input, Buffer.from(await response.arrayBuffer()));
  }
  try { await execFile(path.join(ROOT, '.venv/bin/python'), [path.join(ROOT, 'python/spotify_cover.py'), input, output]); }
  catch (error) { throw new Error(`Cover preparation failed for ${episode.title}. Use npm run season to set up Pillow, or install python/requirements.txt in .venv. ${error.stderr ?? error.message}`); }
  return coverPayload(await fs.readFile(output));
}
async function uploadCover(api, playlistId, cover) {
  await api(`playlists/${playlistId}/images`, {
    method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: cover.body,
  });
}
module.exports = { prepareCover, coverPayload, uploadCover };
