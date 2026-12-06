import { describe, expect, test } from "bun:test";
import { rewriteHlsPlaylist } from "../src/hls-proxy.js";

describe("HLS proxy playlist rewriting", () => {
  test("rewrites segment, variant, key and map URLs with headers and signed same-host params", () => {
    const master = [
      "#EXTM3U",
      "#EXT-X-KEY:METHOD=AES-128,URI=\"keys/key.bin\"",
      "#EXT-X-STREAM-INF:BANDWIDTH=15000000,RESOLUTION=3840x2160",
      "variants/2160.m3u8",
      "#EXT-X-MAP:URI='init.mp4'",
      "segments/0001.m4s",
    ].join("\r\n");
    const rewritten = rewriteHlsPlaylist(
      master,
      "https://cdn.example/live/master.m3u8?token=abc&signature=signed-value",
      JSON.stringify({ Referer: "https://player.example/" }),
    );

    expect(rewritten).toContain("#EXTM3U");
    expect(rewritten).toContain("/api/proxy?url=https%3A%2F%2Fcdn.example%2Flive%2Fvariants%2F2160.m3u8%3Ftoken%3Dabc%26signature%3Dsigned-value");
    expect(rewritten).toContain("/api/proxy?url=https%3A%2F%2Fcdn.example%2Flive%2Fkeys%2Fkey.bin%3Ftoken%3Dabc%26signature%3Dsigned-value");
    expect(rewritten).toContain("headers=%7B%22Referer%22%3A%22https%3A%2F%2Fplayer.example%2F%22%7D");
  });

  test("does not rewrite non-HTTP DRM license schemes", () => {
    const playlist = '#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://license.example/key"\nsegment.ts';
    const rewritten = rewriteHlsPlaylist(playlist, "https://media.example/master.m3u8");
    expect(rewritten).toContain('URI="skd://license.example/key"');
    expect(rewritten).toContain("/api/proxy?url=https%3A%2F%2Fmedia.example%2Fsegment.ts");
  });
});
