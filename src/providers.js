import { cinesrcExtract } from "./cinesrc.js";
import { vixsrcExtract } from "./vixsrc.js";
import { vidzeeExtract } from "./vidzee.js";
import { vidrockExtract } from "./vidrock.js";
import { twoembedExtract } from "./twoembed.js";
import { vidfastExtract } from "./vidfast.js";
import { vidupExtract } from "./vidup.js";
import { vidnestExtract } from "./vidnest.js";
import { vidlinkExtract } from "./vidlink.js";
import { vidprimeExtract } from "./vidprime.js";
import { hexaExtract } from "./hexa.js";
import { xpassExtract } from "./xpass.js";
import { autoembedExtract } from "./autoembed.js";
import { videasyExtract } from "./videasy.js";
import { vidzenExtract } from "./vidzen.js";
import { createScrapeJob } from "./scrape-job.js";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const wasmCache = new Map();

async function getWasmModule(vs) {
  if (vs.wasm_url) {
    const key = `u:${vs.w ?? vs.wasm_url}`;
    if (!wasmCache.has(key)) {
      wasmCache.set(
        key,
        fetch(vs.wasm_url, { credentials: "omit" })
          .then((r) => r.arrayBuffer())
          .then((b) => WebAssembly.compile(b)),
      );
    }
    return wasmCache.get(key);
  }
  if (vs.wasm) {
    const key = `b:${vs.w ?? Math.random()}`;
    if (!wasmCache.has(key)) {
      const bin = Buffer.from(vs.wasm, "base64");
      wasmCache.set(key, WebAssembly.compile(bin));
    }
    return wasmCache.get(key);
  }
  return null;
}

async function decryptStreamUrls(encB64, vs) {
  const mod = await getWasmModule(vs);
  if (!mod) return null;
  const inst = await WebAssembly.instantiate(mod, {});
  const { alloc, decrypt, memory } = inst.exports;
  const enc = Buffer.from(encB64, "base64");
  const ptr = alloc(enc.length);
  new Uint8Array(memory.buffer, ptr, enc.length).set(enc);
  const outLen = decrypt(ptr, enc.length);
  const text = new TextDecoder().decode(
    new Uint8Array(memory.buffer, ptr + 12, outLen),
  );
  return text.split("\n").filter(Boolean);
}

async function vidsrcFetch(url, referer) {
  return fetch(url, {
    headers: { "User-Agent": UA, Referer: referer },
  });
}

async function vidsrcExtract(type, tmdbId, season, episode) {
  try {
    const isTV = type !== "movie";
    const srcPath = isTV
      ? `${tmdbId}/${season}/${episode}`
      : String(tmdbId);

    const apiResp = await vidsrcFetch(
      `https://vidsrc.sh/vs_src.php?type=${isTV ? "tv" : "movie"}&id=${srcPath}`,
      "https://vidsrc.sh/",
    );
    const srcText = await apiResp.text();
    let src;
    try {
      ({ src } = JSON.parse(srcText));
    } catch {
      throw new Error(`vs_src ${apiResp.status} returned non-JSON`);
    }
    if (!src) return [];

    const landResp = await vidsrcFetch(src, "https://vidsrc.sh/");
    const landHtml = await landResp.text();
    const cfgMatch = landHtml.match(/window\.CFG\s*=\s*(\{[^}]+\})/);
    if (!cfgMatch) return [];
    const cfg = JSON.parse(cfgMatch[1]);
    const origin = new URL(src).origin;

    const playerResp = await vidsrcFetch(origin + cfg.playerUrl, origin + "/");
    const playerHtml = await playerResp.text();
    const configMatch = playerHtml.match(/window\.CONFIG\s*=\s*(\{.*?\});/s);
    if (!configMatch) return [];
    const config = JSON.parse(configMatch[1]);
    if (config.rateLimited) throw new Error("rate limited");
    if (!config.apiToken) return [];

    let streamApiUrl;
    if (isTV) {
      streamApiUrl = `https://data.vidsrc.sh/api.php?type=tv&tmdb=${tmdbId}&season=${season}&episode=${episode}&stream_urls&api_token=${encodeURIComponent(config.apiToken)}`;
    } else {
      streamApiUrl = `https://data.vidsrc.sh/api.php?type=movie&tmdb=${tmdbId}&stream_urls&api_token=${encodeURIComponent(config.apiToken)}`;
    }

    const streamResp = await vidsrcFetch(streamApiUrl, origin + "/");
    const json = await streamResp.json();
    if (String(json.status_code) !== "200" || !json.data) return [];

    let urls;
    if (typeof json.data.stream_urls === "string" && json.vs) {
      urls = await decryptStreamUrls(json.data.stream_urls, json.vs);
      if (!urls) return [];
    } else if (Array.isArray(json.data.stream_urls)) {
      urls = json.data.stream_urls;
    } else {
      return [];
    }

    // each stream host mints an IP-bound segment token; it only does so for the
    // requester that was granted stream_urls, proven by forwarding the api_token
    const hostTokens = new Map();
    for (const u of urls) {
      const host = new URL(u).origin;
      if (!hostTokens.has(host)) {
        hostTokens.set(
          host,
          fetch(`${host}/generate.php?api_token=${encodeURIComponent(config.apiToken)}`, {
            headers: { "User-Agent": UA, Accept: "application/json", Origin: origin, Referer: origin + "/" },
          })
            .then((r) => (r.ok ? r.text() : ""))
            .then((t) => {
              try {
                const j = JSON.parse(t);
                return typeof j === "string"
                  ? j
                  : j.token || j.data || j.string || j.result || "";
              } catch {
                return t.trim();
              }
            })
            .catch(() => ""),
        );
      }
    }

    const results = [];
    for (const rawUrl of urls) {
      const host = new URL(rawUrl).origin;
      const token = await hostTokens.get(host);
      let url = rawUrl;
      if (token && url.includes("__TOKEN__")) url = url.split("__TOKEN__").join(token);
      else if (token) url += (url.includes("?") ? "&" : "?") + "token=" + token;
      results.push({
        url,
        // static playlists live at suffix-less /pl/<id> paths
        type: /\.(mp4|mkv)(\?|$)/i.test(rawUrl) ? "file" : "hls",
        provider: "vidsrc",
        providerName: "VidSrc",
        headers: { Referer: origin + "/", Origin: origin },
      });
    }
    return results;
  } catch (e) {
    console.log("[vidsrc] error:", e.message);
    return [];
  }
}

