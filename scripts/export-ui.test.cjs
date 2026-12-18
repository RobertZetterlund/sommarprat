const { test } = require('node:test');
const assert = require('node:assert/strict');
const { aggregate } = require('./export-ui.cjs');
const track = { track: { id: 'song', name: 'Song' }, album: { id: 'album', name: 'Album', img: 'cover' },
  artists: [{ id: 'artist', name: 'Artist' }], duration_ms: 1000, popularity: null, release_date: '2020-01-01' };

test('regenerated statistics include new years without treating missing popularity or birthdays as zero', () => {
  const stats = aggregate([
    [2023, [{ playlistId: 'old', dob: '1990-01-01', tracks: [{ ...track, popularity: 0 }] }]],
    [2024, [{ playlistId: 'new', dob: null, tracks: [track, track] }]],
  ]);
  assert.equal(stats.tracks.song.count, 3);
  assert.equal(stats.artists.artist.count, 3);
  assert.equal(stats.albums.album.count, 3);
  assert.equal(stats.all[2023].trackCount.song, 1);
  assert.equal(stats.all[2024].trackCount.song, 3);
  assert.deepEqual(stats.popularity, { old: 0 });
  assert.deepEqual(stats.ages, { 30: 1 });
  assert.deepEqual(stats.recency, { 3: 1, 4: 2 });
  assert.deepEqual(stats.duration, [{ 2023: 1000 }, { 2024: 2000 }]);
  assert.deepEqual(stats.songAmount, [{ 2023: 1 }, { 2024: 2 }]);
});
test('future release dates do not create negative recency values', () => {
  const stats = aggregate([[2023, [{ playlistId: 'new', tracks: [{ ...track, release_date: '2024-01-01' }] }]]]);
  assert.deepEqual(stats.recency, {});
  assert.deepEqual(stats.years, {});
  assert.equal(stats.tracks.song.count, 1);
});
