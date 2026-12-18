const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { ROOT, SOURCE_DIR, atomicJson } = require('./import-sr.cjs');
const { MANIFEST, loadImageOverrides, copyPortraitsToUi } = require('./portraits.cjs');
const FLORAL_HASH = '193ec22810e111f80b8276dd7dfc3a38f5c5c8f1c5ff959be097a09bb987fbba';
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const decode = value => value.replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ');
function pageMetadata(html) {
  const imageTag = [...html.matchAll(/<meta\b[^>]*>/gi)].map(match => match[0])
    .find(tag => /(?:property|name)=["']og:image["']/i.test(tag));
  const imageUrl = imageTag?.match(/\bcontent=["']([^"']+)["']/i)?.[1];
  const title = html.match(/<h1\b[^>]*>(.*?)<\/h1>/is)?.[1].replace(/<[^>]*>/g, '');
  const credit = html.match(/Foto:(.{0,400}?)(?:<\/span>|<\/p>)/s)?.[1]
    .replace(/<!--.*?-->|<[^>]*>/g, '').trim();
  return { title: title && decode(title).trim(), imageUrl: imageUrl && decode(imageUrl), credit: credit && decode(credit) };
}
function trustedSource(page, image) {
  const pageHost = new URL(page).hostname;
  const imageHost = new URL(image).hostname;
  return /(^|\.)sverigesradio\.se$/.test(pageHost) &&
    ['static-cdn.sr.se', 'image-api.sr.se'].includes(imageHost) && new URL(image).protocol === 'https:';
}
function jpeg(buffer) { return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff; }
async function fetchChecked(url, options = {}) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000), ...options });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
  return response;
}
async function main() {
  const overrides = await loadImageOverrides();
  const args = process.argv.slice(2);
  const forceEpisodeImages = args.includes('--episode-images');
  const requestedYears = args.filter(arg => arg !== '--episode-images');
  const years = requestedYears.length ? requestedYears.map(Number) : [2023, 2024, 2025, 2026];
  if (years.some(year => !Number.isInteger(year) || year < 2005 || year > new Date().getFullYear())) throw new Error("Invalid portrait year.");
  const episodes = [];
  for (const year of years) {
    const source = JSON.parse(await fs.readFile(path.join(SOURCE_DIR, `${year}.json`), 'utf8'));
    episodes.push(...source.episodes.map(episode => ({ ...episode, year })));
  }
  await fs.mkdir(path.join(ROOT, 'playlist_creation/images'), { recursive: true });
  let index = 0;
  const failures = [];
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (index < episodes.length) {
      const episode = episodes[index++];
      try {
        if (overrides[episode.srEpisodeId] && !forceEpisodeImages) continue;
        let originalHash = null;
        if (!forceEpisodeImages) {
          const original = await fetchChecked(episode.imageurl);
          originalHash = hash(Buffer.from(await original.arrayBuffer()));
          if (originalHash !== FLORAL_HASH) continue;
        }
        // Forced mode bypasses the API image entirely, including broken URLs.
        // Follow the episode's authoritative ID to the canonical page located
        // by its known SR ID. This avoids picking news collages or namesakes.
        const page = await fetchChecked(episode.episodeUrl);
        const meta = pageMetadata(await page.text());
        if (!meta.imageUrl || !meta.title || !trustedSource(page.url, meta.imageUrl)) throw new Error(`No trusted page portrait for ${episode.title}`);
        const normalize = value => value.toLocaleLowerCase('sv-SE').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
        if (normalize(meta.title) !== normalize(episode.title)) throw new Error(`Page title mismatch: ${episode.title} / ${meta.title}`);
        const response = await fetchChecked(meta.imageUrl, { headers: { Referer: 'http://localhost:3000/' } });
        if (!response.headers.get('content-type')?.startsWith('image/')) throw new Error(`Portrait URL is not an image for ${episode.title}`);
        const bytes = Buffer.from(await response.arrayBuffer());
        if (!jpeg(bytes) || bytes.length < 5000 || hash(bytes) === FLORAL_HASH) throw new Error(`Invalid or floral portrait for ${episode.title}`);
        const assetPath = `playlist_creation/images/${episode.srEpisodeId}.jpg`;
        await fs.writeFile(path.join(ROOT, assetPath), bytes);
        overrides[episode.srEpisodeId] = {
          title: episode.title, year: episode.year,
          originalImageUrl: episode.imageurl, replacedImageSha256: originalHash,
          selectionReason: forceEpisodeImages ? 'episode-images-flag' : 'floral-placeholder',
          searchQuery: `"${episode.title}" sommarprat ${episode.year} site:sverigesradio.se/avsnitt`,
          sourcePage: page.url, sourcePageTitle: meta.title,
          imageUrl: response.url, credit: meta.credit ?? 'Sveriges Radio',
          assetPath, publicPath: `/hosts/${episode.srEpisodeId}.jpg`,
          sha256: hash(bytes), contentType: response.headers.get('content-type'),
          verifiedAt: new Date().toISOString(),
        };
        // Four workers share one in-memory map. Checkpoint after all downloads;
        // downloads can be repeated safely and never change a Spotify playlist.
        console.log(`Saved ${episode.title}: ${bytes.length} bytes`);
      } catch (error) { failures.push({ title: episode.title, error: error.message }); }
    }
  }));
  const sorted = Object.fromEntries(Object.entries(overrides).sort(([a], [b]) => Number(a) - Number(b)));
  const hashes = new Map();
  for (const [id, portrait] of Object.entries(sorted)) {
    if (hashes.has(portrait.sha256) && sorted[hashes.get(portrait.sha256)].title !== portrait.title) failures.push({ title: portrait.title, error: `Duplicate portrait with episode ${hashes.get(portrait.sha256)}` });
    hashes.set(portrait.sha256, id);
  }
  await atomicJson(MANIFEST, sorted);
  if (!process.env.SOMMARPRAT_DEFER_UI_EXPORT) await copyPortraitsToUi(path.join(ROOT, '../sommarprat-ui'), sorted);
  await atomicJson(path.join(ROOT, '.cache/portrait-failures.json'), failures);
  console.log(`Saved ${Object.keys(sorted).length} verified portrait overrides; ${failures.length} failures.`);
  if (failures.length) { failures.forEach(failure => console.error(failure.title, failure.error)); process.exitCode = 1; }
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { pageMetadata, trustedSource };