// a single slow provider must not hold up the response
const PROVIDER_TIMEOUT = 15000;
// once something is found, wait this much longer for the rest
const GRACE_AFTER_FIRST = 6000;
// VidFast/VidUp boot a ~150MB sandbox before they can answer
const VIDFAST_TIMEOUT = 18000;
// backstop for the whole scrape (every provider already has its own timeout)
const HARD_DEADLINE = 30000;
const CHECK_TIMEOUT = 6000;
// smaller than any real media segment; dead hosts often swap segments for 1x1 PNGs
const MIN_SEGMENT_BYTES = 1024;
// how far into a segment to look for video hidden behind a decoy image
const MAX_DECOY_BYTES = 1024 * 1024;
const TS_PACKET = 188;

function firstNonEmpty(...extractors) {
  return async (...args) => {
    for (const extract of extractors) {
      const streams = await extract(...args);
      if (streams.length) return streams;
    }
    return [];
  };
}

const PROVIDERS = [
  // autoembed.me is a second front door to vidsrc.sh's backend (same files, same hosts),
  // so it's only asked when vidsrc itself comes back empty
  { id: "vidsrc", name: "VidSrc", extract: firstNonEmpty(vidsrcExtract, autoembedExtract) },
  { id: "videasy", name: "Videasy", extract: videasyExtract },
  { id: "vidzen", name: "VidZen", extract: vidzenExtract },
  // CineSrc reports its mirrors one at a time (`streamUpdates`), so the first
  // verified mirror can start playback while the others are still solving
  { id: "cinesrc", name: "CineSrc", extract: cinesrcExtract, streamUpdates: true },
  { id: "vixsrc", name: "VixSrc", extract: vixsrcExtract },
  { id: "vidzee", name: "VidZee", extract: vidzeeExtract },
  { id: "vidrock", name: "VidRock", extract: vidrockExtract },
  { id: "twoembed", name: "2Embed", extract: twoembedExtract },
  { id: "vidnest", name: "VidNest", extract: vidnestExtract },
  { id: "hexa", name: "Hexa", extract: hexaExtract },
  { id: "vidprime", name: "VidPrime", extract: vidprimeExtract },
  { id: "xpass", name: "XPass", extract: xpassExtract },
  // vidfast/vidup are one backend behind two domains, each needing a
  // ~150MB sandbox — try them one at a time so a rate limit on one isn't fatal
  {
    id: "vidfast",
    name: "VidFast",
    extract: firstNonEmpty(vidfastExtract, vidupExtract),
    timeout: VIDFAST_TIMEOUT,
  },
  // MovieBox mp4s, mostly HEVC (labelled), so they sit late in the fallback order
  { id: "vidlink", name: "VidLink", extract: vidlinkExtract },
];

