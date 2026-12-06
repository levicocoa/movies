import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const playerScript = html.match(/<script>\s*([\s\S]*?)<\/script>/)?.[1];
if (!playerScript) throw new Error("Could not find the inline player script in public/index.html");

const openWindows = new Set();
afterEach(() => {
  for (const window of openWindows) window.happyDOM.abort();
  openWindows.clear();
});

function createPlayer({ nativeHls = false } = {}) {
  const window = new Window({ url: "https://movies.example/" });
  openWindows.add(window);
  window.document.body.innerHTML = `
    <input id="searchInput">
    <div id="searchSection"></div><div id="searchGrid"></div>
    <div id="trendingSection"></div><div id="trendingGrid"></div>
    <div id="detailOverlay"></div><div id="detailContent"></div>
    <div id="playerOverlay"></div><button id="playerClose"></button>
    <div id="playerStatus"></div><div id="nowPlaying"></div><div id="serverBar"></div>
    <video id="videoPlayer"></video>`;
  const fetch = async () => ({ ok: true, json: async () => ({ results: [] }) });
  window.console.warn = () => {};
  const video = window.document.getElementById("videoPlayer");
  video.pause = () => {};
  video.load = () => {};
  video.play = () => Promise.resolve();
  video.canPlayType = (mime) => nativeHls && /application\/(?:vnd\.apple\.mpegurl|x-mpegURL)/i.test(mime)
    ? "maybe"
    : "";
  const setupPlayer = new Function(
    "window",
    "document",
    "fetch",
    "console",
    `${playerScript}\nreturn { playStream, renderServerBar, setStreams(streams) { currentStreams = streams; } };`,
  );
  const player = setupPlayer(window, window.document, fetch, window.console);
  return { window, video, player, status: window.document.getElementById("playerStatus") };
}

function fakeHls(instanceCounter) {
  return class FakeHls {
    static Events = { MANIFEST_PARSED: "manifest-parsed", ERROR: "error" };
    static isSupported() { return true; }
    constructor() { instanceCounter.count++; }
    loadSource() {}
    attachMedia() {}
    on() {}
    destroy() {}
  };
}

describe("web player compatibility and recovery", () => {
  test("uses native HLS when the platform advertises it, rather than HLS.js", () => {
    const { window, video, player } = createPlayer({ nativeHls: true });
    const counter = { count: 0 };
    window.Hls = fakeHls(counter);
    const streams = [{ url: "https://cdn.example/master.m3u8", type: "hls", providerName: "iPhone HLS" }];
    player.setStreams(streams);
    player.playStream(streams[0], 0, true);

    expect(video.src).toContain("/api/proxy?url=");
    expect(video.src).toContain(encodeURIComponent("https://cdn.example/master.m3u8"));
    expect(counter.count).toBe(0);
  });

  test("tries the next stream after a decoder error and explains the failure", () => {
    const { window, video, player, status } = createPlayer();
    const streams = [
      { url: "https://cdn.example/bad.mp4", type: "file", providerName: "Bad source" },
      { url: "https://cdn.example/good.mp4", type: "file", providerName: "Fallback source" },
    ];
    player.setStreams(streams);
    player.playStream(streams[0], 0, true);

    Object.defineProperty(video, "error", { configurable: true, value: { code: 3 } });
    video.dispatchEvent(new window.Event("error"));

    expect(video.src).toContain(encodeURIComponent("https://cdn.example/good.mp4"));
    expect(status.textContent).toContain("device could not decode this source");
    expect(status.textContent).toContain("trying another source");
  });

  test("shows the dimensions reported by the video decoder and tracks HLS rendition changes", () => {
    const { window, video, player } = createPlayer({ nativeHls: true });
    const stream = {
      url: "https://cdn.example/master.m3u8",
      type: "hls",
      providerName: "Adaptive source",
      qualityDisplay: "2160p advertised · 1080p probe-verified",
    };
    player.renderServerBar([stream]);
    player.playStream(stream, 0, true);

    Object.defineProperty(video, "videoWidth", { configurable: true, value: 1920 });
    Object.defineProperty(video, "videoHeight", { configurable: true, value: 1080 });
    video.dispatchEvent(new window.Event("loadeddata"));
    const button = window.document.querySelector(".server-btn");
    expect(button.textContent).toContain("measured 1080p (1920×1080)");
    expect(stream.measuredQuality).toBe("1080p");

    Object.defineProperty(video, "videoWidth", { configurable: true, value: 3840 });
    Object.defineProperty(video, "videoHeight", { configurable: true, value: 2160 });
    video.dispatchEvent(new window.Event("resize"));
    expect(button.textContent).toContain("measured 2160p (3840×2160)");
    expect(stream.measuredQuality).toBe("2160p");
  });

  test("does not mark a source dead when iOS blocks autoplay", async () => {
    const { video, player, status } = createPlayer();
    const stream = { url: "https://cdn.example/video.mp4", type: "file", providerName: "Mobile source" };
    const blocked = Object.assign(new Error("play requires a user gesture"), { name: "NotAllowedError" });
    video.play = () => Promise.reject(blocked);

    player.setStreams([stream]);
    player.playStream(stream, 0, true);
    await Promise.resolve();
    await Promise.resolve();

    expect(stream.dead).toBeUndefined();
    expect(status.textContent).toContain("tap play on the video");
  });
});
