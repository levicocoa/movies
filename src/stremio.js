import sdk from "stremio-addon-sdk";
import { scrapeStreams } from "./stream-service.js";
import { tmdb } from "./tmdb.js";
import {
  qualityGrade,
  streamBandwidthMbps,
  streamQualityLabel,
  streamSizeBytes,
} from "./quality.js";
import {
  hasHdr10Fallback,
  isDolbyVisionStream,
  prepareStremioStreams,
} from "./stremio-streams.js";

const { addonBuilder, getRouter } = sdk;

const manifest = {
  id: "org.levicocoa.movies",
  version: "1.0.0",
  name: "Movies",
  description: "Streams from this self-hosted Movies server.",
  resources: ["stream"],
  types: ["movie", "series"],
  // IMDb IDs work with Stremio's standard catalogs. tmdb: IDs are accepted too
  // for clients or catalogs that already use this server's TMDB identifiers.
  idPrefixes: ["tt", "tmdb:"],
  catalogs: [],
};

const IMDb_OR_TMDB_ID = /^(tt\d+|tmdb:\d+)(?::(\d+):(\d+))?$/;
const resolveCache = new Map();
const RESOLVE_CACHE_TTL = 6 * 60 * 60 * 1000;
const RESOLVE_CACHE_MAX = 1000;

/** Parse the Stremio video ID and reject IDs/types this addon cannot handle. */
export function parseStremioId(type, id) {
  if (type !== "movie" && type !== "series" && type !== "tv") return null;

  const match = String(id ?? "").match(IMDb_OR_TMDB_ID);
  if (!match) return null;

  const isEpisode = match[2] !== undefined && match[3] !== undefined;
  if (type === "movie" ? isEpisode : !isEpisode) return null;

  const identifier = match[1];
  const tmdbId = identifier.startsWith("tmdb:") ? identifier.slice(5) : null;
  if (tmdbId === "0") return null;

  return {
    kind: type === "movie" ? "movie" : "tv",
    imdbId: tmdbId ? null : identifier,
    tmdbId,
    season: isEpisode ? Number(match[2]) : undefined,
    episode: isEpisode ? Number(match[3]) : undefined,
  };
}

async function findTmdbId(imdbId, kind) {
  const key = `${kind}:${imdbId}`;
  const cached = resolveCache.get(key);
  if (cached && Date.now() - cached.at < RESOLVE_CACHE_TTL) return cached.id;

  const result = await tmdb(`/find/${imdbId}`, { external_source: "imdb_id" });
  const matches = kind === "movie" ? result.movie_results : result.tv_results;
  const id = matches?.[0]?.id ? String(matches[0].id) : null;

  resolveCache.delete(key);
  resolveCache.set(key, { at: Date.now(), id });
  if (resolveCache.size > RESOLVE_CACHE_MAX) {
    resolveCache.delete(resolveCache.keys().next().value);
  }
  return id;
}

function getPublicBaseUrl() {
  const configured = process.env.PUBLIC_URL?.trim();
  const railwayDomain = process.env.RAILWAY_PUBLIC_DOMAIN?.trim();
  let value = configured || railwayDomain || "";

  // Local Stremio clients can reach the default development server on loopback.
  if (!value) value = `http://127.0.0.1:${process.env.PORT || 3000}`;
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;

  const url = new URL(value);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("PUBLIC_URL must use http or https");
  }
  return url.origin;
}

function streamMetricLabels(stream) {
  const labels = [];
  const mbps = streamBandwidthMbps(stream);
  const size = streamSizeBytes(stream);
  if (mbps) labels.push(`${mbps >= 10 ? mbps.toFixed(0) : mbps.toFixed(1)} Mbps`);
  if (size) {
    const gb = size / (1024 ** 3);
    labels.push(`${stream.estimatedSizeBytes ? "~" : ""}${gb.toFixed(1)} GB`);
  }
  return labels;
}

function asStremioStream(stream, baseUrl) {
  try {
    // Keep the master playlist for adaptive clients; a verified 4K child is useful
    // quality metadata, but pinning it would prevent fallback to a lower variant.
    const sourceUrl = new URL(stream.url);
    if (sourceUrl.protocol !== "http:" && sourceUrl.protocol !== "https:") return null;

    const proxyUrl = new URL("/api/proxy", `${baseUrl}/`);
    proxyUrl.searchParams.set("url", sourceUrl.href);
    if (stream.headers && typeof stream.headers === "object" && !Array.isArray(stream.headers)) {
      proxyUrl.searchParams.set("headers", JSON.stringify(stream.headers));
    }

    const provider = stream.providerName || stream.provider || "Movies";
    const grade = stream.qualityGrade || qualityGrade(stream);
    const quality = streamQualityLabel(stream) || "Quality unknown";
    const hdr = isDolbyVisionStream(stream)
      ? "DV (HDR10 fallback)"
      : hasHdr10Fallback(stream)
        ? "HDR10"
        : null;
    const availability = stream.availabilityStatus || "Unverified";
    const metrics = streamMetricLabels(stream);
    const kind = stream.type === "hls" ? "HLS" : stream.type === "file" ? "FILE" : "STREAM";
    return {
      name: String(provider),
      title: [grade, quality, hdr, ...metrics, kind, availability].filter(Boolean).join(" · "),
      url: proxyUrl.href,
    };
  } catch {
    return null;
  }
}

const builder = new addonBuilder(manifest);
builder.defineStreamHandler(async ({ type, id }) => {
  const parsed = parseStremioId(type, id);
  if (!parsed) return { streams: [], cacheMaxAge: 0 };

  try {
    const tmdbId = parsed.tmdbId || (await findTmdbId(parsed.imdbId, parsed.kind));
    if (!tmdbId) return { streams: [], cacheMaxAge: 0 };

    const streams = await scrapeStreams(
      parsed.kind,
      tmdbId,
      parsed.season,
      parsed.episode,
    );
    const baseUrl = getPublicBaseUrl();
    const orderedStreams = (await prepareStremioStreams(streams))
      .map((stream) => asStremioStream(stream, baseUrl))
      .filter(Boolean);
    return {
      streams: orderedStreams,
      // Provider URLs can expire; don't let Stremio cache these for long.
      cacheMaxAge: 0,
    };
  } catch (error) {
    console.error(`[stremio] stream lookup failed for ${type} ${id}:`, error.message);
    return { streams: [], cacheMaxAge: 0 };
  }
});

export const stremioAddonRouter = getRouter(builder.getInterface());