// Biggest RESOLUTION=WxH listed in an HLS master playlist (0x0 if none).
export function playlistSize(text) {
  let width = 0;
  let height = 0;
  for (const m of String(text || "").matchAll(/RESOLUTION=(\d+)x(\d+)/gi)) {
    const w = +m[1];
    const h = +m[2];
    if (h > height || (h === height && w > width)) {
      width = w;
      height = h;
    }
  }
  return { width, height };
}

// Quality of a stream, used to show the best source first. A height measured from the
// playlist (`stream.height`) is the real top resolution and beats advertised labels.
function qualityRank(s) {
  if (s.height > 0) return +s.height;
  const meta = `${s.quality || ""} ${s.name || ""} ${s.providerName || ""}`.toLowerCase();
  const m = meta.match(/(2160|1440|1080|720|480|360)\s*p?\b/);
  if (m) return +m[1];
  if (/\b4k\b|uhd/.test(meta)) return 2160;
  if (/\bfhd\b|full\s*hd/.test(meta)) return 1080;
  const u = String(s.url || "").toLowerCase();
  const mu = u.match(/(2160|1440|1080|720|480|360)\s*p?\b/);
  if (mu) return +mu[1];
  if (s.maxHeight) return +s.maxHeight;
  return 0;
}

// Servers that always come first, in this order (same tier = highest quality first).
const SERVER_PREFERENCE = [
  /^vidnest\s*beta\b/i,
  /^cinesrc\s*(light|nebula)\b/i,
  /^vidfast\b/i,
  /^videasy\b/i,
];

export function serverPreference(stream) {
  const name = String(stream?.providerName || stream?.provider || "");
  const i = SERVER_PREFERENCE.findIndex((re) => re.test(name));
  return i < 0 ? SERVER_PREFERENCE.length : i;
}

// Highest real quality first (4K/2160p before 1080p); preferred servers break ties.
function sortByQuality(streams) {
  return [...streams].sort((a, b) => {
    const qb = qualityRank(b) - qualityRank(a);
    if (qb) return qb;
    const p = serverPreference(a) - serverPreference(b);
    if (p) return p;
    const ha = (a.type === "hls" || /\.m3u8/i.test(a.url || "")) ? 1 : 0;
    const hb = (b.type === "hls" || /\.m3u8/i.test(b.url || "")) ? 1 : 0;
    return hb - ha;
  });
}

// Absolute URL for a playlist entry. Some hosts put a `token` only on the master URL and
// expect it on every child request, so it's carried over (the proxy does the same).
export function childUrl(ref, base, token) {
  let abs = new URL(ref, base).href;
  if (token && !abs.includes("token=")) abs += (abs.includes("?") ? "&" : "?") + "token=" + token;
  return abs;
}

// Some hosts prefix every MPEG-TS segment with a throwaway picture so their uploads pass as
// images. hls.js only looks for TS near the start of a segment, so the prefix has to go.
export function isImage(b) {
  const magic = b.length >= 12 ? Buffer.from(b.buffer, b.byteOffset, 12).toString("latin1") : "";
  return /^(\xff\xd8\xff|\x89PNG|GIF8|BM|RIFF[\s\S]{4}WEBP)/.test(magic);
}

// Offset of the first run of TS packets at or after `from`, or -1.
function tsOffset(buf, from) {
  const span = 3 * TS_PACKET;
  for (let i = buf.indexOf(0x47, from); i >= 0 && i + span < buf.length; i = buf.indexOf(0x47, i + 1)) {
    if (buf[i + TS_PACKET] === 0x47 && buf[i + 2 * TS_PACKET] === 0x47 && buf[i + span] === 0x47) return i;
  }
  return -1;
}

// Reads on from a segment that starts with an image (`head` is what `reader` gave so far)
// until the TS data hidden behind it. `at` is its offset in `buf`, or -1 for a plain image.
export async function findTs(reader, head) {
  let buf = Buffer.from(head);
  let from = 0;
  for (;;) {
    const at = tsOffset(buf, from);
    if (at >= 0 || buf.length >= MAX_DECOY_BYTES) return { at, buf };
    from = Math.max(0, buf.length - 3 * TS_PACKET);
    const c = await reader.read();
    if (c.done) return { at, buf };
    buf = Buffer.concat([buf, c.value]);
  }
}

