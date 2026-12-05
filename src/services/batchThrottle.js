import { apiError } from './batchX.js';

export function rateLimitTiming(headers, now = Date.now(), fallbackMs = 60000) {
  const retry = headers['retry-after'];
  const retryMs = retry === undefined ? NaN : /^\d+(\.\d+)?$/.test(String(retry))
    ? Number(retry) * 1000 : Date.parse(retry) - now;
  const resetMs = Number(headers['x-rate-limit-reset']) * 1000 - now;
  const delays = [retryMs, resetMs].filter(value => Number.isFinite(value) && value > 0);
  const until = now + Math.ceil(delays.length ? Math.max(...delays) : fallbackMs);
  return { until, retryAt: new Date(until).toISOString(), retryAfterSeconds: Math.max(1, Math.ceil((until - now) / 1000)) };
}

// Only batch Followers/Following use this scheduler. Existing public routes do not.
export function createBatchThrottle({ readState, writeState, now = Date.now,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)), intervalMs = 1000 }) {
  const tails = new Map();
  const nextStart = new Map();
  const key = operation => `batch-x-throttle:v1:${operation}`;
  async function assertOpen(operation) {
    const state = await readState(key(operation));
    if (state?.until > now()) throw apiError(429, 'x_rate_limited',
      'X temporarily throttled this batch operation. Retry after the indicated time.', {
        upstreamStatus: 429, retryAt: new Date(state.until).toISOString(),
        retryAfterSeconds: Math.max(1, Math.ceil((state.until - now()) / 1000))
      });
  }
  return {
    async block(operation, timing) {
      const previous = await readState(key(operation));
      const until = Math.max(previous?.until || 0, timing.until);
      await writeState(key(operation), { until }, Math.max(1, Math.ceil((until - now()) / 1000)));
      return { until, retryAt: new Date(until).toISOString(), retryAfterSeconds: Math.max(1, Math.ceil((until - now()) / 1000)) };
    },
    run(operation, work) {
      const task = (tails.get(operation) || Promise.resolve()).then(async () => {
        await assertOpen(operation);
        const delay = (nextStart.get(operation) || 0) - now();
        if (delay > 0) await wait(delay);
        await assertOpen(operation);
        nextStart.set(operation, now() + intervalMs);
        return work();
      });
      tails.set(operation, task.then(() => undefined, () => undefined));
      return task;
    }
  };
}
