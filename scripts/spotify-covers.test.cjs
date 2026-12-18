const { test } = require('node:test');
const assert = require('node:assert/strict');
const { coverPayload, uploadCover } = require('./spotify-covers.cjs');
const { missingScopes, readSpotifyResponse } = require('./spotify.cjs');
test('cover limits apply to encoded payload, not just JPEG file size', () => {
  const jpeg = Buffer.alloc(190000); jpeg.set([255, 216, 255]);
  const cover = coverPayload(jpeg);
  assert.ok(Buffer.byteLength(cover.body) <= 256 * 1024);
  assert.deepEqual(Buffer.from(cover.body, 'base64'), jpeg);
  const large = Buffer.alloc(200000); large.set([255, 216, 255]);
  assert.throws(() => coverPayload(large), /256 KB/);
  assert.throws(() => coverPayload(Buffer.from('not JPEG')), /JPEG/);
});
test('uploads raw base64 with JPEG content type to the playlist image endpoint', async () => {
  let request;
  await uploadCover(async (...args) => { request = args; }, 'playlist123', { body: '/9j/test' });
  assert.deepEqual(request, ['playlists/playlist123/images', {
    method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: '/9j/test',
  }]);
  await assert.rejects(uploadCover(async () => { throw new Error('HTTP 403'); }, 'playlist123', { body: '/9j/test' }), /403/);
});
test('cover permission is requested again for old or insufficient tokens', () => {
  assert.deepEqual(missingScopes({}, ['ugc-image-upload']), ['ugc-image-upload']);
  assert.deepEqual(missingScopes({ scope: 'playlist-modify-public' }, ['ugc-image-upload']), ['ugc-image-upload']);
  assert.deepEqual(missingScopes({ scope: 'playlist-modify-public ugc-image-upload' }, ['ugc-image-upload']), []);
});
test('Spotify empty 202 upload responses succeed without JSON parsing errors', async () => {
  assert.equal(await readSpotifyResponse(new Response(null, { status: 202 })), null);
  assert.equal(await readSpotifyResponse(new Response(null, { status: 204 })), null);
  assert.deepEqual(await readSpotifyResponse(new Response('{"snapshot_id":"saved"}')), { snapshot_id: 'saved' });
});
