import { upstreamHeaders } from "./providers.js";
import { qualityHeight, sortStreamsByQuality, streamQualityHeight } from "./quality.js";

const LOW_QUALITY_LABEL = /\b(?:360p|480p|cam(?:rip)?|telesync|ts|screener|hdcam(?:rip)?|hdts)\b/i;
const DOLBY_VISION_LABEL =
  /\b(?:dv|dovi|dolby[\s._-]*vision)\b|\b(?:dvhe|dvh1|dva1|dvc1)(?:[.\d]|$)/i;
const HDR10_LABEL = /\bhdr[\s._-]*10(?:\+)?(?!\d)/i;
const DV_PROFILE_8 = /\b(?:dvhe|dvh1)\.08(?:\.|\b|$)/i;
const FILE_URL = /\.(?:mp4|mkv|webm|mov)(?:$|[?#])/i;
const MAX_HEAD_PROBES = 32;
const HEAD_TIMEOUT_MS = 2000;
const MIN_4K_FILE_BYTES = 100 * 1024 * 1024;
const MAX_RETURNED_STREAMS = 8;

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

export function isCompatibleStream(stream) {
  const descriptor = streamDescriptor(stream);
  const height = streamQualityHeight(stream);
  if (height > 0 && height <= 480) return false;
  if (LOW_QUALITY_LABEL.test(descriptor)) return false;

  if (isDolbyVisionStream(stream) && !hasHdr10Fallback(stream)) return false;
  return true;
}

export function isFileStream(stream) {
  if (stream?.type === "file") return true;
  try {
    return FILE_URL.test(new URL(stream?.url).pathname);
  } catch {
    return false;
  }
}

function contentLength(stream) {
  const value = Number(stream?.contentLength);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function bandwidth(stream) {
  const value = Number(stream?.bandwidth);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function compareStreamQuality(a, b) {
  const aHeight = streamQualityHeight(a);
  const bHeight = streamQualityHeight(b);
  if (aHeight !== bHeight) return bHeight - aHeight;

  // Put HDR10-compatible UHD ahead of other UHD variants for Titan OS.
  if (aHeight >= 2160) {
    const aHdr10 = hasHdr10Fallback(a) ? 1 : 0;
    const bHdr10 = hasHdr10Fallback(b) ? 1 : 0;
    if (aHdr10 !== bHdr10) return bHdr10 - aHdr10;
  }

  // Compare like with like: total file size for direct files, advertised bitrate for HLS.
  if (isFileStream(a) && isFileStream(b)) return contentLength(b) - contentLength(a);
  if (!isFileStream(a) && !isFileStream(b)) return bandwidth(b) - bandwidth(a);
  return 0;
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
    const lengthHeader =
      response.headers.get("content-length") || response.headers.get("content-range")?.split("/").pop();
    const length = Number(lengthHeader);
    return response.ok && Number.isSafeInteger(length) && length > 0 ? length : null;
  } catch {
    return null;
  }
}

/** Filter incompatible sources, probe promising direct files, then return the best eight. */
export async function prepareStremioStreams(streams, limit = MAX_RETURNED_STREAMS) {
  const candidates = streams.filter(isCompatibleStream);
  const headCandidates = sortStreamsByQuality(candidates)
    .filter(isFileStream)
    .slice(0, MAX_HEAD_PROBES);

  await Promise.all(
    headCandidates.map(async (stream) => {
      if (contentLength(stream)) return;
      const length = await headContentLength(stream);
      if (length) stream.contentLength = length;
    }),
  );

  const playableCandidates = candidates.filter((stream) => {
    const size = contentLength(stream);
    return !(streamQualityHeight(stream) >= 2160 && isFileStream(stream) && size > 0 && size < MIN_4K_FILE_BYTES);
  });
  const cap = Math.min(MAX_RETURNED_STREAMS, Math.max(1, Number(limit) || MAX_RETURNED_STREAMS));
  return playableCandidates.sort(compareStreamQuality).slice(0, cap);
}
