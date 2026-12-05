import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';
import { fetchXGraphQL, resetXGraphQLProviderForTests } from '../src/services/xGraphqlProvider.js';
import { addAccount, accountStats, resetAccountPoolForTests } from '../src/services/accountPool.js';

test('upstream denials terminate each request without using a second account', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'upstream-denial-'));
  const operationsPath = join(directory, 'operations.json');
  const settings = {
    ACCOUNT_STORE_PATH: join(directory, 'absent.json'),
    OPERATION_STORE_PATH: operationsPath,
    REQUIRE_X_CURL_CAPTURE: 'false',
    X_GRAPHQL_ATTEMPTS: '3',
    X_ACCOUNT_MIN_INTERVAL_MS: '1',
    X_TRANSACTION_HEADER_REFRESH_ENABLED: 'false',
    X_USERS_BY_IDS_ENABLED: 'true'
  };
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  const originalDispatcher = getGlobalDispatcher();
  let agent;

  try {
    Object.assign(process.env, settings);
    await writeFile(operationsPath, JSON.stringify({ operations: [
      { operationName: 'JobSearchQueryScreenJobsQuery', queryId: 'fixture-query', variables: {}, headers: {} },
      { operationName: 'UserByRestId', queryId: 'fixture-query', variables: {}, headers: {} },
      { operationName: 'UserByScreenName', queryId: 'fixture-query', variables: {}, headers: {} }
    ] }));

    const scenarios = [
      { name: 'graphql', domain: 'jobs', endpoint: 'search', params: { q: 'fixture' }, operation: 'JobSearchQueryScreenJobsQuery', path: /\/graphql\/fixture-query\/JobSearchQueryScreenJobsQuery\?/ },
      // by_ids resolves ids to handles over REST first, because X refuses the
      // GraphQL by-id operations outright; that lookup is the call a denial
      // must terminate on.
      { name: 'batch', domain: 'user', endpoint: 'by_ids', params: { user_ids: ['123'] }, operation: 'user:id_lookup', origin: 'https://api.x.com', path: /\/1\.1\/friendships\/lookup\.json\?/ },
      { name: 'rest', domain: 'search', endpoint: 'autocomplete', params: { q: 'fixture' }, operation: 'SearchTypeahead', path: /\/search\/typeahead\.json\?/ }
    ];

    for (const scenario of scenarios) {
      for (const status of [401, 403, 429]) {
        process.env.SEARCH_CIRCUIT_NAMESPACE = `denial-${scenario.name}-${status}-${Date.now()}-${Math.random()}`;
        resetAccountPoolForTests();
        resetXGraphQLProviderForTests();
        for (const slot of [1, 2]) {
          addAccount({
            accountKey: `fixture-${scenario.name}-${status}-${slot}`,
            authorization: 'Bearer fixture',
            cookieString: 'ct0=fixture; auth_token=fixture',
            csrfToken: 'fixture'
          });
        }
        agent = new MockAgent();
        agent.disableNetConnect();
        setGlobalDispatcher(agent);
        const resetSeconds = Math.ceil(Date.now() / 1000) + 60;
        agent.get(scenario.origin || 'https://x.com').intercept({ method: 'GET', path: scenario.path })
          .reply(status, { error: 'fixture denial' }, { headers: {
            'x-rate-limit-limit': '50',
            'x-rate-limit-remaining': status === 429 ? '0' : '49',
            'x-rate-limit-reset': String(resetSeconds)
          } });

        await assert.rejects(
          fetchXGraphQL(scenario.domain, scenario.endpoint, scenario.params),
          error => error.statusCode === 503
            && error.upstreamStatus === status
            && error.code === (scenario.name === 'rest'
              ? (status === 429 ? 'search_attempt_rate_limited' : 'search_attempt_rejected')
              : (status === 429 ? 'upstream_rate_limited' : 'upstream_operation_blocked'))
        );
        const accounts = accountStats();
        assert.equal(accounts.reduce((total, account) => total + account.requestCount, 0), 1);
        assert.equal(accounts.filter(account => account.requestCount === 0).length, 1);
        if (status === 429) {
          const used = accounts.find(account => account.requestCount === 1);
          assert.ok(used.operationCooldowns[scenario.operation] >= resetSeconds * 1000);
        }
        agent.assertNoPendingInterceptors();
        await agent.close();
        agent = null;
      }
    }
  } finally {
    setGlobalDispatcher(originalDispatcher);
    if (agent) await agent.close();
    resetAccountPoolForTests();
    resetXGraphQLProviderForTests();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    delete process.env.SEARCH_CIRCUIT_NAMESPACE;
    await unlink(operationsPath);
    await rmdir(directory);
  }
});
