import { describe, expect, test } from "bun:test";
import {
  estimateHlsSizeBytes,
  hlsPlaylistInfo,
  hlsQualityLabel,
  qualityGrade,
  qualityHeight,
  qualityLabel,
  sortStreamsByQuality,
  streamQualityDisplay,
  streamQualityHeight,
  streamQualityLabel,
} from "../src/quality.js";

describe("stream quality labels and estimates", () => {
  test("normalizes common quality names and dimensions", () => {
    expect(qualityLabel("4K UHD")).toBe("2160p");
    expect(qualityLabel("1080")).toBe("1080p");
    expect(qualityLabel("HD")).toBe("720p");
    expect(qualityHeight("480p WEB-DL")).toBe(480);
    expect(qualityHeight("3840x2160 HEVC")).toBe(2160);
    expect(qualityHeight("1920x1080 AVC")).toBe(1080);
  });

  test("finds resolution hints in source filenames, quality query params, and non-standard variants", () => {
    expect(streamQualityLabel({
      type: "file",
      url: "https://cdn.example/releases/movie_1080p.mkv?token=secret",
    })).toBe("1080p");
    expect(streamQualityLabel({
      type: "hls",
      url: "https://cdn.example/playlist.m3u8?quality=800p",
    })).toBe("800p");
    expect(streamQualityLabel({ type: "hls", hlsVariants: [{ height: 800 }] })).toBe("800p");
    expect(streamQualityDisplay({
      type: "hls",
      hlsVariants: [{ bandwidth: 4_000_000 }, { bandwidth: 8_000_000 }],
    })).toBe("Adaptive");
    expect(streamQualityDisplay({ type: "file", quality: "unknown" })).toBe("Resolution not reported");
  });

  test("parses HLS variants, codec metadata and media duration", () => {
    const master = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2200000,RESOLUTION=1280x720,CODECS="avc1.64001f,mp4a.40.2"\n720.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=18000000,AVERAGE-BANDWIDTH=15000000,RESOLUTION=3840x2160,VIDEO-RANGE=PQ,CODECS="hvc1.2.4.L153.B0,mp4a.40.2"\n2160.m3u8`;
    const info = hlsPlaylistInfo(master);
    expect(info.quality).toBe("2160p");
    expect(info.bandwidth).toBe(15000000);
    expect(info.variants).toHaveLength(2);
    expect(info.variants[1]).toMatchObject({ quality: "2160p", codecs: "hvc1.2.4.L153.B0,mp4a.40.2", videoRange: "PQ" });
    expect(hlsQualityLabel(master)).toBe("2160p");

    const media = hlsPlaylistInfo("#EXTM3U\n#EXTINF:6.5,\nseg-1.ts\n#EXTINF:7.5,\nseg-2.ts\n#EXT-X-ENDLIST");
    expect(media.durationSeconds).toBe(14);
    expect(media.hasEndList).toBe(true);
  });

  test("estimates HLS file size and grades using bitrate or actual file size", () => {
    const estimated = estimateHlsSizeBytes(15_000_000, 2 * 60 * 60);
    expect(estimated).toBe(14_040_000_000);
    expect(qualityGrade({ type: "hls", quality: "2160p", bandwidth: 15_000_000 })).toBe("Good");
    expect(qualityGrade({ type: "file", quality: "2160p", contentLength: 14.4 * 1024 ** 3 })).toBe("Good");
    expect(qualityGrade({ type: "hls", quality: "1080p", bandwidth: 12_000_000 })).toBe("Excellent");
    expect(qualityGrade({ quality: "1080p CAM" })).toBe("Bad");
  });

  test("sorts reported resolutions from highest to lowest", () => {
    const streams = [
      { providerName: "SD source", quality: "480p" },
      { providerName: "Unknown source" },
      { providerName: "4K source", quality: "2160p" },
      { providerName: "Full HD source", quality: "1080p" },
    ];
    expect(sortStreamsByQuality(streams)).toEqual([streams[2], streams[3], streams[0], streams[1]]);
  });

  test("distinguishes advertised HLS resolution from the highest verified rendition", () => {
    const stream = {
      type: "hls",
      quality: "2160p",
      verifiedQuality: "1080p",
      hlsVariants: [{ height: 2160, quality: "2160p" }, { height: 1080, quality: "1080p" }],
      workingHlsVariants: [{ height: 1080, quality: "1080p" }],
    };
    expect(streamQualityHeight(stream)).toBe(1080);
    expect(streamQualityDisplay(stream)).toBe("2160p advertised · 1080p probe-verified");
  });

  test("leaves unreported resolution unknown while keeping its grade neutral", () => {
    expect(qualityLabel("VidFast server")).toBeNull();
    expect(qualityGrade({ type: "hls" })).toBe("Medium");
    expect(hlsQualityLabel("#EXTM3U\n#EXTINF:6,\nsegment.ts")).toBeNull();
  });
});
