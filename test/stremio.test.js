import { describe, expect, test } from "bun:test";
import { parseStremioId } from "../src/stremio.js";

describe("parseStremioId", () => {
  test("accepts movie IMDb IDs", () => {
    expect(parseStremioId("movie", "tt1234567")).toMatchObject({
      kind: "movie",
      imdbId: "tt1234567",
      tmdbId: null,
    });
  });

  test("parses IMDb series episode IDs", () => {
    expect(parseStremioId("series", "tt7654321:2:9")).toMatchObject({
      kind: "tv",
      imdbId: "tt7654321",
      season: 2,
      episode: 9,
    });
  });

  test("accepts TMDB series episode IDs", () => {
    expect(parseStremioId("series", "tmdb:42:1:3")).toMatchObject({
      kind: "tv",
      imdbId: null,
      tmdbId: "42",
      season: 1,
      episode: 3,
    });
  });

  test("rejects unsupported types and malformed IDs", () => {
    expect(parseStremioId("movie", "tt1234567:1:2")).toBeNull();
    expect(parseStremioId("series", "tt1234567")).toBeNull();
    expect(parseStremioId("channel", "tt1234567")).toBeNull();
    expect(parseStremioId("movie", "https://example.com/video.m3u8")).toBeNull();
  });
});
