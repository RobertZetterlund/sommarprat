const fs = require('node:fs/promises');
const path = require('node:path');
const { ROOT } = require('./import-sr.cjs');
const MANIFEST = path.join(ROOT, 'playlist_creation/image-overrides.json');
async function loadImageOverrides() {
  try { return JSON.parse(await fs.readFile(MANIFEST, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
}
function withPortrait(episode, overrides) {
  const portrait = overrides[episode.srEpisodeId];
  return portrait ? { ...episode, imageurl: portrait.publicPath } : episode;
}
async function copyPortraitsToUi(uiRoot, overrides) {
  await fs.mkdir(path.join(uiRoot, 'public/hosts'), { recursive: true });
  for (const portrait of Object.values(overrides)) {
    await fs.copyFile(path.join(ROOT, portrait.assetPath), path.join(uiRoot, 'public', portrait.publicPath.replace(/^\//, '')));
  }
}
module.exports = { MANIFEST, loadImageOverrides, withPortrait, copyPortraitsToUi };
