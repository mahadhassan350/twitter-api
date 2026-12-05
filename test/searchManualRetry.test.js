import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';

import { accountStats, addAccount, resetAccountPoolForTests } from '../src/services/accountPool.js';
import { fetchXGraphQL, resetXGraphQLProviderForTests } from '../src/services/xGraphqlProvider.js';

test('a new customer request may use the next account after a single-account quota failure', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'search-manual-retry-'));
  const operationsPath = join(directory, 'operations.json');
  const settings = {
    ACCOUNT_STORE_PATH: join(directory, 'absent.json'), OPERATION_STORE_PATH: operationsPath,
    REQUIRE_X_CURL_CAPTURE: 'false', X_ACCOUNT_MIN_INTERVAL_MS: '1',
    SEARCH_CIRCUIT_NAMESPACE: `manual-retry-${Date.now()}-${Math.random()}`
  };
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  const originalDispatcher = getGlobalDispatcher();
  const agent = new MockAgent();
  agent.disableNetConnect();
  try {
    Object.assign(process.env, settings);
    await writeFile(operationsPath, JSON.stringify({ operations: [] }));
    resetAccountPoolForTests();
    resetXGraphQLProviderForTests();
    for (const slot of [1, 2]) addAccount({
      accountKey: `manual-retry-${slot}`, authorization: 'Bearer fixture',
      cookieString: `ct0=fixture-${slot}; auth_token=fixture-${slot}`, csrfToken: `fixture-${slot}`
    });
    setGlobalDispatcher(agent);
    const pool = agent.get('https://x.com');
    pool.intercept({ method: 'GET', path: /\/search\/typeahead\.json\?/ }).reply(429, {}, { headers: {
      'x-rate-limit-limit': '50', 'x-rate-limit-remaining': '0',
      'x-rate-limit-reset': String(Math.ceil(Date.now() / 1000) + 60)
    } });
    pool.intercept({ method: 'GET', path: /\/search\/typeahead\.json\?/ }).reply(200, {
      users: [{ id_str: '1', screen_name: 'fixture', name: 'Fixture' }],
      topics: [], lists: [], events: [], hashtags: [], cashtags: []
    });

    await assert.rejects(fetchXGraphQL('search', 'autocomplete', { q: 'fixture' }), error =>
      error.code === 'search_attempt_rate_limited' && error.statusCode === 503);
    const second = await fetchXGraphQL('search', 'autocomplete', { q: 'fixture' });
    assert.equal(second.items[0].username, 'fixture');
    assert.deepEqual(accountStats().map(item => item.requestCount), [1, 1]);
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
