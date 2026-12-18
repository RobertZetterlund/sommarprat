const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isThemeSong, excludeThemeSongs } = require('./track-policy.cjs');
const { aggregate } = require('./export-ui.cjs');

test('theme composition is excluded across punctuation, case, and release variants', () => {
  for (const title of [
    'Sommar, sommar, sommar', 'SOMMAR SOMMAR SOMMAR',
    'Sommar – sommar – sommar (Instrumental)', 'Sommar, sommar, sommar - 1995 Remastered Version',
    'Signatur: Sommar / sommar / sommar',
  ]) {
    assert.equal(isThemeSong({ title }), true, title);
    assert.equal(isThemeSong({ track: { name: title } }), true, title);
    assert.equal(isThemeSong({ name: title }), true, title);
  }
  assert.equal(isThemeSong({ id: '4OWOm8ol4P3uUT81eyRZxE', name: 'Unknown title' }), true);
  for (const title of ['Sommaren är kort', 'Sommar och sol', 'Sommar', 'Sommar sommar']) {
    assert.equal(isThemeSong({ title }), false, title);
  }
});
test('excluded source songs keep an audit record and cached imports remain idempotent', () => {
  const theme = { title: 'Sommar, sommar, sommar', starttimeutc: '2026-06-20T11:00:00Z' };
  const song = { title: 'Fragile', starttimeutc: '2026-06-20T11:05:00Z' };
  const result = excludeThemeSongs({ tracks: [theme, song] });
  assert.deepEqual(result.tracks, [song]);
  assert.deepEqual(result.excludedTracks, [{ ...theme, reason: 'programme-theme' }]);
  assert.deepEqual(excludeThemeSongs(result), result);
});
test('the theme cannot affect rankings, popularity, release years, or playlist duration', () => {
  const song = { track: { id: 'theme', name: 'Sommar, sommar, sommar (Remastered)' },
    album: { id: 'album', name: 'Album' }, artists: [{ id: 'artist', name: 'Artist' }],
    popularity: 70, release_date: '1960-01-01', duration_ms: 100000 };
  const stats = aggregate([[2026, [{ playlistId: 'playlist', dob: '1990-01-01', tracks: [song] }]]]);
  for (const field of ['tracks', 'albums', 'artists', 'popularity', 'years', 'ages', 'recency']) {
    assert.deepEqual(stats[field], {}, field);
  }
  assert.deepEqual(stats.songAmount, [{ 2026: 0 }]);
  assert.deepEqual(stats.duration, [{ 2026: 0 }]);
});
