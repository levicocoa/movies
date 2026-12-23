// Share work only while it is running; completed results belong in the cache.
export function shareInFlight(pending, key, load) {
  if (pending.has(key)) return pending.get(key);
  const task = Promise.resolve().then(load).finally(() => pending.delete(key));
  pending.set(key, task);
  return task;
}
