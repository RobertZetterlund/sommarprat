const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { ROOT } = require('./import-sr.cjs');
const { loadImageOverrides, withPortrait } = require('./portraits.cjs');
const { pageMetadata, trustedSource } = require('./refresh-portraits.cjs');

test('portraits come from the episode page metadata and trusted SR image hosts', () => {
  assert.deepEqual(pageMetadata('<meta content="https://static-cdn.sr.se/p.jpg?a=1&amp;b=2" property="og:image"><h1>Host &amp; Friend</h1><span>Foto: <!-- -->Photographer/SR</span>'), {
    title: 'Host & Friend', imageUrl: 'https://static-cdn.sr.se/p.jpg?a=1&b=2', credit: 'Photographer/SR',
  });
  assert.equal(trustedSource('https://www.sverigesradio.se/avsnitt/host', 'https://static-cdn.sr.se/image.jpg'), true);
  assert.equal(trustedSource('https://fake-sverigesradio.se/host', 'https://static-cdn.sr.se/image.jpg'), false);
  assert.equal(trustedSource('https://www.sverigesradio.se/host', 'https://static-cdn.sr.se.example.test/image.jpg'), false);
});
test('downloaded replacements retain provenance and are ready for same-origin serving', async () => {
  const overrides = await loadImageOverrides();
  assert.ok(Object.keys(overrides).length >= 54);
  const seen = new Map();
  for (const [id, portrait] of Object.entries(overrides)) {
    assert.equal(portrait.sourcePageTitle, portrait.title);
    assert.equal(trustedSource(portrait.sourcePage, portrait.imageUrl), true);
    assert.match(portrait.searchQuery, /sommarprat/);
    assert.ok(portrait.credit.length > 0);
    assert.equal(portrait.publicPath, `/hosts/${id}.jpg`);
    const bytes = await fs.readFile(path.join(ROOT, portrait.assetPath));
    assert.ok(bytes.length > 5000);
    assert.equal(bytes.subarray(0, 3).toString('hex'), 'ffd8ff');
    const hash = crypto.createHash('sha256').update(bytes).digest('hex');
    assert.equal(hash, portrait.sha256);
    assert.notEqual(hash, portrait.replacedImageSha256);
    if (seen.has(hash)) assert.equal(seen.get(hash), portrait.title, `Image shared by different hosts: ${portrait.title}`);
    seen.set(hash, portrait.title);
    const episode = { srEpisodeId: Number(id), title: portrait.title, imageurl: portrait.originalImageUrl };
    assert.equal(withPortrait(episode, overrides).imageurl, portrait.publicPath);
    assert.equal(episode.imageurl, portrait.originalImageUrl);
  }
});
