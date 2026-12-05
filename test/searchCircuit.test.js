import assert from 'node:assert/strict';
import test from 'node:test';

import {
  assertSearchCircuitClosed,
  circuitUntil,
  openSearchCircuit,
  withSearchPermit
} from '../src/services/searchCircuit.js';

test('search circuit honors an advertised reset after the whole pool is exhausted', async () => {
  process.env.SEARCH_CIRCUIT_NAMESPACE = `quota-${Date.now()}-${Math.random()}`;
  const resetAt = Date.now() + 60_000;
  await openSearchCircuit({ code: 'account_pool_exhausted', rateLimitResetAt: resetAt });
  // Capacity used up is reported as 429 ("slow down, retry at this time"), not
  // 503: as an outage it read to a customer like a 12-minute failure.
  await assert.rejects(assertSearchCircuitClosed(), error =>
    error.statusCode === 429 && error.code === 'search_capacity_cooldown'
      && Date.parse(error.retryAt) === resetAt && error.publicMessage === true);
  delete process.env.SEARCH_CIRCUIT_NAMESPACE;
});

test('search concurrency gate rejects overlap without running a second action', async () => {
  let release;
  let calls = 0;
  const first = withSearchPermit(async () => {
    calls += 1;
    await new Promise(resolve => { release = resolve; });
  });
  await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(withSearchPermit(async () => { calls += 1; }), error =>
    error.statusCode === 503 && error.code === 'search_capacity_busy' && error.publicMessage === true);
  assert.equal(calls, 1);
  release();
  await first;
});

test('search circuit classifies operation rejection and timeout cooldowns', () => {
  const now = Date.now();
  assert.equal(circuitUntil({ statusCode: 404 }, now), now + 15 * 60 * 1000);
  assert.equal(circuitUntil({ code: 'UND_ERR_HEADERS_TIMEOUT' }, now), null);
  assert.equal(circuitUntil({ statusCode: 429, rateLimitResetAt: now + 60_000 }, now), null);
  assert.equal(circuitUntil({ statusCode: 401 }, now), null);
  assert.equal(circuitUntil({ statusCode: 200 }, now), null);
});
