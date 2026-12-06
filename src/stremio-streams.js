import { upstreamHeaders } from "./providers.js";
import {
  estimateHlsSizeBytes,
  qualityGrade,
  qualityGradeValue,
  streamBandwidthMbps,
  streamQualityDisplay,
  streamQualityHeight,
  streamQualityLabel,
  streamSizeBytes,
} from "./quality.js";

const DOLBY_VISION_LABEL =
  /\b(?:dv|dovi|dolby[\s._-]*vision)\b|\b(?:dvhe|dvh1|dva1|dvc1)(?:[.\d]|$)/i;
const HDR10_LABEL = /\bhdr[\s._-]*10(?:\+)?(?!\d)/i;
const DV_PROFILE_8 = /\b(?:dvhe|dvh1)\.08(?:\.|\b|$)/i;
const FILE_URL = /\.(?:mp4|mkv|webm|mov|m4v|avi)(?:$|[?#])/i;
const MAX_HEAD_PROBES = 48;
const HEAD_TIMEOUT_MS = 2000;
const GET_SIZE_TIMEOUT_MS = 2000;
const MAX_RETURNED_STREAMS = 32;
const GIB = 1024 ** 3;

const LABEL_FIELDS = [
  "quality",
  "resolution",
  "videoResolution",
  "providerName",
  "provider",
  "name",
  "title",
  "label",
  "description",
  "codec",
  "codecName",
  "videoCodec",
  "dynamicRange",
  "hdr",
  "hdrType",
  "format",
  "source",
  "hlsMetadata",
  "hlsVariants",
];
const FALLBACK_FIELDS = [
  "hdr10Fallback",
  "hasHdr10Fallback",
  "fallback",
  "fallbacks",
  "fallbackQuality",
  "alternateQuality",
  "alternative",
  "alternatives",
];

function flattenLabel(value) {
  if (typeof value === "string" || typeof value === "number") return [String(value)];
  if (Array.isArray(value)) return value.flatMap(flattenLabel);
  if (value && typeof value === "object") {
    return [
      ...LABEL_FIELDS.map((key) => value[key]).filter((part) => part != null).flatMap(flattenLabel),
    ];
  }
  return [];
}

export function streamDescriptor(stream) {
  return [
    ...LABEL_FIELDS.map((key) => stream?.[key]).filter((value) => value != null).flatMap(flattenLabel),
    ...FALLBACK_FIELDS.map((key) => stream?.[key]).filter((value) => value != null).flatMap(flattenLabel),
  ].join(" ");
}

export function hasHdr10Fallback(stream) {
  if (stream?.hdr10Fallback === true || stream?.hasHdr10Fallback === true) return true;
  const descriptor = streamDescriptor(stream);
  return HDR10_LABEL.test(descriptor) || DV_PROFILE_8.test(descriptor);
}

export function isDolbyVisionStream(stream) {
  return DOLBY_VISION_LABEL.test(streamDescriptor(stream));
}

/** Keep more source types; retain the Titan OS Dolby Vision safety rule. */
export function isCompatibleStream(stream) {
  return !(isDolbyVisionStream(stream) && !hasHdr10Fallback(stream));
}

export function isFileStream(stream) {
  if (stream?.type === "file") return true;
  if (/^video\//i.test(String(stream?.mimeType || stream?.contentType || ""))) return true;
  try {
    return FILE_URL.test(new URL(stream?.url).pathname);
  } catch {
    return false;
  }
}

function contentLength(stream) {
  const value = Number(stream?.contentLength || stream?.sizeBytes);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function advertisedBandwidth(stream) {
  const value = Number(stream?.verifiedBandwidth || stream?.averageBandwidth || stream?.bandwidth || stream?.bitrate);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function providerReliabilityBonus(stream) {
  const provider = `${stream?.providerName || ""} ${stream?.provider || ""}`.toLowerCase();
  if (/\bvidfast\b/.test(provider)) return 7;
  if (/\bvidcore\b/.test(provider)) return 6;
  if (/\bvidup\b/.test(provider)) return 5;
  if (/\bvidlink\b/.test(provider)) return 3;
  return 0;
}

function availabilityBonus(stream) {
  const status = String(stream?.availabilityStatus || stream?.availability || "").toLowerCase();
  if (["verified", "working", "playable"].includes(status)) return 8;
  if (["broken", "failed", "unavailable"].includes(status)) return -30;
  return 0;
}

export function streamRankScore(stream) {
  const height = streamQualityHeight(stream);
  const resolutionScore = height >= 4320 ? 70 : height >= 2160 ? 60 : height >= 1440 ? 50 : height >= 1080 ? 40 : height >= 720 ? 30 : height > 0 ? 18 : 12;
  const gradeScore = (qualityGradeValue(stream.qualityGrade || qualityGrade(stream)) - 1) * 8;
  const mbps = streamBandwidthMbps(stream);
  const sizeGb = (streamSizeBytes(stream) || 0) / GIB;
  const metricScore = mbps
    ? Math.min(10, Math.log2(mbps + 1) * 2)
    : sizeGb
      ? Math.min(10, Math.log2(sizeGb + 1) * 2)
      : 0;
  const hdrBonus = height >= 2160 && hasHdr10Fallback(stream) ? 3 : 0;
  const poorRelease = /\b(?:360p|480p|cam(?:rip)?|telesync|ts|screener|hdcam(?:rip)?|hdts)\b/i.test(streamDescriptor(stream));
  const tinyUhdFile = height >= 2160 && isFileStream(stream) && sizeGb > 0 && sizeGb < 0.1;
  const qualityPenalty = (poorRelease ? 24 : 0) + (tinyUhdFile ? 45 : 0);
  return resolutionScore + gradeScore + metricScore + hdrBonus + availabilityBonus(stream) + providerReliabilityBonus(stream) - qualityPenalty;
}

export function compareStreamQuality(a, b) {
  const scoreDifference = streamRankScore(b) - streamRankScore(a);
  if (scoreDifference) return scoreDifference;
  return streamQualityHeight(b) - streamQualityHeight(a);
}

async function responseSize(response) {
  const total = response.headers.get("content-range")?.split("/").pop();
  const lengthHeader = response.status === 206 && total !== "*"
    ? total
    : response.headers.get("content-length") || total;
  const length = Number(lengthHeader);
  return Number.isSafeInteger(length) && length > 0 ? length : null;
}

async function headContentLength(stream) {
  try {
    const url = new URL(stream.url);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;

    const response = await fetch(url, {
      method: "HEAD",
      headers: upstreamHeaders(url.href, stream.headers),
      signal: AbortSignal.timeout(HEAD_TIMEOUT_MS),
    });
    const length = response.ok ? await responseSize(response) : null;
    if (length) return length;
  } catch {
    // Some stream hosts reject HEAD. Try a tiny range request as a fallback.
  }

  try {
    const url = new URL(stream.url);
    const response = await fetch(url, {
      headers: { ...upstreamHeaders(url.href, stream.headers), Range: "bytes=0-0" },
      signal: AbortSignal.timeout(GET_SIZE_TIMEOUT_MS),
    });
    response.body?.cancel();
    return response.ok ? await responseSize(response) : null;
  } catch {
    return null;
  }
}

function describeStream(stream) {
  const bandwidth = advertisedBandwidth(stream);
  const durationSeconds = Number(stream?.hlsDurationSeconds || stream?.durationSeconds) || 0;
  const estimatedSizeBytes =
    Number(stream?.estimatedSizeBytes) ||
    (stream?.type === "hls" ? estimateHlsSizeBytes(bandwidth, durationSeconds) : null);
  const copy = {
    ...stream,
    quality: streamQualityLabel(stream) || stream.quality,
    qualityDisplay: streamQualityDisplay(stream),
    qualityGrade: qualityGrade({ ...stream, estimatedSizeBytes }),
    availabilityStatus: stream.availabilityStatus || stream.availability || "Unverified",
  };
  if (bandwidth) copy.bandwidthMbps = Number((bandwidth / 1_000_000).toFixed(2));
  if (estimatedSizeBytes) copy.estimatedSizeBytes = estimatedSizeBytes;
  if (!copy.contentLength && estimatedSizeBytes) copy.estimatedSizeBytes = estimatedSizeBytes;
  copy.rankScore = streamRankScore(copy);
  return copy;
}

/** Probe direct-file sizes, retain uncertain sources, grade everything, and sort best-first. */
export async function rankStreams(streams) {
  const candidates = streams.filter((stream) => {
    if (!isCompatibleStream(stream)) return false;
    try {
      const url = new URL(stream.url);
      return url.protocol === "http:" || url.protocol === "https:";
    } catch {
      return false;
    }
  });
  const sizeCandidates = [...candidates]
    .filter((stream) => isFileStream(stream) && !contentLength(stream))
    .sort(compareStreamQuality)
    .slice(0, MAX_HEAD_PROBES);

  await Promise.all(
    sizeCandidates.map(async (stream) => {
      const length = await headContentLength(stream);
      if (length) stream.contentLength = length;
    }),
  );

  return candidates.map(describeStream).sort(compareStreamQuality);
}

/** Keep a wider list in Stremio; poor/unknown sources are graded and pushed down, not hidden. */
export async function prepareStremioStreams(streams, limit = MAX_RETURNED_STREAMS) {
  const ranked = await rankStreams(streams);
  const cap = Math.min(MAX_RETURNED_STREAMS, Math.max(1, Number(limit) || MAX_RETURNED_STREAMS));
  return ranked.slice(0, cap);
}
