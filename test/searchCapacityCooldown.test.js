// A priority customer searched at ~40/min, used the fleet's 15-minute search
// allowance in about five minutes, and then got 12+ minutes of 503
// search_capacity_cooldown. Three things combined: the pool reported no reset
// time when accounts were at their per-account limit, so the search circuit fell
// back to a blind 15-minute pause; that pause was a 503 (an outage) rather than
// a 429 (slow down); and the retry time was only sent on 503s.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';

import { acquireAccount, addAccount, resetAccountPoolForTests } from '../src/services/accountPool.js';
import { assertSearchCircuitClosed, openSearchCircuit } from '../src/services/searchCircuit.js';
import { buildServer } from '../src/api/server.js';
import { resetXGraphQLProviderForTests } from '../src/services/xGraphqlProvider.js';

async function withEnv(settings, run) {
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(settings)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try { return await run(); } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

let fixtureId = 5000;
function fixture(key) {
  fixtureId += 1;
  return { accountKey: key, authorization: 'Bearer fixture',
    cookieString: `ct0=${key}; auth_token=${key}; twid=u%3D${fixtureId}`, csrfToken: key };
}

test('an allowance used up says exactly when an account frees, not nothing', async () => {
  await withEnv({ X_ACCOUNT_SEARCH_LIMIT: '1', X_ACCOUNT_MIN_INTERVAL_MS: '1',
    X_ACCOUNT_INTERVAL_JITTER_MS: '0', X_ACCOUNT_ACQUIRE_TIMEOUT_MS: '50' }, async () => {
    resetAccountPoolForTests();
    addAccount(fixture('one'));
    addAccount(fixture('two'));
    const started = Date.now();
    await acquireAccount({ operationName: 'SearchTimeline' });
    await new Promise((r) => setTimeout(r, 3));
    await acquireAccount({ operationName: 'SearchTimeline' });
    await assert.rejects(acquireAccount({ operationName: 'SearchTimeline' }), (error) => {
      assert.equal(error.code, 'account_pool_exhausted');
      assert.ok(Number.isFinite(error.rateLimitResetAt), 'a reset time is reported');
      const minutes = (error.rateLimitResetAt - started) / 60000;
      assert.ok(minutes > 14.9 && minutes <= 15.1, `reset is when the first account's window ends (${minutes} min)`);
      return true;
    });
    resetAccountPoolForTests();
  });
});

test('a capacity pause is a 429 that lasts only until capacity returns', async () => {
  await withEnv({ SEARCH_CIRCUIT_NAMESPACE: `cooldown-${Date.now()}-${Math.random()}` }, async () => {
    const resetAt = Date.now() + 30000;
    await openSearchCircuit({ code: 'account_pool_exhausted', rateLimitResetAt: resetAt });
    await assert.rejects(assertSearchCircuitClosed(), (error) => {
      assert.equal(error.statusCode, 429, 'capacity used up is "slow down", not an outage');
      assert.equal(error.code, 'search_capacity_cooldown');
      assert.equal(error.rateLimitResetAt, resetAt, 'it lasts until capacity returns, not 15 minutes');
      return true;
    });
  });
});

test('X refusing search is still reported as an outage', async () => {
  await withEnv({ SEARCH_CIRCUIT_NAMESPACE: `refusal-${Date.now()}-${Math.random()}` }, async () => {
    await openSearchCircuit({ statusCode: 404, upstreamStatus: 404 });
    await assert.rejects(assertSearchCircuitClosed(), (error) => error.statusCode === 503);
  });
});

test('the client is told when to retry on a 429, through the real server', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'search-cooldown-'));
  const operations = join(dir, 'operations.json');
  const dispatcher = getGlobalDispatcher();
  const agent = new MockAgent();
  agent.disableNetConnect();
  let app;
  await withEnv({
    UPSTREAM_PROVIDER: 'x_graphql', NODE_ENV: 'production', READ_THROUGH_CACHE_ENABLED: 'false', LOG_ENABLED: 'false',
    ACCOUNT_STORE_PATH: join(dir, 'absent.json'), OPERATION_STORE_PATH: operations, REQUIRE_X_CURL_CAPTURE: 'false',
    SEARCH_CIRCUIT_NAMESPACE: `server-${Date.now()}-${Math.random()}`
  }, async () => {
    try {
      setGlobalDispatcher(agent);
      resetAccountPoolForTests();
      resetXGraphQLProviderForTests();
      addAccount(fixture('server'));
      await writeFile(operations, JSON.stringify({ operations: [
        { operationName: 'SearchTimeline', queryId: 'fixture', variables: {}, headers: {} }
      ] }));
      await openSearchCircuit({ code: 'account_pool_exhausted', rateLimitResetAt: Date.now() + 45000 });
      app = buildServer();
      const response = await app.inject({ method: 'GET', url: '/search?q=anything' });
      assert.equal(response.statusCode, 429);
      assert.equal(response.json().error.code, 'search_capacity_cooldown');
      const retryAfter = Number(response.headers['retry-after']);
      assert.ok(retryAfter > 0 && retryAfter <= 45, `Retry-After is sent and short (${retryAfter}s)`);
      assert.ok(response.json().error.retry_at, 'and the exact retry time is in the body');
    } finally {
      if (app) await app.close();
      setGlobalDispatcher(dispatcher);
      await agent.close();
      resetAccountPoolForTests();
      resetXGraphQLProviderForTests();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
