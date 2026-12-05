// X answers an invalid x-client-transaction-id with an empty-bodied 404, which
// looks exactly like a retired query ID. These tests pin the ordering that kept
// /search down for three weeks: rebuild the transaction generator and retry
// first, and only then consider the query ID.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';
import { fetchXGraphQL, resetXGraphQLProviderForTests } from '../src/services/xGraphqlProvider.js';
import { addAccount, resetAccountPoolForTests } from '../src/services/accountPool.js';
import { resetTransactionHeaderPoolForTests } from '../src/browser/transactionHeaderPool.js';
import { pushCacheList } from '../src/services/cache.js';

const OPERATION = 'JobSearchQueryScreenJobsQuery';

async function withProvider(run, overrides = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'txn-retry-'));
  const operationsPath = join(directory, 'operations.json');
  const settings = {
    ACCOUNT_STORE_PATH: join(directory, 'absent.json'),
    OPERATION_STORE_PATH: operationsPath,
    REQUIRE_X_CURL_CAPTURE: 'false',
    X_GRAPHQL_ATTEMPTS: '1',
    X_ACCOUNT_MIN_INTERVAL_MS: '1',
    X_OPERATION_REFRESH_TTL_MS: '0',
    // Make this operation one that carries a transaction header, and take the
    // header from the queue so the test needs none of X's real crypto.
    X_TRANSACTION_HEADER_REFRESH_ENABLED: 'true',
    X_TRANSACTION_HEADER_OPERATIONS: OPERATION,
    X_TRANSACTION_HEADER_GENERATOR_ENABLED: 'false',
    X_TRANSACTION_HEADER_PREFETCH_ENABLED: 'false',
    ...overrides
  };
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  const originalDispatcher = getGlobalDispatcher();
  Object.assign(process.env, settings);
  await writeFile(operationsPath, JSON.stringify({ operations: [
    { operationName: OPERATION, queryId: 'stored-query', variables: {}, headers: {} }
  ] }));
  resetAccountPoolForTests();
  resetXGraphQLProviderForTests();
  resetTransactionHeaderPoolForTests();
  addAccount({
    accountKey: 'fixture-account',
    authorization: 'Bearer fixture',
    cookieString: 'ct0=fixture; auth_token=fixture',
    csrfToken: 'fixture'
  });
  // Enough queued headers that every attempt in these tests can take one.
  for (let n = 0; n < 4; n += 1) {
    await pushCacheList(`transaction-headers:${OPERATION}`, { 'x-client-transaction-id': `queued-${n}` }, 600);
  }
  const agent = new MockAgent();
  agent.disableNetConnect();
  setGlobalDispatcher(agent);
  agent.get('https://x.com').intercept({ method: 'GET', path: '/home' }).reply(200,
    '<script src="https://abs.twimg.com/responsive-web/client-web/main.abc123.js"></script>',
    { headers: { 'content-type': 'text/html' } }).persist();
  agent.get('https://abs.twimg.com')
    .intercept({ method: 'GET', path: '/responsive-web/client-web/main.abc123.js' })
    .reply(200, `queryId:"bundle-query",operationName:"${OPERATION}"`,
      { headers: { 'content-type': 'text/javascript' } }).persist();
  try {
    await run(agent);
    return JSON.parse(await readFile(operationsPath, 'utf8')).operations
      .find(operation => operation.operationName === OPERATION);
  } finally {
    setGlobalDispatcher(originalDispatcher);
    await agent.close();
    resetAccountPoolForTests();
    resetXGraphQLProviderForTests();
    resetTransactionHeaderPoolForTests();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await unlink(operationsPath);
    await rmdir(directory);
  }
}

function graphql(agent, queryId, status, body) {
  return agent.get('https://x.com').intercept({
    method: 'GET',
    path: path => path.startsWith(`/i/api/graphql/${queryId}/${OPERATION}`)
  }).reply(status, body);
}

test('a 404 retries the same query ID with a rebuilt transaction header', async () => {
  const stored = await withProvider(async (agent) => {
    graphql(agent, 'stored-query', 404, '');
    graphql(agent, 'stored-query', 200, { data: { job_search: { items: [] } } });
    const result = await fetchXGraphQL('jobs', 'search', { q: 'fixture' });
    assert.ok(result, 'the retry serves the request instead of failing it');
  });
  assert.equal(stored.queryId, 'stored-query',
    'a transaction-header 404 must not churn the stored query ID');
  assert.ok(stored.verifiedAt, 'the retry that returned data marks the template verified');
});

test('the query ID refresh still runs when the header retry also fails', async () => {
  const stored = await withProvider(async (agent) => {
    graphql(agent, 'stored-query', 404, '');
    graphql(agent, 'stored-query', 404, '');
    graphql(agent, 'bundle-query', 200, { data: { job_search: { items: [] } } });
    await fetchXGraphQL('jobs', 'search', { q: 'fixture' }).catch(() => null);
  });
  assert.equal(stored.queryId, 'bundle-query',
    'a genuinely retired query ID is still recovered after the header retry');
});

test('an operation X newly gates behind a header learns the requirement', async () => {
  const stored = await withProvider(async (agent) => {
    // First attempt carries no header, because the operation is not on any
    // configured or hardcoded list — exactly the state /user/followers was in.
    graphql(agent, 'stored-query', 404, '');
    graphql(agent, 'stored-query', 200, { data: { job_search: { items: [] } } });
    const result = await fetchXGraphQL('jobs', 'search', { q: 'fixture' });
    assert.ok(result, 'the forced-header retry serves the request');
  }, {
    X_TRANSACTION_HEADER_OPERATIONS: 'SomeOtherOperation',
    // Universal attach off, so this operation genuinely starts without a
    // header and the ladder has to discover the requirement.
    X_TRANSACTION_HEADER_ALL_OPERATIONS: 'false'
  });
  assert.equal(stored.queryId, 'stored-query', 'the query ID was never the problem');
  assert.equal(stored.requiresTransactionHeaders, true,
    'the requirement is persisted so the next request carries a header from the start');
});

