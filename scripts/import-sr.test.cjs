const { test } = require('node:test');
const assert = require('node:assert/strict');
const { srDate, stockholmTime, fetchEpisodes, isSummerEpisode, normalizeSongs } = require('./import-sr.cjs');

test('SR timestamps are UTC; query parameters are Swedish local time, including DST', () => {
  assert.equal(srDate('/Date(1692529200000)/').toISOString(), '2023-08-20T11:00:00.000Z');
  assert.equal(stockholmTime('2023-08-20T11:00:00Z'), '2023-08-20T13:00:00');
  assert.equal(stockholmTime('2023-12-20T11:00:00Z'), '2023-12-20T12:00:00');
  assert.throws(() => srDate('invalid'));
});
test('all episode pages are read and duplicate episode IDs removed', async () => {
  const pages = [];
  const episodes = await fetchEpisodes(2023, async url => {
    const page = Number(new URL(url).searchParams.get('page')); pages.push(page);
    return { episodes: [{ id: page }, { id: 1 }], pagination: { totalpages: 2 } };
  });
  assert.deepEqual(pages, [1, 2]);
  assert.deepEqual(episodes.map(e => e.id), [1, 2]);
});
test('announcements and extra interviews are excluded, genuine broadcasts retained', () => {
  const episode = { title: 'A host', broadcasttime: {
    starttimeutc: '/Date(1692529200000)/', endtimeutc: '/Date(1692534600000)/',
  } };
  assert.equal(isSummerEpisode(episode, 2023), true);
  assert.equal(isSummerEpisode({ ...episode, title: 'Årets Sommarvärdar presenteras' }, 2023), false);
  assert.equal(isSummerEpisode({ title: 'Fråga Värden – a host' }, 2023), false);
  assert.equal(isSummerEpisode(episode, 2024), false);
});
test('music is in broadcast order and adjacent programmes cannot leak in', () => {
  const songs = [
    { title: ' Last ', artist: ' Artist ', starttimeutc: '/Date(1692530000000)/' },
    { title: 'Outside', starttimeutc: '/Date(1692520000000)/' },
    { title: 'First', starttimeutc: '/Date(1692529200000)/' },
    { title: 'Next show', starttimeutc: '/Date(1692534600000)/' },
  ];
  const result = normalizeSongs(songs, '2023-08-20T11:00:00Z', '2023-08-20T12:30:00Z');
  assert.deepEqual(result.map(s => s.title), ['First', 'Last']);
  assert.equal(result[1].artist, 'Artist');
});

test('the 2023–2026 backfill covers every broadcast day with songs inside its own time window', async () => {
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const { SOURCE_DIR } = require('./import-sr.cjs');
  let total = 0;
  for (const year of [2023, 2024, 2025, 2026]) {
    const source = JSON.parse(await fs.readFile(path.join(SOURCE_DIR, `${year}.json`), 'utf8'));
    assert.equal(source.complete, true);
    assert.equal(source.episodes.length, 58);
    assert.equal(new Set(source.episodes.map(e => e.srEpisodeId)).size, 58);
    for (const [index, episode] of source.episodes.entries()) {
      assert.equal(episode.tracks.some(require("./track-policy.cjs").isThemeSong), false);
      assert.ok(episode.tracks.length > 0);
      assert.ok(episode.imageurl.startsWith('https://static-cdn.sr.se/'));
      if (index) assert.equal(new Date(episode.date) - new Date(source.episodes[index - 1].date), 86400000);
      const query = new URL(episode.songsUrl).searchParams;
      assert.equal(query.get('startdatetime'), stockholmTime(episode.starttimeutc));
      assert.equal(query.get('enddatetime'), stockholmTime(episode.endtimeutc));
      for (const [songIndex, song] of episode.tracks.entries()) {
        assert.ok(song.title.length > 0);
        assert.ok(song.starttimeutc >= episode.starttimeutc && song.starttimeutc < episode.endtimeutc);
        if (songIndex) assert.ok(song.starttimeutc >= episode.tracks[songIndex - 1].starttimeutc);
      }
      total += episode.tracks.length;
    }
  }
  assert.equal(total, 3189);
});
