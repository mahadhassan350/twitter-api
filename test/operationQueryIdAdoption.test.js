import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';
import { fetchXGraphQL, resetXGraphQLProviderForTests } from '../src/services/xGraphqlProvider.js';
import { addAccount, resetAccountPoolForTests } from '../src/services/accountPool.js';

const OPERATION = 'JobSearchQueryScreenJobsQuery';
const BUNDLE = 'https://abs.twimg.com/responsive-web/client-web/main.abc123.js';

async function withProvider(run) {
  const directory = await mkdtemp(join(tmpdir(), 'queryid-adoption-'));
  const operationsPath = join(directory, 'operations.json');
  const settings = {
    ACCOUNT_STORE_PATH: join(directory, 'absent.json'),
    OPERATION_STORE_PATH: operationsPath,
    REQUIRE_X_CURL_CAPTURE: 'false',
    X_GRAPHQL_ATTEMPTS: '2',
    X_ACCOUNT_MIN_INTERVAL_MS: '1',
    X_TRANSACTION_HEADER_REFRESH_ENABLED: 'false',
    X_OPERATION_REFRESH_TTL_MS: '0'
  };
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  const originalDispatcher = getGlobalDispatcher();
  Object.assign(process.env, settings);
  await writeFile(operationsPath, JSON.stringify({ operations: [
    { operationName: OPERATION, queryId: 'old-query', variables: {}, headers: {} }
  ] }));
  resetAccountPoolForTests();
  resetXGraphQLProviderForTests();
  addAccount({
    accountKey: 'fixture-account',
    authorization: 'Bearer fixture',
    cookieString: 'ct0=fixture; auth_token=fixture',
    csrfToken: 'fixture'
  });
  const agent = new MockAgent();
  agent.disableNetConnect();
  setGlobalDispatcher(agent);
  agent.get('https://x.com').intercept({ method: 'GET', path: '/home' })
    .reply(200, '<script src="https://abs.twimg.com/responsive-web/client-web/main.abc123.js"></script>',
      { headers: { 'content-type': 'text/html' } });
  agent.get('https://abs.twimg.com').intercept({ method: 'GET', path: '/responsive-web/client-web/main.abc123.js' })
    .reply(200, `queryId:"new-query",operationName:"${OPERATION}"`, { headers: { 'content-type': 'text/javascript' } });
  try {
    await run(agent);
    return JSON.parse(await readFile(operationsPath, 'utf8')).operations
      .find(operation => operation.operationName === OPERATION);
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

test('a 404 adopts the refreshed query ID once the retry returns verified data', async () => {
  const stored = await withProvider(async (agent) => {
    agent.get('https://x.com').intercept({ method: 'GET', path: path => path.startsWith(`/i/api/graphql/old-query/${OPERATION}`) })
      .reply(404, { errors: [{ code: 0, message: 'not found' }] });
    agent.get('https://x.com').intercept({ method: 'GET', path: path => path.startsWith(`/i/api/graphql/new-query/${OPERATION}`) })
      .reply(200, { data: { job_search: { items: [] } } });
    await fetchXGraphQL('jobs', 'search', { q: 'fixture' }).catch(() => null);
  });
  assert.equal(stored.queryId, 'new-query');
  assert.ok(stored.verifiedAt, 'the adopted template records when it was verified');
});

test('a refreshed query ID that also fails never replaces the stored one', async () => {
  const stored = await withProvider(async (agent) => {
    agent.get('https://x.com').intercept({ method: 'GET', path: path => path.startsWith(`/i/api/graphql/old-query/${OPERATION}`) })
      .reply(404, { errors: [{ code: 0, message: 'not found' }] });
    agent.get('https://x.com').intercept({ method: 'GET', path: path => path.startsWith(`/i/api/graphql/new-query/${OPERATION}`) })
      .reply(404, { errors: [{ code: 0, message: 'not found' }] });
    await assert.rejects(fetchXGraphQL('jobs', 'search', { q: 'fixture' }));
  });
  assert.equal(stored.queryId, 'old-query');
  assert.equal(stored.verifiedAt, undefined);
});

test('a verified template is not displaced by an unverified bundle query ID', async () => {
  const stored = await withProvider(async (agent) => {
    agent.get('https://x.com').intercept({ method: 'GET', path: path => path.startsWith(`/i/api/graphql/old-query/${OPERATION}`) })
      .reply(200, { data: { job_search: { items: [] } } }).times(2);
    await fetchXGraphQL('jobs', 'search', { q: 'fixture' }).catch(() => null);
    await fetchXGraphQL('jobs', 'search', { q: 'fixture' }).catch(() => null);
  });
  assert.equal(stored.queryId, 'old-query');
  assert.ok(stored.verifiedAt, 'a working template is marked verified so later bundle IDs cannot displace it');
});
