import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';

import { addAccount, resetAccountPoolForTests } from '../src/services/accountPool.js';
import { fetchXGraphQL, resetXGraphQLProviderForTests } from '../src/services/xGraphqlProvider.js';

test('a rejected search makes one upstream attempt and opens a shared cooldown', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'search-circuit-integration-'));
  const operationsPath = join(directory, 'operations.json');
  const settings = {
    ACCOUNT_STORE_PATH: join(directory, 'absent.json'),
    OPERATION_STORE_PATH: operationsPath,
    REQUIRE_X_CURL_CAPTURE: 'false',
    X_GRAPHQL_ATTEMPTS: '3',
    X_ACCOUNT_MIN_INTERVAL_MS: '1',
    X_TRANSACTION_HEADER_REFRESH_ENABLED: 'false',
    X_TRANSACTION_HEADER_GENERATOR_ENABLED: 'false',
    SEARCH_CIRCUIT_NAMESPACE: `integration-${Date.now()}-${Math.random()}`
  };
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  const originalDispatcher = getGlobalDispatcher();
  const agent = new MockAgent();
  agent.disableNetConnect();
  try {
    Object.assign(process.env, settings);
    await writeFile(operationsPath, JSON.stringify({ operations: [{
      operationName: 'SearchTimeline', queryId: 'fixture-query', variables: {}, headers: {}
    }] }));
    resetAccountPoolForTests();
    resetXGraphQLProviderForTests();
    for (const slot of [1, 2, 3]) addAccount({
      accountKey: `search-${slot}`, authorization: 'Bearer fixture',
      cookieString: `ct0=fixture-${slot}; auth_token=fixture-${slot}`, csrfToken: `fixture-${slot}`
    });
    setGlobalDispatcher(agent);
    agent.get('https://x.com').intercept({ method: 'GET', path: /\/graphql\/fixture-query\/SearchTimeline\?/ })
      .reply(404, { error: 'fixture rejection' });

    await assert.rejects(fetchXGraphQL('search', 'search', { q: 'fixture' }), error =>
      error.statusCode === 503 && error.code === 'upstream_operation_unavailable');
    await assert.rejects(fetchXGraphQL('search', 'search', { q: 'fixture again' }), error =>
      error.statusCode === 503 && error.code === 'search_capacity_cooldown'
        && Number.isFinite(Date.parse(error.retryAt)));
    agent.assertNoPendingInterceptors();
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
