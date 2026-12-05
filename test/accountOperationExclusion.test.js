// X refuses an operation for a restricted account with the same empty-bodied
// 404 it uses for a retired query ID. When the template has already served
// verified data and other accounts are available, the account is the restricted
// part — park it for that operation instead of declaring the endpoint dead.
// A pool where every account was search-restricted is what held /search at 503.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';
import { fetchXGraphQL, resetXGraphQLProviderForTests } from '../src/services/xGraphqlProvider.js';
import { addAccount, accountStats, resetAccountPoolForTests } from '../src/services/accountPool.js';
import { resetRecoveryBreakerForTests } from '../src/services/xGraphqlProvider.js';

const OPERATION = 'JobSearchQueryScreenJobsQuery';

async function withPool(accountKeys, run) {
  const directory = await mkdtemp(join(tmpdir(), 'acct-exclusion-'));
  const operationsPath = join(directory, 'operations.json');
  const settings = {
    ACCOUNT_STORE_PATH: join(directory, 'absent.json'),
    OPERATION_STORE_PATH: operationsPath,
    REQUIRE_X_CURL_CAPTURE: 'false',
    X_GRAPHQL_ATTEMPTS: '1',
    X_ACCOUNT_MIN_INTERVAL_MS: '1',
    X_ACCOUNT_ACQUIRE_TIMEOUT_MS: '200',
    X_OPERATION_REFRESH_TTL_MS: '0',
    // Keep transaction headers out of this test: the 404 must fall through to
    // the account question.
    X_TRANSACTION_HEADER_REFRESH_ENABLED: 'false'
  };
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  const originalDispatcher = getGlobalDispatcher();
  Object.assign(process.env, settings);
  // verifiedAt set: this template has already proven itself against X.
  await writeFile(operationsPath, JSON.stringify({ operations: [
    {
      operationName: OPERATION, queryId: 'stored-query', variables: {}, headers: {},
      verifiedAt: '2026-11-28T00:00:00.000Z'
    }
  ] }));
  resetAccountPoolForTests();
  resetXGraphQLProviderForTests();
  resetRecoveryBreakerForTests();
  for (const key of accountKeys) {
    addAccount({
      accountKey: key,
      authorization: 'Bearer fixture',
      cookieString: `ct0=${key}; auth_token=${key}; twid=u%3D${key.length}${key}`,
      csrfToken: key
    });
  }
  const agent = new MockAgent();
  agent.disableNetConnect();
  setGlobalDispatcher(agent);
  agent.get('https://x.com').intercept({ method: 'GET', path: '/home' }).reply(200,
    '<script src="https://abs.twimg.com/responsive-web/client-web/main.abc123.js"></script>',
    { headers: { 'content-type': 'text/html' } }).persist();
  // The bundle agrees with the stored query ID, so the refresh finds nothing to
  // change and the 404 has to be explained some other way.
  agent.get('https://abs.twimg.com')
    .intercept({ method: 'GET', path: '/responsive-web/client-web/main.abc123.js' })
    .reply(200, `queryId:"stored-query",operationName:"${OPERATION}"`,
      { headers: { 'content-type': 'text/javascript' } }).persist();
  try {
    return await run(agent);
  } finally {
    setGlobalDispatcher(originalDispatcher);
    await agent.close();
    resetAccountPoolForTests();
    resetXGraphQLProviderForTests();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await unlink(operationsPath);
    await rmdir(directory);
  }
}

function graphql(agent, status, body) {
  return agent.get('https://x.com').intercept({
    method: 'GET',
    path: path => path.startsWith(`/i/api/graphql/stored-query/${OPERATION}`)
  }).reply(status, body);
}

test('an account is parked only once another serves the same request', async () => {
  await withPool(['alpha', 'beta', 'gamma', 'delta'], async (agent) => {
    graphql(agent, 404, '');
    graphql(agent, 200, { data: { job_search: { items: [] } } });
    const result = await fetchXGraphQL('jobs', 'search', { q: 'fixture' });
    assert.ok(result, 'the request is served by an account that can do the operation');
    const excluded = accountStats().filter(row => Object.hasOwn(row.parkedOperations || {}, OPERATION));
    assert.equal(excluded.length, 1, 'exactly the account that refused this request is parked');
  });
});

// Both production parking cascades were this shape: every account failed, so
// every account looked restricted. If nobody can serve the request, the request
// or the resource is at fault and no account may be blamed for it.
test('nobody is parked when the request fails on every account', async () => {
  await withPool(['alpha', 'beta', 'gamma', 'delta'], async (agent) => {
    for (let n = 0; n < 8; n += 1) graphql(agent, 404, '');
    await assert.rejects(fetchXGraphQL('jobs', 'search', { q: 'fixture' }));
    await assert.rejects(fetchXGraphQL('jobs', 'search', { q: 'fixture' }));
    assert.deepEqual(accountStats().filter(row => Object.hasOwn(row.parkedOperations || {}, OPERATION)), [],
      'a failure everybody shares is never the fault of one account');
  });
});

// Whatever the evidence seems to say, a floor of the pool stays eligible.
test('parking stops before it can empty the pool', async () => {
  await withPool(['alpha', 'beta'], async (agent) => {
    for (let round = 0; round < 3; round += 1) {
      graphql(agent, 404, '');
      graphql(agent, 200, { data: { job_search: { items: [] } } });
      await fetchXGraphQL('jobs', 'search', { q: `fixture-${round}` }).catch(() => null);
    }
    const excluded = accountStats().filter(row => Object.hasOwn(row.parkedOperations || {}, OPERATION));
    assert.ok(excluded.length <= 1,
      `at most half of a two-account pool may be parked, saw ${excluded.length}`);
  });
});

test('the last eligible account is never parked', async () => {
  await withPool(['solo'], async (agent) => {
    graphql(agent, 404, '');
    await assert.rejects(fetchXGraphQL('jobs', 'search', { q: 'fixture' }));
    const [stats] = accountStats();
    assert.deepEqual(stats.excludedOperationNames, [],
      'parking the only account would take the endpoint down just as surely');
  });
});
