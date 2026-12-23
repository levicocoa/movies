function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

// A search has two consumers: playback needs the first checked stream, while
// source selection and the cache keep collecting the remaining alternatives.
export function createScrapeJob({
  tasks,
  args,
  validate,
  sort = (streams) => streams,
  providerTimeout = 15000,
  hardDeadline = 18000,
  graceAfterFirst = 6000,
}) {
  const slots = tasks.map(() => []);
  const first = deferred();
  const ready = deferred();
  const done = deferred();
  let complete = false;
  let graceTimer;
  let hardTimer;
  let foundFirst = false;
  const acceptedUrls = tasks.map(() => new Set());
  const snapshot = () => sort(slots.flatMap((streams) => streams.filter(Boolean)));

  const finish = () => {
    if (complete) return;
    complete = true;
    clearTimeout(hardTimer);
    clearTimeout(graceTimer);
    const streams = snapshot();
    first.resolve(streams);
    ready.resolve(streams);
    done.resolve(streams);
  };

  const onLive = () => {
    if (foundFirst) return;
    foundFirst = true;
    first.resolve(snapshot());
    graceTimer = setTimeout(() => ready.resolve(snapshot()), graceAfterFirst);
  };

  const addStreams = async (index, streams, isActive) => {
    if (!Array.isArray(streams) || !isActive() || complete) return;
    await Promise.all(streams.map(async (stream) => {
      const url = stream?.url;
      if (!url || acceptedUrls[index].has(url)) return;
      try {
        const live = await validate(stream);
        if (!live || !isActive() || complete || acceptedUrls[index].has(url)) return;
        acceptedUrls[index].add(url);
        slots[index].push(stream);
        onLive();
      } catch {}
    }));
  };

  const pending = tasks.map(async (provider, index) => {
    let active = true;
    let timer;
    const isActive = () => active;
    const work = Promise.resolve()
      .then(() => provider.extract(
        ...args,
        ...(provider.streamUpdates ? [(streams) => addStreams(index, streams, isActive)] : []),
      ))
      .then((streams) => addStreams(index, streams, isActive))
      .catch(() => {});
    await Promise.race([
      work,
      done.promise,
      new Promise((resolve) => {
        timer = setTimeout(resolve, provider.timeout ?? providerTimeout);
      }),
    ]);
    active = false;
    clearTimeout(timer);
  });

  hardTimer = setTimeout(finish, hardDeadline);
  Promise.all(pending).then(finish);
  return {
    first: first.promise,
    ready: ready.promise,
    done: done.promise,
    snapshot,
    get complete() { return complete; },
  };
}
