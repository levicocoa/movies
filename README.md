# movies

> [!CAUTION]
> **This server executes JavaScript downloaded from third-party streaming sites.** CineSrc, VidLink, Hexa and XPass fetch their player's JS/wasm at runtime (VidLink also pulls Go's `wasm_exec.js` from jsDelivr) and run it with `node:vm`. `node:vm` is **not** a security boundary: any of those scripts, if malicious or hijacked, can escape the context and run with the server's full privileges — read `process.env` (your TMDB key), read and write files, open network connections, spawn processes via `Bun.spawn`. Run it only inside a container (`docker compose up -d`) that holds no other secrets, never as root on a host you care about, and never with credentials in its environment beyond the TMDB key.

lightweight self-hosted movie streaming API. scrapes actual m3u8/mp4 stream URLs from 13 custom providers in parallel (VidSrc/AutoEmbed, Videasy, VidZen, CineSrc, VixSrc, VidZee, VidRock, 2Embed, VidNest, Hexa, VidPrime, XPass, VidLink) plus the working [p-stream](https://github.com/movie-web-rip/pstream-providers) sources (LookMovie, HDRezka, FshareTV, Cuevana3; fixes live in `patches/`, dead ones are excluded in `src/pstream.js`), no browser/puppeteer. every stream is checked down to a real media segment from the middle of the title before it's returned, the proxy strips the decoy image some hosts put in front of their segments, and the web player (HLS.js) falls through to the next server automatically. also proxies TMDB for metadata.

outbound requests are pinned to IPv4 (`src/net.js`): several stream hosts bind their tokens to the client IP, and Bun otherwise alternates between IPv4 and IPv6 per connection.

uses bun, nothing else to set up.

## setup

```
cp .env.example .env
```

get a TMDB API key from https://www.themoviedb.org/settings/api and add it to `.env`.

### run directly

```
bun install
bun start
```

### docker

```
docker compose up -d
```

runs on port 3000 by default.

## API

### streaming

- `GET /api/stream/movie/:tmdbId` — scrape movie streams
- `GET /api/stream/tv/:tmdbId/:season/:episode` — scrape TV episode streams
- `GET /api/proxy?url=&headers=` — CORS proxy for playback (rewrites m3u8 segment/key URLs, forwards a stream's required `headers` JSON — a `null` value drops that default header — supports Range for mp4 seeking)
- `GET /api/sources` — list available scraping providers

Both stream endpoints accept `?fast=1` to return as soon as the first stream
passes its liveness check. Responses contain `{streams, complete}`. When
`complete` is false, poll the same URL to collect the remaining alternatives;
requests share the running search rather than starting another scrape. Calls
without `fast=1` retain the existing grace window for a fuller initial list.
Use `refresh=1` on the initial request to bypass completed cached results,
then omit it when polling. Stream-discovery responses use `Cache-Control: no-store`.

Search deadlines and validation remain bounded. Results that finish after a
search has timed out cannot change its final response or cached result.

Streams are ranked highest advertised quality first (2160p → 1440p → 1080p → …).

### Kip audience

- GET /api/popular returns the owner's starting request snapshot plus new qualified plays for the Kip chart.
- POST /api/audience accepts bounded cumulative playback heartbeats. A session qualifies once after at least 60 seconds; retries and sequence replays do not add plays.
- GET /api/audience?days=7 requires AUDIENCE_ADMIN_TOKEN (Bearer header, at least 24 characters). It separates estimated unique browsers, playback sessions, hours and currently playing browsers. Supported periods: 1, 7 and 30 days.

Set AUDIENCE_DATA_FILE to a file on a persistent volume. The default is data/audience.json. Use one process per file. For a local analytics-only preview, run node src/audience-server.js; this binds 127.0.0.1:5176, uses data/audience-local.json and never loads the streaming providers. Local-only owner access is explicitly enabled there, never by the production app. The forkimi frontend's development proxy and /audience.html panel connect to this preview. Neither historical request counts nor anonymous browser identifiers can establish the number of individual people.

### TMDB endpoints

- `GET /api/search/:type?query=` — search (movie, tv, multi)
- `GET /api/trending/:type/:window` — trending (all/movie/tv, day/week)
- `GET /api/movie/:id` — movie details
- `GET /api/tv/:id` — TV show details
- `GET /api/tv/:id/season/:season` — season episodes
