const KNOWN_HEIGHTS = new Set([240, 360, 480, 540, 576, 720, 900, 960, 1080, 1440, 1600, 1800, 2160, 4320]);
const QUALITY_ALIASES = [
  [/\b(?:4k|uhd)\b/i, 2160],
  [/\b(?:2k|qhd)\b/i, 1440],
  [/\b(?:fhd|full[\s_-]*hd)\b/i, 1080],
  [/\bhd\b/i, 720],
  [/\bsd\b/i, 480],
];

export function qualityHeight(value) {
  if (value == null) return 0;
  const text = String(value).trim();
  for (const [pattern, height] of QUALITY_ALIASES) {
    if (pattern.test(text)) return height;
  }

  const match = text.match(/(?:^|[^\d])(\d{3,4})\s*p?(?:$|[^\d])/i);
  if (!match) return 0;
  const height = Number(match[1]);
  return KNOWN_HEIGHTS.has(height) ? height : 0;
}

export function qualityLabel(value) {
  const height = qualityHeight(value);
  return height ? `${height}p` : null;
}

export function streamQualityHeight(stream) {
  return Math.max(
    0,
    ...[
      stream?.quality,
      stream?.resolution,
      stream?.videoResolution,
      stream?.providerName,
      stream?.name,
      stream?.title,
      stream?.hlsMetadata,
    ].map(qualityHeight),
  );
}

export function streamQualityLabel(stream) {
  const height = streamQualityHeight(stream);
  return height ? `${height}p` : null;
}

export function hlsPlaylistInfo(playlist) {
  let bestHeight = 0;
  let bestBandwidth = 0;
  const variantMetadata = [];

  for (const match of String(playlist).matchAll(/^#EXT-X-STREAM-INF:([^\r\n]*)/gim)) {
    const attributes = match[1];
    variantMetadata.push(attributes);

    const resolution = attributes.match(/\bRESOLUTION\s*=\s*\d+\s*x\s*(\d+)/i);
    const height = Number(resolution?.[1]) || 0;
    const averageBandwidth = attributes.match(/\bAVERAGE-BANDWIDTH\s*=\s*(\d+)/i);
    const peakBandwidth = attributes.match(/\bBANDWIDTH\s*=\s*(\d+)/i);
    const bandwidth = Number(averageBandwidth?.[1] || peakBandwidth?.[1]) || 0;

    if (height > bestHeight || (height === bestHeight && bandwidth > bestBandwidth)) {
      bestHeight = height;
      bestBandwidth = bandwidth;
    }
  }

  return {
    quality: KNOWN_HEIGHTS.has(bestHeight) ? `${bestHeight}p` : null,
    bandwidth: bestBandwidth || null,
    metadata: variantMetadata.join(" "),
  };
}

export function hlsQualityLabel(playlist) {
  return hlsPlaylistInfo(playlist).quality;
}

export function sortStreamsByQuality(streams) {
  return [...streams].sort((a, b) => streamQualityHeight(b) - streamQualityHeight(a));
}
