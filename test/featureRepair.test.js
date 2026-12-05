// X answers a template whose feature set has fallen behind its schema with HTTP
// 400 and "The following features cannot be null: ...". The query-ID refresh
// never touched feature sets, so that used to need a person. These tests pin the
// self-repair: read the names out of X's own complaint, fill them, retry once.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';
import { fetchXGraphQL, resetXGraphQLProviderForTests } from '../src/services/xGraphqlProvider.js';
import { addAccount, resetAccountPoolForTests } from '../src/services/accountPool.js';
import { missingFeatureNames, withMissingFeatures, X_FEATURE_DEFAULTS }
  from '../src/services/xFeatureDefaults.js';

const OPERATION = 'JobSearchQueryScreenJobsQuery';

test('feature names are read out of X\'s complaint', () => {
  const body = JSON.stringify({ errors: [{
    message: 'The following features cannot be null: rweb_sports_post_context_enabled, x_elections_post_context_enabled'
  }] });
  assert.deepEqual(missingFeatureNames(body),
    ['rweb_sports_post_context_enabled', 'x_elections_post_context_enabled']);
  assert.deepEqual(missingFeatureNames('some unrelated error'), []);
  assert.deepEqual(missingFeatureNames(''), []);
});

test('missing features are filled from observed browser values', () => {
  const name = Object.keys(X_FEATURE_DEFAULTS)[0];
  const repaired = withMissingFeatures({ existing: true }, [name]);
  assert.equal(repaired.existing, true, 'existing switches are untouched');
  assert.equal(repaired[name], X_FEATURE_DEFAULTS[name], 'observed value is used');
  // A switch nobody has observed is still supplied, just not turned on.
  assert.equal(withMissingFeatures({}, ['totally_unknown_switch']).totally_unknown_switch, false);
  // Nothing to add means nothing to retry.
  assert.equal(withMissingFeatures({ a: true }, ['a']), null);
  assert.equal(withMissingFeatures({}, []), null);
});

test('a 400 naming missing features repairs the template and retries once', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'feature-repair-'));
  const operationsPath = join(directory, 'operations.json');
  const settings = {
    ACCOUNT_STORE_PATH: join(directory, 'absent.json'),
    OPERATION_STORE_PATH: operationsPath,
    REQUIRE_X_CURL_CAPTURE: 'false',
    X_GRAPHQL_ATTEMPTS: '1',
    X_ACCOUNT_MIN_INTERVAL_MS: '1',
    X_TRANSACTION_HEADER_REFRESH_ENABLED: 'false'
  };
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  const originalDispatcher = getGlobalDispatcher();
  Object.assign(process.env, settings);
  await writeFile(operationsPath, JSON.stringify({ operations: [
    { operationName: OPERATION, queryId: 'stored-query', variables: {}, features: { old_switch: true }, headers: {} }
  ] }));
  resetAccountPoolForTests();
  resetXGraphQLProviderForTests();
  addAccount({
    accountKey: 'fixture',
    authorization: 'Bearer fixture',
    cookieString: 'ct0=fixture; auth_token=fixture',
    csrfToken: 'fixture'
  });
  const agent = new MockAgent();
  agent.disableNetConnect();
  setGlobalDispatcher(agent);
  const pool = agent.get('https://x.com');
  // First attempt: the stored feature set is short one switch.
  pool.intercept({
    method: 'GET',
    path: path => path.startsWith(`/i/api/graphql/stored-query/${OPERATION}`)
      && !path.includes('rweb_sports_post_context_enabled')
  }).reply(400, { errors: [{ message: 'The following features cannot be null: rweb_sports_post_context_enabled' }] });
  // The retry must carry it.
  pool.intercept({
    method: 'GET',
    path: path => path.startsWith(`/i/api/graphql/stored-query/${OPERATION}`)
      && path.includes('rweb_sports_post_context_enabled')
  }).reply(200, { data: { job_search: { items: [] } } });
  try {
    const result = await fetchXGraphQL('jobs', 'search', { q: 'fixture' });
    assert.ok(result, 'the repaired request is served instead of failing');
    assert.equal(agent.pendingInterceptors().length, 0, 'both attempts were made');
    const stored = JSON.parse(await readFile(operationsPath, 'utf8')).operations
      .find(operation => operation.operationName === OPERATION);
    assert.equal(stored.queryId, 'stored-query', 'a feature problem never churns the query ID');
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
});
