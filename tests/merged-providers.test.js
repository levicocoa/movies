import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

// Static checks for the upstream merge: no imports needed, so this runs anywhere.
const src = (name) => readFileSync(new URL("../src/" + name, import.meta.url), "utf8");

test("remaining providers are wired up, including Videasy and VidZen", () => {
  const providers = src("providers.js");
  const ids = [...providers.matchAll(/\bid:\s*"([^"]+)"/g)].map((m) => m[1]);
  for (const id of ["vidsrc", "videasy", "vidzen", "cinesrc", "vixsrc", "vidzee", "vidrock", "twoembed", "vidnest", "hexa", "vidprime", "xpass", "vidlink"]) {
    assert.ok(ids.includes(id), `missing provider ${id}`);
  }
  assert.ok(!ids.includes("vidfast") && !ids.includes("vidup"));
  assert.ok(!ids.includes("vidspark"), "VidSpark was dropped upstream");
  assert.ok(existsSync(new URL("../src/videasy.js", import.meta.url)));
  assert.ok(existsSync(new URL("../src/vidzen.js", import.meta.url)));
  assert.ok(!existsSync(new URL("../src/vidcore.js", import.meta.url)));
  assert.ok(!existsSync(new URL("../src/vidspark.js", import.meta.url)));
});

test("fork functions survive the merge", () => {
  const providers = src("providers.js");
  assert.match(providers, /import \{ createScrapeJob \} from "\.\/scrape-job\.js"/);
  assert.match(providers, /export function startScrape\(/);
  assert.match(providers, /export async function scrapeAll\(/);
  assert.match(providers, /export \{ PROVIDERS, sortByQuality, qualityRank \}/);
  assert.match(providers, /streamUpdates: true/);
  assert.match(providers, /isAlive/);
  assert.match(providers, /fetchUpstream/);
  assert.match(providers, /export function findTs|export async function findTs/);
  assert.match(providers, /qualityRank/);
});

test("upstream proxy fixes and fork streaming routes live together", () => {
  const routes = src("routes/stream.js");
  assert.match(routes, /createStreamSearch/);
  assert.match(routes, /fast: req\.query\.fast === "1"/);
  assert.match(routes, /Cache-Control", "no-store"/);
  assert.match(routes, /\.\.\.pstreamTasks\(type\)/);
  assert.match(routes, /fetchUpstream/);
  assert.match(routes, /isImage\(chunk\)/);
  assert.match(routes, /findTs\(reader, chunk\)/);
  assert.match(routes, /proxyBase\}\/api\/proxy/);
});

test("CineSrc keeps Solara selection and early mirror updates", () => {
  const cinesrc = src("cinesrc.js");
  assert.match(cinesrc, /selectCinesrcProviders\(list\)/);
  assert.match(cinesrc, /cinesrcExtract\(type, tmdbId, season, episode, onStreams\)/);
  assert.match(cinesrc, /onStreams\(perMirror\[i\]\)/);
});
