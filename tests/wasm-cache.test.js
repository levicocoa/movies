import { test } from "node:test";
import assert from "node:assert/strict";
import { createWasmLoader } from "../src/wasm-cache.js";

// Valid empty module with a custom section, varying only its final byte.
const fixture = (id) => ({ wasm: Buffer.from([0,97,115,109,1,0,0,0,0,51,0,...Array(49).fill(0),id]).toString("base64") });

test("inline modules share work without a version and distinguish identical prefixes", async () => {
  const load = createWasmLoader({});
  const calls = Array.from({ length: 100 }, () => load(fixture(1)));
  assert.equal(new Set(calls).size, 1);
  const mod = await calls[0];
  assert.ok(mod instanceof WebAssembly.Module);
  assert.notEqual(await load(fixture(2)), mod);
  assert.equal(await load(fixture(1)), mod);
});

test("eight recent entries survive churn, and eviction leaves active callers intact", async () => {
  const load = createWasmLoader({});
  const calls = Array.from({ length: 8 }, (_, i) => load(fixture(i)));
  assert.equal(load(fixture(0)), calls[0]);
  await load(fixture(8));
  await Promise.all(calls);
  assert.equal(load(fixture(0)), calls[0]);
  assert.notEqual(load(fixture(1)), calls[1]);
});

test("URL requests coalesce, retry after failure, and reload on version change", async () => {
  const original = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = async () => ++attempts === 1 ? new Response(null, { status: 503 })
    : new Response(Buffer.from(fixture(1).wasm, "base64"));
  try {
    const load = createWasmLoader({});
    const src = { wasm_url: "https://example.invalid/a.wasm", w: 1 };
    await assert.rejects(load(src), /503/);
    const pending = load(src);
    assert.equal(load(src), pending);
    await pending;
    await load({ ...src, w: 2 });
    assert.equal(attempts, 3);
  } finally {
    globalThis.fetch = original;
  }
});
