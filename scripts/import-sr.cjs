const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { excludeThemeSongs } = require('./track-policy.cjs');
const ROOT = path.resolve(__dirname, '..');
const SOURCE_DIR = path.join(ROOT, 'playlist_creation/source');

function srDate(value) {
  const match = /^\/Date\((-?\d+)(?:[+-]\d{4})?\)\/$/.exec(value ?? '');
  const date = new Date(match ? Number(match[1]) : value);
  if (!Number.isFinite(date.getTime())) throw new Error(`Invalid SR timestamp: ${value}`);
  return date;
}

// SR's startdatetime/enddatetime parameters use Swedish wall-clock time, even
// when a supplied string ends in Z. Response fields ending in utc are UTC.
function stockholmTime(value) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(value)).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}

async function requestJson(url) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (response.ok) return response.json();
    if (response.status === 429 || response.status >= 500) {
      await delay(Math.max(Number(response.headers.get('retry-after')) || 0, 2 ** attempt) * 1000);
      continue;
    }
    throw new Error(`SR returned HTTP ${response.status}: ${url}`);
  }
  throw new Error(`SR retry limit reached: ${url}`);
}

function apiUrl(endpoint, params) {
  const url = new URL(`https://api.sr.se/api/v2/${endpoint}`);
  url.search = new URLSearchParams({ ...params, format: 'json' });
  return url.href;
}

async function fetchEpisodes(year, request = requestJson) {
  const episodes = [];
  let page = 1;
  while (true) {
    const data = await request(apiUrl('episodes/index', {
      programid: '2071', fromdate: `${year}-06-01`, todate: `${year}-09-01`, size: '100', page: String(page),
    }));
    if (!Array.isArray(data.episodes)) throw new Error(`Invalid episode response for ${year}`);
    episodes.push(...data.episodes);
    if (page >= (data.pagination?.totalpages ?? 1)) break;
    page++;
  }
  return [...new Map(episodes.map(episode => [episode.id, episode])).values()];
}

function isSummerEpisode(episode, year) {
  if (!episode.broadcasttime || /presenteras|fråga värden/i.test(episode.title)) return false;
  const start = srDate(episode.broadcasttime.starttimeutc);
  const end = srDate(episode.broadcasttime.endtimeutc);
  const duration = end - start;
  return end.getTime() <= Date.now() && start.getUTCFullYear() === year && start.getUTCMonth() >= 5 && start.getUTCMonth() <= 7 &&
    duration >= 45 * 60000 && duration <= 3 * 60 * 60000;
}

function normalizeSongs(songs, start, end) {
  return songs.map(song => ({
    title: song.title.trim(), artist: song.artist?.trim() ?? '',
    starttimeutc: srDate(song.starttimeutc).toISOString(),
    endtimeutc: song.stoptimeutc ? srDate(song.stoptimeutc).toISOString() : null,
  })).filter(song => new Date(song.starttimeutc) >= new Date(start) &&
    new Date(song.starttimeutc) < new Date(end))
    .sort((a, b) => a.starttimeutc.localeCompare(b.starttimeutc));
}

async function atomicJson(filename, data) {
  await fs.mkdir(path.dirname(filename), { recursive: true });
  await fs.writeFile(`${filename}.tmp`, JSON.stringify(data, null, 2) + '\n');
  await fs.rename(`${filename}.tmp`, filename);
}

async function importYear(year, force = false) {
  const filename = path.join(SOURCE_DIR, `${year}.json`);
  let previous;
  try { previous = JSON.parse(await fs.readFile(filename, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const raw = await fetchEpisodes(year);
  const accepted = raw.filter(episode => isSummerEpisode(episode, year));
  if (!accepted.length) throw new Error(`No aired summer broadcasts found for ${year}; nothing was changed.`);
  const episodes = [];
  for (const episode of accepted) {
    const starttimeutc = srDate(episode.broadcasttime.starttimeutc).toISOString();
    const endtimeutc = srDate(episode.broadcasttime.endtimeutc).toISOString();
    const cached = previous?.episodes.find(item => item.srEpisodeId === episode.id &&
      item.starttimeutc === starttimeutc && item.endtimeutc === endtimeutc);
    if (!force && cached?.tracks?.length) { episodes.push(excludeThemeSongs(cached)); continue; }
    const songsUrl = apiUrl('playlists/getplaylistbychannelid', {
      id: String(episode.channelid ?? 132),
      startdatetime: stockholmTime(starttimeutc), enddatetime: stockholmTime(endtimeutc),
    });
    const data = await requestJson(songsUrl);
    if (data.song !== undefined && !Array.isArray(data.song)) throw new Error(`Invalid songs for ${episode.id}`);
    const tracks = normalizeSongs(data.song ?? [], starttimeutc, endtimeutc);
    episodes.push(excludeThemeSongs({
      srEpisodeId: episode.id, title: episode.title.replace(/\s+\b20\d{2}\b$/, '').trim(),
      description: episode.description, date: starttimeutc.slice(0, 10),
      imageurl: episode.imageurl, episodeUrl: episode.url, starttimeutc, endtimeutc,
      songsUrl, tracks,
    }));
    // Persist each result so an interrupted backfill resumes without re-fetching songs.
    await atomicJson(filename, { year, complete: false, fetchedAt: new Date().toISOString(), episodes });
    if (episodes.length % 10 === 0) console.log(`${year}: ${episodes.length}/${accepted.length} episodes`);
    await delay(100);
  }
  episodes.sort((a, b) => a.date.localeCompare(b.date));
  const result = {
    year, complete: true, fetchedAt: new Date().toISOString(),
    source: apiUrl('episodes/index', { programid: '2071', fromdate: `${year}-06-01`, todate: `${year}-09-01` }),
    episodes,
    excludedEpisodes: raw.filter(episode => !isSummerEpisode(episode, year)).map(({ id, title }) => ({ id, title })),
  };
  await atomicJson(filename, result);
  console.log(`${year}: saved ${episodes.length} broadcasts, ${episodes.reduce((n, e) => n + e.tracks.length, 0)} songs; ${episodes.filter(e => !e.tracks.length).length} empty broadcasts`);
  return result;
}

async function main() {
  const args = process.argv.slice(2);
  const years = args.filter(arg => arg !== '--force').map(Number);
  for (const year of years.length ? years : [2023, 2024, 2025, 2026]) {
    if (!Number.isInteger(year) || year < 2005 || year > new Date().getUTCFullYear()) throw new Error(`Invalid year: ${year}`);
    await importYear(year, args.includes('--force'));
  }
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { ROOT, SOURCE_DIR, srDate, stockholmTime, fetchEpisodes, isSummerEpisode, normalizeSongs, atomicJson };
