// Reuse both completed searches and searches still collecting alternatives.
// Keeping the job alive after its first response avoids restarting slow work
// when the client polls for more servers.
export function createStreamSearch({
  start,
  ttl = 20 * 60 * 1000,
  emptyTtl = 10000,
  max = 200,
  now = Date.now,
}) {
  const cache = new Map();
  const pending = new Map();

  return async function search(type, tmdbId, season, episode, { fast = false, refresh = false, waitForFirst = true } = {}) {
    const key = [type, tmdbId, season, episode].join(":");
    let job = pending.get(key);
    if (!job) {
      const hit = cache.get(key);
      if (!refresh && hit && now() - hit.at < (hit.streams.length ? ttl : emptyTtl)) {
        return { streams: hit.streams, complete: true };
      }

      job = start(type, tmdbId, season, episode);
      pending.set(key, job);
      job.done.then((streams) => {
        if (pending.get(key) !== job) return;
        pending.delete(key);
        cache.delete(key);
        cache.set(key, { at: now(), streams });
        if (cache.size > max) cache.delete(cache.keys().next().value);
      }, () => {
        if (pending.get(key) === job) pending.delete(key);
      });
    }

    if (fast) {
      if (waitForFirst && !job.snapshot().length && !job.complete) await job.first;
    } else {
      await job.ready;
    }
    return { streams: job.snapshot(), complete: job.complete };
  };
}