// Protected search (domain "search") is capped at one upstream attempt and used
// to be thrown out of the catch before any recovery could run. That is the exact
// path that kept /search returning 503 for three weeks, and it had no coverage.
test('protected search works through its 404 recovery instead of failing at once', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'txn-search-'));
  const operationsPath = join(directory, 'operations.json');
  const settings = {
    ACCOUNT_STORE_PATH: join(directory, 'absent.json'),
    OPERATION_STORE_PATH: operationsPath,
    REQUIRE_X_CURL_CAPTURE: 'false',
    X_ACCOUNT_MIN_INTERVAL_MS: '1',
    X_OPERATION_REFRESH_TTL_MS: '0',
    X_TRANSACTION_HEADER_REFRESH_ENABLED: 'true',
    X_TRANSACTION_HEADER_OPERATIONS: 'SearchTimeline',
    X_TRANSACTION_HEADER_GENERATOR_ENABLED: 'false',
    X_TRANSACTION_HEADER_PREFETCH_ENABLED: 'false',
    SEARCH_OPERATION_COOLDOWN_MS: '1'
  };
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  const originalDispatcher = getGlobalDispatcher();
  Object.assign(process.env, settings);
  await writeFile(operationsPath, JSON.stringify({ operations: [
    { operationName: 'SearchTimeline', queryId: 'stored-query', variables: {}, headers: {} }
  ] }));
  resetAccountPoolForTests();
  resetXGraphQLProviderForTests();
  resetTransactionHeaderPoolForTests();
  addAccount({
    accountKey: 'search-account',
    authorization: 'Bearer fixture',
    cookieString: 'ct0=fixture; auth_token=fixture',
    csrfToken: 'fixture'
  });
  for (let n = 0; n < 4; n += 1) {
    await pushCacheList('transaction-headers:SearchTimeline', { 'x-client-transaction-id': `queued-${n}` }, 600);
  }
  const agent = new MockAgent();
  agent.disableNetConnect();
  setGlobalDispatcher(agent);
  agent.get('https://x.com').intercept({ method: 'GET', path: '/home' }).reply(200,
    '<script src="https://abs.twimg.com/responsive-web/client-web/main.abc123.js"></script>',
    { headers: { 'content-type': 'text/html' } }).persist();
  agent.get('https://abs.twimg.com')
    .intercept({ method: 'GET', path: '/responsive-web/client-web/main.abc123.js' })
    .reply(200, 'queryId:"bundle-query",operationName:"SearchTimeline"',
      { headers: { 'content-type': 'text/javascript' } }).persist();
  // Stored ID fails twice (once plain, once with a rebuilt header), then the
  // refreshed ID is tried. All three must be consumed.
  for (const queryId of ['stored-query', 'stored-query', 'bundle-query']) {
    agent.get('https://x.com').intercept({
      method: 'GET',
      path: path => path.startsWith(`/i/api/graphql/${queryId}/SearchTimeline`)
    }).reply(404, '');
  }
  try {
    await assert.rejects(fetchXGraphQL('search', 'search', { q: 'fixture', rawQuery: 'fixture' }));
    const pending = agent.pendingInterceptors()
      .filter(item => item.path?.toString?.().includes?.('graphql') || false);
    assert.equal(pending.length, 0,
      'protected search must spend its 404 recovery attempts, not bail on the first failure');
    const stored = JSON.parse(await readFile(operationsPath, 'utf8')).operations
      .find(operation => operation.operationName === 'SearchTimeline');
    assert.equal(stored.queryId, 'stored-query', 'nothing unverified replaces the stored query ID');
  } finally {
    setGlobalDispatcher(originalDispatcher);
    await agent.close();
    resetAccountPoolForTests();
    resetXGraphQLProviderForTests();
    resetTransactionHeaderPoolForTests();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await unlink(operationsPath);
    await rmdir(directory);
  }
});

// A signed-in browser sends x-client-transaction-id on every GraphQL request
// (all 21 operations in reports/browser-templates-2026-11-29.json), so the API
// does too. The interceptor below only matches when the header is present, so
// this fails if the request goes out without one.
test('every operation carries a transaction header, not just the configured ones', async () => {
  const stored = await withProvider(async (agent) => {
    agent.get('https://x.com').intercept({
      method: 'GET',
      path: path => path.startsWith(`/i/api/graphql/stored-query/${OPERATION}`),
      headers: { 'x-client-transaction-id': /.+/ }
    }).reply(200, { data: { job_search: { items: [] } } });
    const result = await fetchXGraphQL('jobs', 'search', { q: 'fixture' });
    assert.ok(result, 'the first attempt already carries a header, so no 404 round trip is needed');
  }, { X_TRANSACTION_HEADER_OPERATIONS: 'SomeOtherOperation' });
  assert.equal(stored.queryId, 'stored-query');
});

test('a 404 everywhere leaves the stored query ID untouched', async () => {
  const stored = await withProvider(async (agent) => {
    graphql(agent, 'stored-query', 404, '');
    graphql(agent, 'stored-query', 404, '');
    graphql(agent, 'bundle-query', 404, '');
    await assert.rejects(fetchXGraphQL('jobs', 'search', { q: 'fixture' }));
  });
  assert.equal(stored.queryId, 'stored-query');
  assert.equal(stored.verifiedAt, undefined);
});
