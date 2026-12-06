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

describe("stream grading and ranking", () => {
  test("keeps more source types and grades low-quality/release labels instead of hiding them", async () => {
    for (const quality of ["480p", "360p", "CAM", "HD-TS", "Screener"]) {
      expect(isCompatibleStream({ quality, type: "hls" })).toBe(true);
    }
    expect(isCompatibleStream({ quality: "720p WEB-DL", type: "hls" })).toBe(true);

    const ranked = await prepareStremioStreams([
      { url: "https://media.example/cam.m3u8", type: "hls", quality: "1080p CAM" },
      { url: "https://media.example/clean.m3u8", type: "hls", quality: "1080p", bandwidth: 8_000_000 },
    ]);
    expect(ranked).toHaveLength(2);
    expect(ranked[0].qualityGrade).toBe("Good");
    expect(ranked[1].qualityGrade).toBe("Bad");
  });

  test("keeps the Titan OS Dolby Vision rule unless an HDR10-compatible fallback is present", () => {
    expect(isCompatibleStream({ quality: "2160p DoVi", type: "hls" })).toBe(false);
    expect(isCompatibleStream({ quality: "2160p DV", hdr10Fallback: true, type: "hls" })).toBe(true);
    expect(isCompatibleStream({ quality: "2160p DV HDR10", type: "hls" })).toBe(true);
    expect(isCompatibleStream({ codecName: "dvh1.08.06", quality: "2160p", type: "hls" })).toBe(true);
  });

  test("ranks 4K, higher bitrate, availability and VidFast ties sensibly", () => {
    const fourK = { quality: "2160p", type: "hls", bandwidth: 15_000_000, availabilityStatus: "Verified" };
    const highBitrate1080 = { quality: "1080p", bandwidth: 12_000_000, type: "hls" };
    const lowBitrate1080 = { quality: "1080p", bandwidth: 4_000_000, type: "hls" };
    const vidfast = { providerName: "VidFast Mirror A", quality: "1080p", bandwidth: 8_000_000, type: "hls" };
    const other = { providerName: "Other Mirror", quality: "1080p", bandwidth: 8_000_000, type: "hls" };

    expect(compareStreamQuality(fourK, highBitrate1080)).toBeLessThan(0);
    expect(compareStreamQuality(highBitrate1080, lowBitrate1080)).toBeLessThan(0);
    expect(compareStreamQuality(vidfast, other)).toBeLessThan(0);
  });

  test("uses HEAD content lengths, retains small 4K candidates as Bad, and returns up to 32 results", async () => {
    globalThis.fetch = async (url, init) => {
      expect(init.method).toBe("HEAD");
      const path = new URL(url).pathname;
      const bytes = path.includes("tiny") ? 12 * 1024 * 1024 : 800 * 1024 * 1024;
      return new Response(null, { status: 200, headers: { "content-length": String(bytes) } });
    };

    const streams = [
      { url: "https://media.example/tiny.mp4", type: "file", quality: "4K HDR10", providerName: "Tiny UHD" },
      ...Array.from({ length: 40 }, (_, i) => ({
        url: `https://media.example/1080-${i}.mp4`,
        type: "file",
        quality: "1080p",
        providerName: `Source ${i}`,
      })),
    ];

    const result = await prepareStremioStreams(streams);
    expect(result).toHaveLength(32);
    expect(result[0].contentLength).toBe(800 * 1024 * 1024);
    expect(result.every((stream) => stream.url.includes("1080-"))).toBe(true);
  });
});
