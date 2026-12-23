import { cinesrcExtract } from "./cinesrc.js";
import { vidlinkExtract } from "./vidlink.js";
import { createScrapeJob } from "./scrape-job.js";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const CHECK_TIMEOUT = 6000;
const MIN_SEGMENT_BYTES = 1024;

// Locked to CineSrc (all variants: Light, Nebula, etc. via cinesrcExtract) + VidLink only.
// Streams are sorted highest advertised quality first after liveness checks.
const PROVIDERS = [
  { id: "cinesrc", name: "CineSrc", extract: cinesrcExtract, timeout: 180000, streamUpdates: true },
  { id: "vidlink", name: "VidLink", extract: vidlinkExtract },
];

function qualityRank(s) {
  const q = `${s.quality || ""} ${s.name || ""} ${s.url || ""} ${s.providerName || ""}`.toLowerCase();
  const m = q.match(/(2160|1440|1080|720|480|360)\s*p?\b/);
  if (m) return +m[1];
  if (/\b4k\b|uhd/.test(q)) return 2160;
  if (/\bfhd\b|full\s*hd/.test(q)) return 1080;
  if (s.height) return +s.height;
  if (s.maxHeight) return +s.maxHeight;
  return 0;
}

function sortByQuality(streams) {
  return [...streams].sort((a, b) => {
    const qb = qualityRank(b) - qualityRank(a);
    if (qb) return qb;
    const ha = (a.type === "hls" || /\.m3u8/i.test(a.url || "")) ? 1 : 0;
    const hb = (b.type === "hls" || /\.m3u8/i.test(b.url || "")) ? 1 : 0;
    return hb - ha;
  });
}

export function childUrl(ref, base, token) {
  let abs = new URL(ref, base).href;
  if (token && !abs.includes("token=")) abs += (abs.includes("?") ? "&" : "?") + "token=" + token;
  return abs;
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
  reader.cancel().catch(() => {});
  if (n < MIN_SEGMENT_BYTES) return false;
  const head = new TextDecoder().decode(Buffer.concat(chunks).subarray(0, 32)).trimStart();
  return !head.startsWith("<") && !head.startsWith("{");
}

export function upstreamHeaders(url, extra = {}) {
  const out = { "User-Agent": UA, Referer: new URL(url).origin + "/" };
  for (const [k, v] of Object.entries(extra)) {
    for (const have of Object.keys(out)) if (have.toLowerCase() === k.toLowerCase()) delete out[have];
    if (v !== null) out[k] = v;
  }
  return out;
}

async function isAlive(stream) {
  const signal = AbortSignal.timeout(CHECK_TIMEOUT);
  const get = (url, extra) => fetch(url, { headers: { ...upstreamHeaders(url, stream.headers), ...extra }, signal });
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
      const ref = text
        .split("\n")
        .map((l) => l.trim())
        .find((l) => l && !l.startsWith("#"));
      if (!ref) return false;
      const next = childUrl(ref, r.url || url, new URL(url).searchParams.get("token"));
      if (!text.includes("#EXT-X-STREAM-INF")) return await looksLikeMedia(await get(next));
      url = next;
    }
    return false;
  } catch {
    return false;
  }
}

export function startScrape(type, tmdbId, season, episode, tasks = PROVIDERS) {
  return createScrapeJob({
    tasks,
    args: [type, tmdbId, season, episode],
    validate: isAlive,
    sort: sortByQuality,
    hardDeadline: 185000,
  });
}

// Preserve the existing grace window for callers that want a fuller source list.
export async function scrapeAll(type, tmdbId, season, episode, tasks = PROVIDERS, onSettled) {
  const job = startScrape(type, tmdbId, season, episode, tasks);
  if (onSettled) job.done.then(onSettled).catch(() => {});
  return job.ready;
}

export { PROVIDERS, sortByQuality, qualityRank };
