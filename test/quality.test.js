import { describe, expect, test } from "bun:test";
import {
  hlsQualityLabel,
  qualityHeight,
  qualityLabel,
  sortStreamsByQuality,
} from "../src/quality.js";

describe("stream quality labels", () => {
  test("normalizes common quality names", () => {
    expect(qualityLabel("4K UHD")).toBe("2160p");
    expect(qualityLabel("1080")).toBe("1080p");
    expect(qualityLabel("HD")).toBe("720p");
    expect(qualityHeight("480p WEB-DL")).toBe(480);
  });

  test("finds the best resolution advertised by an HLS master playlist", () => {
    const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=2200000,RESOLUTION=1280x720
720.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=6500000,RESOLUTION=1920x1080
1080.m3u8`;
    expect(hlsQualityLabel(master)).toBe("1080p");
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

  test("leaves unreported resolution unknown", () => {
    expect(qualityLabel("VidFast server")).toBeNull();
    expect(hlsQualityLabel("#EXTM3U\n#EXTINF:6,\nsegment.ts")).toBeNull();
  });
});
