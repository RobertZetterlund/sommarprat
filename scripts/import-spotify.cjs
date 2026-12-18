const fs = require('node:fs/promises');
const path = require('node:path');
const { ROOT, SOURCE_DIR, atomicJson } = require('./import-sr.cjs');
const { spotifyClient } = require('./spotify.cjs');
const { prepareCover, uploadCover } = require('./spotify-covers.cjs');
const { isThemeSong } = require('./track-policy.cjs');
const { loadImageOverrides, withPortrait } = require('./portraits.cjs');
const IGNORED_IDS = new Set(['4OWOm8ol4P3uUT81eyRZxE', '35DC5QMQaubkLrpomPyojT', '15c8eejohMrbZMyA8jqq2t', '6Omr4zDMg6XokKVMtxStmw', '4Q43RBPGJymRQHJCTSWXKz']);
const normalize = value => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/\([^)]*\)|\[[^\]]*\]|\s+-\s+.*$/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function similarity(a, b) {
  const left = new Set(normalize(a).split(' ').filter(Boolean));
  const right = new Set(normalize(b).split(' ').filter(Boolean));
  const shared = [...left].filter(word => right.has(word)).length;
  return left.size && right.size ? 2 * shared / (left.size + right.size) : 0;
}
function pickTrack(song, candidates) {
  return candidates.map(track => ({ track,
    titleScore: similarity(song.title, track.name),
    artistScore: Math.max(...track.artists.map(artist => similarity(song.artist.split(',')[0], artist.name)), 0),
  })).filter(item => item.titleScore >= 0.65 && item.artistScore >= 0.4 && item.track.is_playable !== false)
    .sort((a, b) => (b.titleScore + b.artistScore) - (a.titleScore + a.artistScore))[0]?.track ?? null;
}
function analysisTrack(track) {
  return {
    track: { id: track.id, name: track.name }, duration_ms: track.duration_ms,
    artists: track.artists.slice(0, 3).map(({ id, name }) => ({ id, name })),
    album: { id: track.album.id, name: track.album.name, img: track.album.images.at(-1)?.url ?? '' },
    release_date: track.album.release_date,
    popularity: Number.isFinite(track.popularity) ? track.popularity : null,
  };
}
async function readJson(filename, fallback) {
  try { return JSON.parse(await fs.readFile(filename, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT' && fallback !== undefined) return fallback; throw error; }
}
async function main() {
  const args = process.argv.slice(2);
  const create = args.includes('--create');
  const years = args.filter(arg => arg !== '--create').map(Number);
  if (years.some(year => !Number.isInteger(year) || year < 2005 || year > new Date().getFullYear())) throw new Error('Provide available years from 2005 through the current year.');
  const selectedYears = years.length ? years : [2023, 2024, 2025, 2026];
  const sources = await Promise.all(selectedYears.map(year => readJson(path.join(SOURCE_DIR, `${year}.json`))));
  if (sources.some(source => !source.complete || !source.episodes.length)) throw new Error("An SR source import is incomplete. Finish npm run import:sr first.");
  const imageOverrides = await loadImageOverrides();
  const api = await spotifyClient({ uploadImages: create });
  const me = await api('me');
  const expectedUser = process.env.SPOTIFY_USER_ID ?? 'r_zetterlund';
  if (create && me.id !== expectedUser) throw new Error(`Signed in as ${me.id}; expected ${expectedUser}. Set SPOTIFY_USER_ID in .env to choose the destination account.`);
  console.log(`Spotify account: ${me.id}; mode: ${create ? 'create playlists' : 'match only (no Spotify writes)'}`);
  const cacheFile = path.join(ROOT, '.cache/spotify-search.json');
  const cache = await readJson(cacheFile, {});
  const existing = [];
  if (create) {
    let next = 'me/playlists?limit=50';
    while (next) { const page = await api(next); existing.push(...page.items); next = page.next; }
  }
  for (const source of sources) {
    const year = source.year;
    const matchedFile = path.join(ROOT, 'playlist_creation/matched', `${year}.json`);
    const previous = await readJson(matchedFile, { episodes: [] });
    const matchedEpisodes = [];
    for (const sourceEpisode of source.episodes) {
      const episode = withPortrait(sourceEpisode, imageOverrides);
      const matches = [];
      const unmatched = [];
      for (const song of episode.tracks) {
        if (isThemeSong(song)) continue;
        const key = `${song.artist}\n${song.title}`;
        if (!(key in cache)) {
          const q = `track:${song.title} artist:${song.artist.split(',')[0]}`;
          let result = await api(`search?${new URLSearchParams({ q, type: 'track', market: 'SE', limit: '5' })}`);
          let track = pickTrack(song, result.tracks?.items ?? []);
          if (!track) {
            result = await api(`search?${new URLSearchParams({ q: `${song.title} ${song.artist}`, type: 'track', market: 'SE', limit: '5' })}`);
            track = pickTrack(song, result.tracks?.items ?? []);
          }
          cache[key] = track;
          await atomicJson(cacheFile, cache);
        }
        const track = cache[key];
        if (!track) { unmatched.push(song); continue; }
        if (!IGNORED_IDS.has(track.id) && !isThemeSong(track)) matches.push(analysisTrack(track));
      }
      let playlistId = previous.episodes.find(item => item.srEpisodeId === episode.srEpisodeId)?.playlistId;
      let coverSha256 = previous.episodes.find(item => item.srEpisodeId === episode.srEpisodeId)?.coverSha256;
      if (create && matches.length) {
        const marker = `SR episode ${episode.srEpisodeId}`;
        playlistId ??= existing.find(item => item.owner?.id === me.id && item.description?.includes(marker))?.id;
        if (!playlistId) {
          const playlist = await api('me/playlists', { method: 'POST', body: JSON.stringify({
            name: `${episode.title} Sommarprat ${year}`, public: true,
            description: `${episode.date} | ${marker} | ${episode.episodeUrl}`,
          }) });
          if (!playlist.id) throw new Error(`Spotify returned no playlist ID for ${episode.title}`);
          playlistId = playlist.id;
          // Save identity before adding songs, allowing a failed write to resume.
          const identity = { srEpisodeId: episode.srEpisodeId, playlistId };
          previous.episodes = previous.episodes.filter(item => item.srEpisodeId !== episode.srEpisodeId).concat(identity);
          await atomicJson(matchedFile, previous);
        }
        const playlist = await api(`playlists/${playlistId}`);
        if (playlist.owner?.id !== me.id || !playlist.description?.includes(marker)) throw new Error(`Refusing to overwrite an unrelated playlist for ${episode.title}`);
        const uris = matches.map(track => `spotify:track:${track.track.id}`);
        if (uris.length > 100) throw new Error(`More than 100 matched tracks for ${episode.title}; inspect source before creating.`);
        // Replacement makes retrying after an interrupted add idempotent.
        await api(`playlists/${playlistId}/items`, { method: 'PUT', body: JSON.stringify({ uris }) });
        const cover = await prepareCover(episode, imageOverrides);
        if (coverSha256 !== cover.sha256) await uploadCover(api, playlistId, cover);
        coverSha256 = cover.sha256;
      }
      const entry = { ...episode, playlistId: playlistId ?? null, coverSha256: coverSha256 ?? null, tracks: matches, unmatched };
      matchedEpisodes.push(entry);
      previous.episodes = previous.episodes.filter(item => item.srEpisodeId !== episode.srEpisodeId).concat(entry);
      await atomicJson(matchedFile, { year, episodes: previous.episodes });
      console.log(`${year} ${episode.date} ${episode.title}: ${matches.length} matched, ${unmatched.length} unmatched${playlistId ? ', playlist saved' : ''}`);
    }
    await atomicJson(matchedFile, { year, episodes: matchedEpisodes });
    if (create && matchedEpisodes.every(episode => episode.playlistId)) {
      // Reuse an existing date of birth only for an exact known host name.
      const dobByHost = new Map();
      for (const filename of await fs.readdir(path.join(ROOT, 'playlist_creation/data'))) {
        if (!/^\d{4}\.json$/.test(filename)) continue;
        for (const episode of await readJson(path.join(ROOT, 'playlist_creation/data', filename))) {
          if (episode.dob) dobByHost.set(episode.title, episode.dob);
        }
      }
      const metadata = [];
      for (const episode of matchedEpisodes) {
        const knownPopularity = episode.tracks.map(track => track.popularity).filter(Number.isFinite);
        const entry = { dob: dobByHost.get(episode.title) ?? null, title: episode.title, date: episode.date,
          playlistId: episode.playlistId, imageurl: episode.imageurl, episodeUrl: episode.episodeUrl,
          popularity: knownPopularity.length ? Number((knownPopularity.reduce((a, b) => a + b, 0) / knownPopularity.length).toFixed(2)) : null };
        metadata.push(entry);
        await atomicJson(path.join(ROOT, 'playlist_analysis/data', String(year), `${episode.playlistId}.json`), { ...entry, tracks: episode.tracks });
      }
      await atomicJson(path.join(ROOT, 'playlist_creation/data', `${year}.json`), metadata);
      console.log(`${year}: exported ${metadata.length} playlists for analysis and UI publishing.`);
    } else if (create) {
      throw new Error(`${year} has episodes without playable matches. Review playlist_creation/matched/${year}.json before exporting.`);
    }
  }
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { normalize, similarity, pickTrack, analysisTrack };
