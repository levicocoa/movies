import { createHash } from "node:crypto";

// Separate caches per provider. Eviction drops our reference only, so active
// requests can still finish compiling and instantiate their own module.
export function createWasmLoader({ timeout = 6000, ...fetchOptions }, max = 8) {
  const cache = new Map();

  async function compile(url, inline) {
    if (!url) return WebAssembly.compile(Buffer.from(inline, "base64"));
    const response = await fetch(url, { ...fetchOptions, signal: AbortSignal.timeout(timeout) });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("wasm " + response.status);
    }
    return WebAssembly.compile(await response.arrayBuffer());
  }

  return function load({ wasm_url: url, wasm, w }) {
    if (!url && !wasm) return null;
    const key = url
      ? JSON.stringify([url, w ?? null])
      : createHash("sha256").update(wasm).digest("hex");
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }
    const pending = compile(url, wasm);
    cache.set(key, pending);
    if (cache.size > max) cache.delete(cache.keys().next().value);
    pending.catch(() => {
      if (cache.get(key) === pending) cache.delete(key);
    });
    return pending;
  };
}
