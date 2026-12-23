import { test } from "node:test";
import assert from "node:assert/strict";
import { createScrapeJob } from "../src/scrape-job.js";
import { createStreamSearch } from "../src/stream-search.js";

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function fixture(options = {}) {
  let starts = 0;
  const jobs = [];
  const search = createStreamSearch({
    start: (...args) => {
      starts++;
      const slow = deferred();
      const job = createScrapeJob({
        args,
        tasks: [
          { extract: () => [{ url: "fast", args }] },
          { extract: () => slow.promise },
        ],
        validate: () => true,
      });
      jobs.push({ job, finish: (streams = [{ url: "alternative" }]) => slow.resolve(streams) });
      return job;
    },
    ...options,
  });
  return { search, jobs, starts: () => starts };
}

test("first response starts playback while polls share the live search and collect alternatives", async () => {
  const f = fixture();
  const first = f.search("tv", "1", "1", "1", { fast: true });
  const concurrent = f.search("tv", "1", "1", "1", { fast: true });
  assert.equal(f.starts(), 1);
  assert.deepEqual((await first).streams.map((s) => s.url), ["fast"]);
  assert.equal((await concurrent).complete, false);
  assert.equal((await f.search("tv", "1", "1", "1", { fast: true })).complete, false);
  assert.equal(f.starts(), 1);
  f.jobs[0].finish();
  await f.jobs[0].job.done;
  const final = await f.search("tv", "1", "1", "1", { fast: true });
  assert.equal(final.complete, true);
  assert.deepEqual(final.streams.map((s) => s.url), ["fast", "alternative"]);
  assert.equal(f.starts(), 1);
});

test("fast searches can return an empty partial result without waiting for extraction", async () => {
  const f = fixture();
  const first = await f.search("movie", "2", undefined, undefined, { fast: true, waitForFirst: false });
  assert.deepEqual(first, { streams: [], complete: false });
  assert.equal(f.starts(), 1);
  f.jobs[0].finish();
  await f.jobs[0].job.done;
  const later = await f.search("movie", "2", undefined, undefined, { fast: true, waitForFirst: false });
  assert.deepEqual(later.streams.map((source) => source.url), ["fast", "alternative"]);
  assert.equal(later.complete, true);
});

test("refresh bypasses completed cache, while simultaneous refreshes reuse work", async () => {
  const f = fixture();
  await f.search("movie", "1", undefined, undefined, { fast: true });
  f.jobs[0].finish();
  await f.jobs[0].job.done;
  await f.search("movie", "1", undefined, undefined, { fast: true });
  assert.equal(f.starts(), 1);
  const fresh = f.search("movie", "1", undefined, undefined, { fast: true, refresh: true });
  const alsoFresh = f.search("movie", "1", undefined, undefined, { fast: true, refresh: true });
  assert.equal(f.starts(), 2);
  assert.equal((await fresh).complete, false);
  assert.equal((await alsoFresh).complete, false);
  f.jobs[1].finish();
  await f.jobs[1].job.done;
});

test("cache expiry starts a new job", async () => {
  let time = 0;
  const f = fixture({ now: () => time, ttl: 100 });
  await f.search("movie", "1", undefined, undefined, { fast: true });
  f.jobs[0].finish();
  await f.jobs[0].job.done;
  time = 99;
  await f.search("movie", "1", undefined, undefined, { fast: true });
  assert.equal(f.starts(), 1);
  time = 100;
  await f.search("movie", "1", undefined, undefined, { fast: true });
  assert.equal(f.starts(), 2);
  f.jobs[1].finish();
  await f.jobs[1].job.done;
});

test("brief negative caching avoids repeat empty scrapes without hiding future streams", async () => {
  let starts = 0;
  let time = 0;
  const search = createStreamSearch({
    now: () => time,
    emptyTtl: 10,
    start: () => {
      starts++;
      return createScrapeJob({ tasks: [], args: [], validate: () => true });
    },
  });
  assert.deepEqual(await search("movie", "1", undefined, undefined, { fast: true }), { streams: [], complete: true });
  time = 9;
  await search("movie", "1", undefined, undefined, { fast: true });
  assert.equal(starts, 1);
  time = 10;
  await search("movie", "1", undefined, undefined, { fast: true });
  assert.equal(starts, 2);
});

test("cache stays bounded and episode keys remain independent", async () => {
  const f = fixture({ max: 1 });
  await f.search("tv", "1", "1", "1", { fast: true });
  f.jobs[0].finish();
  await f.jobs[0].job.done;
  await f.search("tv", "1", "1", "2", { fast: true });
  assert.equal(f.starts(), 2);
  f.jobs[1].finish();
  await f.jobs[1].job.done;
  await f.search("tv", "1", "1", "1", { fast: true });
  assert.equal(f.starts(), 3);
  f.jobs[2].finish();
  await f.jobs[2].job.done;
});

test("legacy callers still await a fuller search rather than the first stream", async () => {
  const f = fixture();
  let ready = false;
  const result = f.search("movie", "1").then((value) => { ready = true; return value; });
  await f.jobs[0].job.first;
  assert.equal(ready, false);
  f.jobs[0].finish();
  assert.equal((await result).streams.length, 2);
});
