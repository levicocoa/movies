import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as flush } from "node:timers/promises";
import { createScrapeJob } from "../src/scrape-job.js";

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

const stream = (id) => ({ url: `https://media.test/${id}.mp4`, id });

test("first playback waits for validation but not the slower provider", async () => {
  const checked = deferred();
  const slow = deferred();
  let firstReady = false;
  const args = ["tv", "324502", "1", "1"];
  const job = createScrapeJob({
    args,
    tasks: [
      { extract: (...received) => { assert.deepEqual(received, args); return [stream("fast")]; } },
      { extract: () => slow.promise },
    ],
    validate: (source) => source.id === "fast" ? checked.promise : true,
  });
  job.first.then(() => { firstReady = true; });
  await flush();
  assert.equal(firstReady, false);
  checked.resolve(true);
  assert.deepEqual((await job.first).map((s) => s.id), ["fast"]);
  assert.equal(job.complete, false);
  slow.resolve([stream("alternative")]);
  assert.deepEqual((await job.done).map((s) => s.id), ["fast", "alternative"]);
  assert.equal(job.complete, true);
});

test("a provider can publish a validated server before extraction finishes", async () => {
  const finish = deferred();
  const candidate = stream("cinesrc-light");
  const callbackJob = createScrapeJob({
    args: [],
    tasks: [{ streamUpdates: true, extract: (...args) => {
      const publish = args.at(-1);
      publish([candidate]);
      return finish.promise;
    } }],
    validate: async () => true,
    graceAfterFirst: 5,
  });
  assert.deepEqual((await callbackJob.first).map((source) => source.id), ["cinesrc-light"]);
  assert.equal(callbackJob.complete, false);
  finish.resolve([candidate]);
  assert.deepEqual((await callbackJob.done).map((source) => source.id), ["cinesrc-light"]);
});

test("legacy ready still collects alternatives through the grace window", async () => {
  const slow = deferred();
  const job = createScrapeJob({
    args: [],
    tasks: [
      { extract: () => [stream("fast")] },
      { extract: () => slow.promise },
    ],
    validate: async () => true,
    graceAfterFirst: 5,
  });
  assert.deepEqual((await job.ready).map((s) => s.id), ["fast"]);
  assert.equal(job.complete, false);
  slow.resolve([stream("slow")]);
  assert.equal((await job.done).length, 2);
});

test("invalid results and failed providers never become playable streams", async () => {
  const job = createScrapeJob({
    args: [],
    tasks: [
      { extract: () => { throw new Error("provider unavailable"); } },
      { extract: () => [stream("dead"), stream("throws"), stream("live")] },
      { extract: () => null },
    ],
    validate: async (source) => {
      if (source.id === "throws") throw new Error("network error");
      return source.id === "live";
    },
  });
  assert.deepEqual((await job.done).map((s) => s.id), ["live"]);
  assert.deepEqual((await job.first).map((s) => s.id), ["live"]);
});

test("a timed-out provider cannot append results to a completed job", async () => {
  const late = deferred();
  let checks = 0;
  const job = createScrapeJob({
    args: [],
    tasks: [{ extract: () => late.promise, timeout: 5 }],
    validate: () => { checks++; return true; },
  });
  assert.deepEqual(await job.done, []);
  late.resolve([stream("late")]);
  await flush();
  assert.deepEqual(job.snapshot(), []);
  assert.equal(checks, 0);
});

test("hard deadline fences slow validations and releases empty first requests", async () => {
  const checked = deferred();
  const job = createScrapeJob({
    args: [],
    tasks: [{ extract: () => [stream("late")] }],
    validate: () => checked.promise,
    hardDeadline: 5,
  });
  assert.deepEqual(await job.first, []);
  assert.equal(job.complete, true);
  checked.resolve(true);
  await flush();
  assert.deepEqual(job.snapshot(), []);
  assert.deepEqual(await job.ready, []);
});

test("an empty task list completes immediately", async () => {
  const job = createScrapeJob({ tasks: [], args: [], validate: () => true });
  assert.deepEqual(await job.done, []);
  assert.equal(job.complete, true);
});

test("hard deadline also releases the timers of a provider that never answers", async () => {
  const job = createScrapeJob({
    args: [],
    tasks: [{ extract: () => new Promise(() => {}) }],
    validate: () => true,
    providerTimeout: 10000,
    hardDeadline: 5,
  });
  assert.deepEqual(await job.done, []);
  assert.equal(job.complete, true);
});

test("final results retain the caller's quality ordering", async () => {
  const job = createScrapeJob({
    args: [],
    tasks: [{ extract: () => [{ ...stream("low"), height: 360 }, { ...stream("high"), height: 1080 }] }],
    validate: () => true,
    sort: (sources) => [...sources].sort((a, b) => b.height - a.height),
  });
  assert.deepEqual((await job.done).map((s) => s.id), ["high", "low"]);
});