async function looksLikeMedia(r) {
  if (!r.ok || !r.body) return false;
  const reader = r.body.getReader();
  const chunks = [];
  let n = 0;
  while (n < MIN_SEGMENT_BYTES) {
    const c = await reader.read();
    if (c.done) break;
    chunks.push(c.value);
    n += c.value.length;
  }
  let ok = n >= MIN_SEGMENT_BYTES;
  if (ok) {
    const buf = Buffer.concat(chunks);
    if (isImage(buf)) ok = (await findTs(reader, buf)).at >= 0;
    else {
      const head = new TextDecoder().decode(buf.subarray(0, 32)).trimStart();
      ok = !head.startsWith("<") && !head.startsWith("{");
    }
  }
  reader.cancel().catch(() => {});
  return ok;
}

// Headers for a request to a stream host: browser-ish defaults, overridden by the stream's
// own `headers` (case-insensitively). A null value drops the header altogether.
export function upstreamHeaders(url, extra = {}) {
  const out = { "User-Agent": UA, Referer: new URL(url).origin + "/" };
  for (const [k, v] of Object.entries(extra)) {
    for (const have of Object.keys(out)) if (have.toLowerCase() === k.toLowerCase()) delete out[have];
    if (v !== null) out[k] = v;
  }
  return out;
}

// Stream CDNs answer the odd request with 403 or 429 and serve it on the next try, while
// hls.js gives up on the first 4xx.
export async function fetchUpstream(url, init) {
  const r = await fetch(url, init);
  if (r.status !== 403 && r.status !== 429) return r;
  r.body?.cancel();
  await Bun.sleep(Math.min(Number(r.headers.get("retry-after")) || 0.5, 2) * 1000);
  return fetch(url, init);
}

// Requests are made like the proxy makes them, so "alive" means playable through it.
// HLS is followed master -> media playlist -> segments from half and three quarters in:
// hosts that pulled a title often keep serving its playlists (and the first segments)
// while the rest are gone or replaced.
async function isAlive(stream) {
  const signal = AbortSignal.timeout(CHECK_TIMEOUT);
  const get = (url, extra) =>
    fetchUpstream(url, { headers: { ...upstreamHeaders(url, stream.headers), ...extra }, signal });
  try {
    if (stream.type !== "hls") {
      const r = await get(stream.url, { Range: "bytes=0-0" });
      r.body?.cancel();
      return r.ok && !(r.headers.get("content-type") || "").includes("text/html");
    }
    let url = stream.url;
    for (let depth = 0; depth < 3; depth++) {
      const r = await get(url);
      const text = r.ok ? await r.text() : "";
      if (!text.trimStart().startsWith("#EXTM3U")) return false;
      // Record the real top resolution from the master playlist; providers rarely label it.
      if (text.includes("#EXT-X-STREAM-INF")) {
        const { width, height } = playlistSize(text);
        if (height > (stream.height || 0)) {
          stream.height = height;
          if (width) stream.width = width;
          stream.quality = `${height}p`;
        }
      }
      const refs = text
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#"));
      if (!refs.length) return false;
      const child = (ref) => childUrl(ref, r.url || url, new URL(url).searchParams.get("token"));
      if (!text.includes("#EXT-X-STREAM-INF")) {
        const samples = new Set([refs[refs.length >> 1], refs[(refs.length * 3) >> 2]]);
        const ok = await Promise.all([...samples].map(async (ref) => looksLikeMedia(await get(child(ref)))));
        return ok.every(Boolean);
      }
      url = child(refs[0]);
    }
    return false;
  } catch {
    return false;
  }
}

// tasks: [{ id, extract, timeout?, streamUpdates? }] — runs all in parallel. Every
// stream is checked with `isAlive` (same requests as the proxy makes) before it counts,
// and streams pass their own check as soon as it finishes, so one slow host doesn't hold
// back the rest. Returns the job handle used by the streaming search endpoint:
// `first` resolves on the first verified stream, `ready` after the grace window,
// `done` when every provider has settled, `snapshot()` is the sorted current list.
export function startScrape(type, tmdbId, season, episode, tasks = PROVIDERS) {
  return createScrapeJob({
    tasks,
    args: [type, tmdbId, season, episode],
    validate: isAlive,
    sort: sortByQuality,
    providerTimeout: PROVIDER_TIMEOUT,
    hardDeadline: HARD_DEADLINE,
    graceAfterFirst: GRACE_AFTER_FIRST,
  });
}

// Preserve the existing grace window for callers that want a fuller source list;
// onSettled receives the complete set when the slower providers finish.
export async function scrapeAll(type, tmdbId, season, episode, tasks = PROVIDERS, onSettled) {
  const job = startScrape(type, tmdbId, season, episode, tasks);
  if (onSettled) job.done.then(onSettled).catch(() => {});
  return job.ready;
}

export { PROVIDERS, sortByQuality, qualityRank };
