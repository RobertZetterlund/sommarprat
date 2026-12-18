const fs = require('node:fs/promises');
const path = require('node:path');
const { ROOT, SOURCE_DIR, atomicJson } = require('./import-sr.cjs');
const { isThemeSong } = require('./track-policy.cjs');
const { loadImageOverrides, withPortrait, copyPortraitsToUi } = require('./portraits.cjs');

function aggregate(years) {
  const counts = { trackCount: {}, artistCount: {}, albumCount: {}, yearCount: {}, recencyBox: {}, ageBox: {} };
  const meta = { tracks: {}, artists: {}, albums: {} };
  const snapshots = {}, popularity = {}, duration = [], songAmount = [];
  const inc = (box, id) => { box[id] = (box[id] ?? 0) + 1; };
  for (const [year, episodes] of [...years].sort(([a], [b]) => a - b)) {
    let totalDuration = 0, totalSongs = 0;
    for (const episode of episodes) {
      const availablePopularity = [];
      for (const track of episode.tracks) {
        if (isThemeSong(track)) continue;
        inc(counts.trackCount, track.track.id); meta.tracks[track.track.id] = { album: track.album, artists: track.artists, track: track.track };
        inc(counts.albumCount, track.album.id); meta.albums[track.album.id] = { album: track.album, artist: track.artists[0] };
        for (const artist of track.artists) { inc(counts.artistCount, artist.id); meta.artists[artist.id] = artist; }
        if (Number.isFinite(track.popularity)) availablePopularity.push(track.popularity);
        totalDuration += Number.isFinite(track.duration_ms) ? track.duration_ms : 0; totalSongs++;
        const releaseYear = Number.parseInt(track.release_date?.slice(0, 4), 10);
        if (Number.isInteger(releaseYear) && releaseYear <= year) {
          inc(counts.yearCount, releaseYear); inc(counts.recencyBox, year - releaseYear);
          const birthYear = Number.parseInt(episode.dob?.slice(0, 4), 10);
          if (Number.isInteger(birthYear)) inc(counts.ageBox, releaseYear - birthYear);
        }
      }
      if (availablePopularity.length) popularity[episode.playlistId] = availablePopularity.reduce((a, b) => a + b, 0) / availablePopularity.length;
    }
    snapshots[year] = structuredClone(counts);
    duration.push({ [year]: episodes.length ? totalDuration / episodes.length : 0 });
    songAmount.push({ [year]: episodes.length ? totalSongs / episodes.length : 0 });
  }
  const top = box => Object.entries(box).sort(([, a], [, b]) => b - a).slice(0, 50).map(([id]) => id);
  const output = {};
  for (const [field, type] of [['trackCount', 'tracks'], ['albumCount', 'albums'], ['artistCount', 'artists']]) {
    const ids = top(counts[field]);
    output[type] = Object.fromEntries(ids.map(id => [id, { ...meta[type][id], count: counts[field][id] }]));
    for (const snapshot of Object.values(snapshots)) snapshot[field] = Object.fromEntries(ids.filter(id => id in snapshot[field]).map(id => [id, snapshot[field][id]]));
  }
  return { ...output, all: snapshots, years: counts.yearCount, recency: counts.recencyBox,
    ages: counts.ageBox, popularity, duration, songAmount };
}

async function main() {
  const uiRoot = path.resolve(process.argv[2] ?? path.join(ROOT, '../sommarprat-ui'));
  await fs.access(path.join(uiRoot, 'public/data'));
  const years = process.argv.slice(3).length ? process.argv.slice(3).map(Number) : [2023, 2024, 2025, 2026];
  if (years.some(year => !Number.isInteger(year) || year < 2005 || year > new Date().getFullYear())) throw new Error("Invalid export year.");
  const imageOverrides = await loadImageOverrides();
  const metadataByYear = new Map();
  // Validate all years before changing either statistics or UI data.
  for (const year of years) {
    const source = JSON.parse(await fs.readFile(path.join(SOURCE_DIR, `${year}.json`), 'utf8'));
    const metadata = JSON.parse(await fs.readFile(path.join(ROOT, 'playlist_creation/data', `${year}.json`), 'utf8'));
    if (!source.complete || !source.episodes.length || metadata.length !== source.episodes.length ||
      metadata.some(episode => !/^[a-zA-Z0-9]{22}$/.test(episode.playlistId ?? ''))) throw new Error(`${year} is not fully created in Spotify.`);
    for (const episode of source.episodes) {
      if (!metadata.some(item => item.episodeUrl === episode.episodeUrl && item.date === episode.date)) throw new Error(`${year} is missing ${episode.title}.`);
    }
    metadataByYear.set(year, metadata.map(episode => {
      const sourceEpisode = source.episodes.find(item => item.episodeUrl === episode.episodeUrl && item.date === episode.date);
      return { ...episode, imageurl: withPortrait(sourceEpisode, imageOverrides).imageurl };
    }));
    await fs.access(path.join(ROOT, 'python/thumbnails', `${year}.jpg`));
  }
  const analysisRoot = path.join(ROOT, 'playlist_analysis/data');
  const allYears = [];
  for (const year of (await fs.readdir(analysisRoot)).filter(year => /^\d{4}$/.test(year))) {
    const episodes = [];
    for (const file of (await fs.readdir(path.join(analysisRoot, year))).filter(file => file.endsWith('.json')).sort()) {
      episodes.push(JSON.parse(await fs.readFile(path.join(analysisRoot, year, file), 'utf8')));
    }
    // New years must contain exactly the current generated playlists.
    if (metadataByYear.has(Number(year))) {
      const expected = new Set(metadataByYear.get(Number(year)).map(episode => episode.playlistId));
      const selected = episodes.filter(episode => expected.has(episode.playlistId));
      if (selected.length !== expected.size) throw new Error(`Missing analysis files for ${year}.`);
      allYears.push([Number(year), selected]);
    } else allYears.push([Number(year), episodes]);
  }
  for (const year of years) if (!allYears.some(([value]) => value === year)) throw new Error(`No analysis directory for ${year}.`);
  const stats = aggregate(allYears);
  for (const [name, data] of Object.entries(stats)) {
    await atomicJson(path.join(ROOT, 'playlist_analysis/stats', `${name}.json`), data);
    await atomicJson(path.join(uiRoot, 'public/data/stats', `${name}.json`), data);
  }
  for (const [year, metadata] of metadataByYear) {
    await atomicJson(path.join(uiRoot, 'public/data', `${year}.json`), metadata);
    await fs.copyFile(path.join(ROOT, 'python/thumbnails', `${year}.jpg`), path.join(uiRoot, 'public/thumbnails', `${year}.jpg`));
  }
  await copyPortraitsToUi(uiRoot, imageOverrides);
  console.log(`Exported ${years.join(', ')} and regenerated statistics from ${allYears.reduce((n, [, episodes]) => n + episodes.length, 0)} playlists to ${uiRoot}.`);
}
if (require.main === module) main().catch(error => { console.error(error.code === 'ENOENT' ? 'Finish Spotify creation and thumbnails before exporting. A required generated file is missing.' : error.message); process.exitCode = 1; });
module.exports = { aggregate };
