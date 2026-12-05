// X refuses a *restricted* account differently from a suspended one. A
// suspended account gets an empty-bodied 404. A restricted account gets HTTP
// 200, a body that still carries a data object, and a ProductDisabled error
// naming the gate it tripped:
//
//   InvalidArgument: ProductDisabled: Closed gate stopped execution of the
//   pipeline (LatestTab)
//
// Both mean the same thing: this account may not run this operation. Only the
// 404 was ever read that way. The 200 became upstream_graphql_error, which the
// provider treats as a decoding failure and refuses to retry — so a single
// restricted account answered every request that happened to pick it with an
// error, while accounts that could have served it sat idle. One account in the
// live fleet was in exactly this state.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, writeFile, unlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';
import {
  fetchXGraphQL,
  resetRecoveryBreakerForTests,
  resetXGraphQLProviderForTests
} from '../src/services/xGraphqlProvider.js';
import { addAccount, accountStats, resetAccountPoolForTests } from '../src/services/accountPool.js';

const OPERATION = 'JobSearchQueryScreenJobsQuery';
const GATED = {
  errors: [{
    message: 'InvalidArgument: ProductDisabled: Closed gate stopped execution of the pipeline (LatestTab)'
  }],
  data: { job_search: {} }
};

async function withPool(accountKeys, run) {
  const directory = await mkdtemp(join(tmpdir(), 'acct-gated-'));
  const operationsPath = join(directory, 'operations.json');
  const settings = {
    ACCOUNT_STORE_PATH: join(directory, 'absent.json'),
    OPERATION_STORE_PATH: operationsPath,
    REQUIRE_X_CURL_CAPTURE: 'false',
    X_GRAPHQL_ATTEMPTS: '1',
    X_ACCOUNT_MIN_INTERVAL_MS: '1',
    X_ACCOUNT_ACQUIRE_TIMEOUT_MS: '200',
    X_OPERATION_REFRESH_TTL_MS: '0',
    X_TRANSACTION_HEADER_REFRESH_ENABLED: 'false'
  };
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  const originalDispatcher = getGlobalDispatcher();
  Object.assign(process.env, settings);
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
    await unlink(operationsPath).catch(() => null);
    await rm(directory, { recursive: true, force: true });
  }
}

function graphql(agent, status, body) {
  return agent.get('https://x.com').intercept({
    method: 'GET',
    path: path => path.startsWith(`/i/api/graphql/stored-query/${OPERATION}`)
  }).reply(status, body);
}

function gatedAccounts() {
  return accountStats().filter(row => Object.hasOwn(row.parkedOperations || {}, OPERATION));
}

test('a gated account is withdrawn and the request is served by another', async () => {
  await withPool(['alpha', 'beta', 'gamma', 'delta'], async (agent) => {
    graphql(agent, 200, GATED);
    graphql(agent, 200, { data: { job_search: { items: [] } } });
    const result = await fetchXGraphQL('jobs', 'search', { q: 'fixture' });
    assert.ok(result, 'the request is served rather than failed');
    assert.equal(gatedAccounts().length, 1, 'only the gated account is withdrawn');
  });
});

// The customer must never be told "no results" because the account picked for
// their request was not allowed to run the operation. An empty success is the
// one outcome worse than an error here, because nothing upstream looks wrong.
test('a gate is never reported to the customer as an empty result', async () => {
  await withPool(['alpha', 'beta'], async (agent) => {
    for (let n = 0; n < 6; n += 1) graphql(agent, 200, GATED);
    await assert.rejects(fetchXGraphQL('jobs', 'search', { q: 'fixture' }),
      (error) => error.code === 'upstream_account_operation_gated',
      'a request nobody may serve fails, and says why');
  });
});

// If X ever gates an operation fleet-wide, the response must not be to withdraw
// every account from it. Two parking cascades in production had that shape.
test('a fleet-wide gate cannot empty the pool', async () => {
  await withPool(['alpha', 'beta'], async (agent) => {
    for (let round = 0; round < 4; round += 1) {
      for (let n = 0; n < 4; n += 1) graphql(agent, 200, GATED);
      await fetchXGraphQL('jobs', 'search', { q: `fixture-${round}` }).catch(() => null);
    }
    assert.ok(gatedAccounts().length <= 1,
      `at most half of a two-account pool may be withdrawn, saw ${gatedAccounts().length}`);
  });
});
