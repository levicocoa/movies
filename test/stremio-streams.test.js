import { afterEach, describe, expect, test } from "bun:test";
import {
  compareStreamQuality,
  isCompatibleStream,
  prepareStremioStreams,
} from "../src/stremio-streams.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("Titan OS stream filtering and ranking", () => {
  test("filters low-resolution and CAM/TS/Screener sources", () => {
    for (const quality of ["480p", "360p", "CAM", "HD-TS", "Screener"]) {
      expect(isCompatibleStream({ quality, type: "hls" })).toBe(false);
    }
    expect(isCompatibleStream({ quality: "720p WEB-DL", type: "hls" })).toBe(true);
  });

  test("drops Dolby Vision without an HDR10 fallback, but keeps compatible fallback", () => {
    expect(isCompatibleStream({ quality: "2160p DoVi", type: "hls" })).toBe(false);
    expect(isCompatibleStream({ quality: "2160p DV", hdr10Fallback: true, type: "hls" })).toBe(true);
    expect(isCompatibleStream({ quality: "2160p DV HDR10", type: "hls" })).toBe(true);
    expect(isCompatibleStream({ codecName: "dvh1.08.06", quality: "2160p", type: "hls" })).toBe(true);
  });

  test("ranks 4K HDR10 above 1080p and prefers higher-bitrate HLS at equal resolution", () => {
    const fourK = { quality: "2160p", hdr: "HDR10", type: "hls" };
    const highBitrate1080 = { quality: "1080p", bandwidth: 12_000_000, type: "hls" };
    const lowBitrate1080 = { quality: "1080p", bandwidth: 4_000_000, type: "hls" };
    expect(compareStreamQuality(fourK, highBitrate1080)).toBeLessThan(0);
    expect(compareStreamQuality(highBitrate1080, lowBitrate1080)).toBeLessThan(0);
  });

  test("uses HEAD content lengths, removes tiny fake-4K files, and caps results at eight", async () => {
    globalThis.fetch = async (url, init) => {
      expect(init.method).toBe("HEAD");
      const path = new URL(url).pathname;
      const bytes = path.includes("tiny") ? 12 * 1024 * 1024 : 800 * 1024 * 1024;
      return new Response(null, { status: 200, headers: { "content-length": String(bytes) } });
    };

    const streams = [
      { url: "https://media.example/tiny.mp4", type: "file", quality: "4K HDR10", providerName: "Tiny UHD" },
      ...Array.from({ length: 10 }, (_, i) => ({
        url: `https://media.example/1080-${i}.mp4`,
        type: "file",
        quality: "1080p",
        providerName: `Source ${i}`,
      })),
    ];

    const result = await prepareStremioStreams(streams);
    expect(result).toHaveLength(8);
    expect(result.every((stream) => stream.url.includes("1080-"))).toBe(true);
    expect(result[0].contentLength).toBe(800 * 1024 * 1024);
  });
});
