import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (name) => readFileSync(new URL("../src/" + name, import.meta.url), "utf8");

test("real playlist width and height beat advertised quality", () => {
  const providers = src("providers.js");
  assert.match(providers, /export function playlistSize\(text\)/);
  assert.match(providers, /RESOLUTION=\(\\d\+\)x\(\\d\+\)\/gi/);
  assert.match(providers, /function qualityRank\(s\) \{\s*if \(s\.height > 0\) return \+s\.height;/);
  assert.match(providers, /text\.includes\("#EXT-X-STREAM-INF"\)/);
  assert.match(providers, /stream\.quality = `\$\{height\}p`/);
});

test("highest real quality is ranked first, preferred servers break ties", () => {
  const providers = src("providers.js");
  assert.match(
    providers,
    /const qb = qualityRank\(b\) - qualityRank\(a\);\s*if \(qb\) return qb;\s*const p = serverPreference\(a\) - serverPreference\(b\);/,
  );
  const pref = providers.slice(providers.indexOf("const SERVER_PREFERENCE"), providers.indexOf("function sortByQuality"));
  const markers = ["/^vidnest\\s*beta\\b/i", "/^cinesrc\\s*(light|nebula)\\b/i", "/^vidfast\\b/i", "/^videasy\\b/i"];
  let last = -1;
  for (const marker of markers) {
    const at = pref.indexOf(marker);
    assert.ok(at > last, `missing/out-of-order preference ${marker}`);
    last = at;
  }
});