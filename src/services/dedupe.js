const inFlight = new Map();

export async function dedupe(key, fn) {
  const result = await dedupeWithStatus(key, fn);
  return result.value;
}

export async function dedupeWithStatus(key, fn) {
  if (inFlight.has(key)) {
    return {
      value: await inFlight.get(key),
      deduped: true
    };
  }

  const promise = fn().finally(() => {
    inFlight.delete(key);
  });

  inFlight.set(key, promise);
  return {
    value: await promise,
    deduped: false
  };
}
