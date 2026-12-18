# Sommarprat playlists to spotify

Using [Sveriges Radio API](https://api.sr.se/api/documentation/v2/index.html) and [Spotify Web API](https://developer.spotify.com/documentation/web-api/reference/#/) this repo creates playlist containing the music content from sommarprat.

## One-command workflow for 2027 and later

From this repository, run:

```sh
npm run season -- 2027
```

Replace `2027` with the season you want, or provide multiple years. The command fetches SR episodes and songs, excludes the programme theme, resolves floral placeholders using the host’s authoritative SR episode page, matches music and creates/resumes Spotify playlists, generates the year cover, regenerates statistics across the archive, exports the selected years to the UI, and runs its checks and production build. It does not depend on an agent or recorded search results. Created playlists receive the selected host portrait as their Spotify cover automatically.

One-time prerequisites: Node.js 22+, Python 3, this repository’s ignored `.env` credentials (see below), and the UI checkout next to this repository. The command creates the Python virtual environment and installs Pillow automatically. It prints a local Spotify sign-in link when authorization is needed. A saved session is reused and refreshed. The optional expected account is `SPOTIFY_USER_ID` in `.env`.

```sh
npm run season -- 2027 --plan                         # Show steps without network requests or writes
npm run season -- 2027 --episode-images               # Always get portraits from SR episode pages
npm run season -- 2027 --ui /absolute/path/to/ui      # Use a different UI checkout
npm run season -- 2027 --publish                      # Also commit/push UI main; Vercel deploys it
```

`--episode-images` forces every selected host portrait to come from the SR episode page’s `og:image`, even if the API image is a different placeholder, incorrect, or a broken URL. It refreshes existing overrides too. Without the flag, the known floral-placeholder fallback runs automatically. The image URLs and credits are recorded, and files are served from the UI’s own domain.

To refresh only images without using Spotify:

```sh
npm run images:refresh -- 2027 --episode-images
.venv/bin/python python/thumbnails.py 2027
```

This copies host portraits into the UI and rebuilds the year cover in the source repository. Use the full season command/export step to update published episode metadata and the UI year cover.

`--publish` requires the UI checkout to start clean on `main`, with its `origin` remote and Git authentication configured. It stages only exported data, portraits, and the selected year covers. It pushes only after UI checks pass; Vercel deployment completion is checked separately in the dashboard. Without this flag, all results stay local for review. Keep the source repository’s generated data and images under version control as well.

Future years can be previewed with `--plan`; actual imports are allowed once that calendar year arrives and aired summer broadcasts exist. Rerunning during a season picks up new episodes. Matching/creation checkpoints prevent duplicate playlists after an interruption. If a service refuses access, the command stops with its actual error. If a failure happens after UI export, the UI changes remain available for inspection; finish them manually or rerun without `--publish` before committing.

The theme exclusion checks Spotify ID `4OWOm8ol4P3uUT81eyRZxE` and normalized titles containing “Sommar sommar sommar”, including punctuation and release-version variants. It runs before Spotify searching, after Spotify matching, and during statistics generation. Removed SR entries remain in `excludedTracks` for auditing.

## Backfill 2023–2026

The complete SR source archive is in `playlist_creation/source/YYYY.json`: 58 broadcasts per year, with 829, 815, 777, and 768 included songs respectively (3,189 total). The 299 theme-song entries are retained separately in each episode’s `excludedTracks` audit field and never sent to Spotify. Each record includes its source episode ID, broadcast times, image, episode URL, and song-query URL. Announcements and “Fråga Värden” interviews are excluded.

Use Node.js 22 or newer. The new scripts use built-in Node libraries; they do not require installing the old Express/Puppeteer dependencies.

```sh
npm run import:sr                     # Resume all four years
npm run import:sr -- 2024 --force      # Refresh one year's source songs
npm test                             # Offline importer and archive checks
```

SR song-query parameters use Swedish local time; response timestamps are UTC. The importer converts using `Europe/Stockholm`, respects actual broadcast times, and excludes songs outside those times. It checkpoints each episode and reads every API page.

### Match and create Spotify playlists

Create a local `.env` file at the repository root with your real Spotify app credentials:

```dotenv
CLIENT_ID=your_real_client_id
CLIENT_SECRET=your_real_client_secret
SPOTIFY_USER_ID=r_zetterlund
```

`.env` is ignored by Git. **Do not put real credentials in the legacy `.env.local`, which is already tracked in this repository.** The new scripts never load that file. `CLIENT_SECRET` is optional when using PKCE without a secret.

Register `http://127.0.0.1:8888/callback` in the Spotify app's redirect URIs. Run a command below, then open the printed local sign-in URL and authorize Spotify in the browser. OAuth tokens and search caches stay in the ignored `.cache/` directory.

```sh
npm run import:spotify -- 2023        # Match only; no Spotify playlist writes
npm run create:playlists              # Create/resume playlists for 2023–2026
```

Creation uses the signed-in account and checks it against `SPOTIFY_USER_ID` (defaults to `r_zetterlund`). Each generated playlist has an SR episode marker. A resumed run reuses that playlist and replaces its songs with the expected sequence, rather than appending duplicates. An explicit year selects the season to update; the default legacy backfill remains 2023–2026.

Matches check both song title and artist. Unmatched songs are recorded in `playlist_creation/matched/YYYY.json`; they are not silently replaced with the first search result. Review that file for omissions. Source music order is retained. The shared `scripts/track-policy.cjs` excludes “Sommar, sommar, sommar” regardless of punctuation, capitalization, or release/version suffix. This rule runs on source imports (including cached imports), Spotify results, and statistics. The original filler-track exclusions also remain in place. Spotify playlist covers use the selected host portraits; SR year covers are generated separately below.

Completed years are exported to `playlist_creation/data/YYYY.json` and `playlist_analysis/data/YYYY/PLAYLIST_ID.json`. Missing popularity and dates of birth remain `null`; existing known birthdays are reused only for exact host-name matches. No new birthdays are scraped or guessed.

### Interrupted runs and rate limits

Rerun the same season command after a failure. The importer saves each created playlist ID immediately, stores completed cover checksums, and caches search results. Some already completed playlists may be revisited, but songs are replaced rather than appended and saved IDs are reused.

Transport failures now report the HTTP method, host, endpoint, and network error code. Reads, cover-image downloads, and replacement PUTs retry with bounded exponential backoff. Playlist-creation POSTs are not automatically repeated after ambiguous connection failures, because Spotify might already have created the playlist; the next run reconciles it using its SR episode marker. HTTP 429 responses log their `Retry-After` pause. A `QUOTA_EXCEEDED` response stops immediately and reports when to retry instead of repeatedly consuming quota.

### Spotify cover uploads

The season/creation command uploads the host portrait after adding the playlist’s songs. It uses the same episode-page override as the website, or the original SR portrait when no override is needed. Originals are preserved. A separate JPEG is prepared in `.cache/spotify-covers/`, fitting the whole image onto a square background, and compressed so the **base64 request body** stays within Spotify’s 256 KB limit.

The first creation run after this update asks you to sign in again to grant `ugc-image-upload`. The saved token records granted scopes; refreshing an older token cannot add this permission. Matching-only commands do not request cover-upload access. The upload uses `PUT /playlists/{id}/images`, `image/jpeg`, and raw base64, and accepts an empty success response. A saved cover checksum avoids uploading unchanged covers again on resume; a changed portrait gets uploaded on the next creation run. An upload failure stops the run and preserves the playlist ID for retry.

Direct `npm run create:playlists` also requires the Python/Pillow environment described below; `npm run season -- YEAR` sets it up automatically. Spotify API access must work before uploads can be tested live.

### Episode portraits

The API returned the same floral placeholder for 54 hosts in 2026. Their canonical SR episode pages expose the actual portrait in `og:image`. The replacement workflow records Swedish host-name search queries and follows each known episode ID to its SR page, checks the page title against the host name, and accepts only SR-hosted JPEGs. No visual or facial image analysis is performed.

- `playlist_creation/image-searches.json` records the searches and resulting SR links.
- `playlist_creation/image-overrides.json` records each selected page, original and replacement image URLs, photographer credit, checksum, and public asset path.
- `playlist_creation/images/` contains the downloaded original portraits. Their proportions are preserved; no permanent square crop is applied.
- `npm run images:refresh` verifies/downloads replacements and copies them into the sibling UI’s `public/hosts/` directory. They are served as `/hosts/EPISODE_ID.jpg` from the app’s own origin, avoiding external hotlink and CORS dependencies.

The Spotify importer, UI exporter, and thumbnail generator use the same portrait overrides. Refreshing SR source data preserves the selection because overrides are keyed by SR episode ID. Future placeholders are resolved directly from the known SR episode page ID; recorded search results are not required. A missing or mismatched portrait stops the command for investigation rather than selecting an unrelated image.

### Generate year covers and publish the data to the UI

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r python/requirements.txt
.venv/bin/python python/thumbnails.py 2023 2024 2025 2026
npm run export:ui -- ../sommarprat-ui
```

The exporter requires all four years to have completed Spotify playlists and thumbnails before changing UI data. It copies the years and covers, regenerates the statistics from all archived analysis playlists, and copies those statistics too. Unknown popularity/birthdays do not count as zero in the rankings and age charts. It updates local files only. Run the UI's tests and build, then commit and push both repositories as appropriate to deploy the archive on Vercel.

The older `playlist_creation/app.js` and `playlist_analysis/app.js` remain historical utilities; use the commands above for this backfill.

Some playlists

- [Benjamin Ingrossos](https://open.spotify.com/playlist/2tIOemGQhjU05rtilA6IoE)
- [Jacob Hårds](https://open.spotify.com/playlist/3v0bdk1e5ENYjzFig3QIRK)
- [Zara Larssons](https://open.spotify.com/playlist/5hnQfbOSNnqRE5rxZhTahd)

See all 2021 playlists in [2021.md](2021.md)

# What is "sommarprat"

> Sommar i P1 is one of the biggest radio shows in Sweden and a staple in Swedish culture. Everyone knows the well-known signature and the show itself. It is on air every year during the summer, and has been ever since its start in 1959.
>
> The show is made up by interesting Swedish-speaking persons who get free hands to create their own hour and a half-long show. They get to choose their own music and what they want to talk about.
>
> Being a host on Sommar i P1 has been compared to receiving a knighthood in Sweden.

[Source from SR](https://sverigesradio.se/artikel/in-english-what-is-sommar-i-p1)

# Why

I want to explore how representative the music tastes for the hosts of "Sommar i P1" is for the swedish population. Also I might be able to extend this [NYT](https://www.nytimes.com/2018/02/10/opinion/sunday/favorite-songs.html) piece about when music tastes form. Questions that interest are:

- How much does recency of release date affect the selection of ones playlist.
- Is the age of when you heard the song (i.e. it was released) important?
- Who has the most obscure music in "Sommar i P1"?
- Who has the saddest music in "Sommar i P1"?
- Which is the most played song by hosts in "Sommar i P1"?
- Etc.
