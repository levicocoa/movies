import { test } from "node:test";
import assert from "node:assert/strict";
import { selectCinesrcProviders } from "../src/cinesrc-selection.js";

const providers = [
  { id: "light", name: "Light", rank: 100 },
  { id: "nebula", name: "Nebula", rank: 90 },
  { id: "third", name: "Third", rank: 80 },
  { id: "anime", name: "Solara ☀", rank: 10 },
];

test("Solara gets the third slot without increasing extraction concurrency", () => {
  const selected = selectCinesrcProviders(providers);
  assert.deepEqual(selected.map(p => p.id), ["light", "nebula", "anime"]);
  assert.equal(providers[2].id, "third");
});

test("missing or disabled Solara preserves the ranked selection", () => {
  for (const list of [providers.slice(0, 3), [...providers.slice(0, 3), { ...providers[3], rank: -1 }]]) {
    assert.deepEqual(selectCinesrcProviders(list).map(p => p.id), ["light", "nebula", "third"]);
  }
});

test("Solara already among the leaders is not duplicated", () => {
  const selected = selectCinesrcProviders([{ ...providers[3], rank: 200 }, ...providers.slice(0, 3)]);
  assert.deepEqual(selected.map(p => p.id), ["anime", "light", "nebula"]);
});

test("empty lists and unranked Solara ids are supported", () => {
  assert.deepEqual(selectCinesrcProviders([]), []);
  assert.deepEqual(selectCinesrcProviders([{ id: "solara" }]), [{ id: "solara" }]);
});
