// Match the composition across punctuation, capitalization, and release labels.
const THEME_TRACK_IDS = new Set(['4OWOm8ol4P3uUT81eyRZxE']);
function isThemeSong(song) {
  const id = song?.track?.id ?? song?.id;
  if (THEME_TRACK_IDS.has(id)) return true;
  const title = song?.title ?? song?.track?.name ?? song?.name ?? '';
  const words = title.normalize('NFKC').toLowerCase()
    .replace(/[\p{P}\p{S}_]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return /(?:^|\s)sommar sommar sommar(?:\s|$)/u.test(words);
}
function excludeThemeSongs(episode) {
  const excluded = [...(episode.excludedTracks ?? []), ...episode.tracks
    .filter(isThemeSong).map(track => ({ ...track, reason: 'programme-theme' }))];
  const excludedTracks = [...new Map(excluded.map(track =>
    [`${track.starttimeutc}\n${track.title}`, track])).values()];
  return { ...episode, tracks: episode.tracks.filter(track => !isThemeSong(track)), excludedTracks };
}
module.exports = { isThemeSong, excludeThemeSongs };
