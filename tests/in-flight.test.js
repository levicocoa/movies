import { test } from "node:test";
import assert from "node:assert/strict";
import { shareInFlight } from "../src/in-flight.js";

test("simultaneous requests for a title share one scrape", async () => {
  const pending = new Map();
  let calls = 0;
  let finish;
  const load = () => { calls++; return new Promise(resolve => { finish = resolve; }); };
  const first = shareInFlight(pending, "tv:1:1:1", load);
  const second = shareInFlight(pending, "tv:1:1:1", load);
  assert.equal(first, second);
  await Promise.resolve();
  finish(["stream"]);
  assert.deepEqual(await second, ["stream"]);
  assert.equal(calls, 1);
  assert.equal(pending.size, 0);
});

test("different episodes run independently", async () => {
  const pending = new Map();
  const first = shareInFlight(pending, "tv:1:1:1", () => 1);
  const second = shareInFlight(pending, "tv:1:1:2", () => 2);
  assert.deepEqual(await Promise.all([first, second]), [1, 2]);
});

test("failed scrapes are removed so a retry can succeed", async () => {
  const pending = new Map();
  await assert.rejects(shareInFlight(pending, "movie:1", () => { throw new Error("offline"); }), /offline/);
  assert.equal(pending.size, 0);
  assert.equal(await shareInFlight(pending, "movie:1", () => "stream"), "stream");
});
