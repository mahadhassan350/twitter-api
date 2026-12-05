// Two changes to how search is shared out.
//
// 1. One refused account could pause search for everyone. Only 5 of 29 accounts
//    can search, and the parking floor was half of all 29, so a refused search
//    account could never be set aside; and each refusal paused all search for
//    15 minutes. Two refused accounts did that ten times in one night.
// 2. Search can be reserved for named subscribers: while one of them is
//    searching, other subscribers' searches are turned away.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';

import {
  acquireAccount,
  accountStats,
  addAccount,
  excludeAccountOperation,
  parkingHeadroom,
  recordOperationSuccess,
  resetAccountPoolForTests
} from '../src/services/accountPool.js';
import { fetchXGraphQL, resetXGraphQLProviderForTests } from '../src/services/xGraphqlProvider.js';
import businessControls, {
  normalizeRapidApiUser,
  resetSearchReservationForTests,
  searchReservation
} from '../src/api/plugins/businessControls.js';

function withEnv(settings, run) {
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(settings)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return Promise.resolve().then(run).finally(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

let fixtureId = 1000;
function fixture(key, canSearch = true) {
  // Each needs its own X user id: the pool rightly treats one id as one account.
  fixtureId += 1;
  return {
    accountKey: key, authorization: 'Bearer fixture',
    cookieString: `ct0=${key}; auth_token=${key}; twid=u%3D${fixtureId}`, csrfToken: key,
    excludedOperationNames: canSearch ? [] : ['SearchTimeline']
  };
}

// ---------------------------------------------------------------- parking floor

test('a search account can be set aside even when most of the fleet cannot search', async () => {
  resetAccountPoolForTests();
  for (let i = 1; i <= 24; i += 1) addAccount(fixture(`no-search-${i}`, false));
  for (let i = 1; i <= 5; i += 1) addAccount(fixture(`search-${i}`));
  await withEnv({ X_ACCOUNT_MIN_INTERVAL_MS: '1', X_ACCOUNT_ACQUIRE_TIMEOUT_MS: '200' }, async () => {
    // Under the old floor (half of all 29 = 15) this was false with 5 accounts.
    assert.equal(parkingHeadroom('SearchTimeline'), true, 'one of five may be set aside');
    const parked = [];
    while (parkingHeadroom('SearchTimeline')) {
      const account = await acquireAccount({ operationName: 'SearchTimeline' });
      excludeAccountOperation(account, 'SearchTimeline', 'strong');
      parked.push(account.accountKey);
    }
    assert.equal(parked.length, 2, 'at most two of five are set aside, so three always remain');
  });
  resetAccountPoolForTests();
});

test('a repeatedly refused account is set aside for longer each time', async () => {
  resetAccountPoolForTests();
  addAccount(fixture('repeat'));
  addAccount(fixture('other'));
  await withEnv({ X_ACCOUNT_MIN_INTERVAL_MS: '1', X_ACCOUNT_ACQUIRE_TIMEOUT_MS: '200' }, async () => {
    const account = await acquireAccount({ operationName: 'SearchTimeline' });
    const minutes = [];
    for (let round = 0; round < 3; round += 1) {
      account.parkedOperations = { SearchTimeline: 0 }; // the previous park has expired
      const before = Date.now();
      assert.equal(excludeAccountOperation(account, 'SearchTimeline', 'strong'), true);
      minutes.push(Math.round((account.parkedOperations.SearchTimeline - before) / 60000));
    }
    assert.deepEqual(minutes, [15, 60, 240]);
    // A weak suspicion is never escalated.
    account.parkedOperations = { SearchTimeline: 0 };
    const before = Date.now();
    excludeAccountOperation(account, 'SearchTimeline', 'weak');
    assert.equal(Math.round((account.parkedOperations.SearchTimeline - before) / 60000), 2);
  });
  resetAccountPoolForTests();
});

// --------------------------------------------- a refusal no longer pauses search

async function withSearchPool(run) {
  const directory = await mkdtemp(join(tmpdir(), 'search-refusal-'));
  const operationsPath = join(directory, 'operations.json');
  const originalDispatcher = getGlobalDispatcher();
  const agent = new MockAgent();
  agent.disableNetConnect();
  await withEnv({
    ACCOUNT_STORE_PATH: join(directory, 'absent.json'),
    OPERATION_STORE_PATH: operationsPath,
    REQUIRE_X_CURL_CAPTURE: 'false',
    X_ACCOUNT_MIN_INTERVAL_MS: '1',
    X_ACCOUNT_ACQUIRE_TIMEOUT_MS: '300',
    X_TRANSACTION_HEADER_REFRESH_ENABLED: 'false',
    X_TRANSACTION_HEADER_GENERATOR_ENABLED: 'false',
    X_OPERATION_REFRESH_TIMEOUT_MS: '200',
    SEARCH_CIRCUIT_NAMESPACE: `refusal-${Date.now()}-${Math.random()}`
  }, async () => {
    await writeFile(operationsPath, JSON.stringify({ operations: [{
      operationName: 'SearchTimeline', queryId: 'fixture-query', variables: {}, headers: {}
    }] }));
    resetAccountPoolForTests();
    resetXGraphQLProviderForTests();
    for (const key of ['search-1', 'search-2', 'search-3']) addAccount(fixture(key));
    setGlobalDispatcher(agent);
    try {
      await run(agent);
    } finally {
      setGlobalDispatcher(originalDispatcher);
      await agent.close();
      resetAccountPoolForTests();
      resetXGraphQLProviderForTests();
      await rm(directory, { recursive: true, force: true });
    }
  });
}

const searchPath = { method: 'GET', path: /\/graphql\/fixture-query\/SearchTimeline\?/ };
const emptyTimeline = { data: { search_by_raw_query: { search_timeline: { timeline: { instructions: [] } } } } };

test('a refusal another account does not share sets that account aside, not all search', async () => {
  await withSearchPool(async (agent) => {
    // Another account served a search moments ago, so search itself works.
    recordOperationSuccess({ accountKey: 'search-2' }, 'SearchTimeline');
    agent.get('https://x.com').intercept(searchPath).reply(404, '');
    agent.get('https://x.com').intercept(searchPath).reply(200, emptyTimeline);

    await assert.rejects(fetchXGraphQL('search', 'search', { q: 'first' }),
      (error) => error.code === 'upstream_operation_unavailable', 'only this request fails');
    const parked = accountStats().filter((row) => row.parkedOperations?.SearchTimeline);
    assert.equal(parked.length, 1, 'the refusing account is set aside');

    // Search is not paused: the next request reaches X on a different account.
    await fetchXGraphQL('search', 'search', { q: 'second' }).catch((error) => {
      assert.notEqual(error.code, 'search_capacity_cooldown', 'search must not be paused for everyone');
    });
    agent.assertNoPendingInterceptors();
  });
});

test('with no recent search success anywhere, a refusal still pauses search', async () => {
  await withSearchPool(async (agent) => {
    agent.get('https://x.com').intercept(searchPath).reply(404, '');
    await assert.rejects(fetchXGraphQL('search', 'search', { q: 'first' }),
      (error) => error.code === 'upstream_operation_unavailable');
    await assert.rejects(fetchXGraphQL('search', 'search', { q: 'second' }),
      (error) => error.code === 'search_capacity_cooldown',
      'when nothing proves search works, the shared pause is still the safe answer');
  });
});

// ------------------------------------------------------------- priority search

test('a priority name matches however the gateway delivers it', () => {
  const asReceived = Buffer.from('AndrejRybár', 'utf8').toString('latin1'); // "AndrejRybÃ¡r"
  assert.equal(normalizeRapidApiUser(asReceived), 'andrejrybar');
  assert.equal(normalizeRapidApiUser('AndrejRybár'), 'andrejrybar');
  assert.equal(normalizeRapidApiUser('andrejrybar'), 'andrejrybar');
  assert.notEqual(normalizeRapidApiUser('afytin'), 'andrejrybar');
});

test('without a priority setting nobody is ever turned away', async () => {
  await withEnv({ RAPIDAPI_PRIORITY_SEARCH_USERS: undefined }, () => {
    resetSearchReservationForTests();
    assert.equal(searchReservation('anyone'), 0);
  });
});

test('while the priority subscriber is searching, others are turned away, then let back in', async () => {
  await withEnv({ RAPIDAPI_PRIORITY_SEARCH_USERS: 'AndrejRybár', RAPIDAPI_PRIORITY_ACTIVE_MS: '300000' }, () => {
    resetSearchReservationForTests();
    const now = Date.now();
    assert.equal(searchReservation('someone', now), 0, 'before he searches, search is open to all');
    assert.equal(searchReservation(Buffer.from('AndrejRybár', 'utf8').toString('latin1'), now), 0, 'he is never turned away');
    assert.equal(searchReservation('someone', now + 1000), now + 300000, 'others wait until his window lapses');
    assert.equal(searchReservation('AndrejRybár', now + 120000), 0, 'each of his searches extends it');
    assert.equal(searchReservation('someone', now + 400000), now + 420000);
    assert.equal(searchReservation('someone', now + 420001), 0, 'once he stops, everyone is back');
    resetSearchReservationForTests();
  });
});

test('the reservation applies to search routes only, through the real admission layer', async () => {
  await withEnv({
    RAPIDAPI_MODE: 'true',
    RAPIDAPI_PROXY_SECRET: 'test-proxy-secret',
    RAPIDAPI_PRIORITY_SEARCH_USERS: 'AndrejRybár',
    RAPIDAPI_PRIORITY_ACTIVE_MS: '300000'
  }, async () => {
    resetSearchReservationForTests();
    const app = Fastify({ logger: false });
    try {
      await app.register(businessControls);
      app.get('/search', async () => ({ ok: true }));
      app.get('/user/info', async () => ({ ok: true }));
      const call = (url, user) => app.inject({ method: 'GET', url, headers: {
        'x-rapidapi-proxy-secret': 'test-proxy-secret',
        'x-rapidapi-user': user
      } });
      // Exactly the bytes RapidAPI delivers for his name.
      const andrej = Buffer.from('AndrejRybár', 'utf8').toString('latin1');

      assert.equal((await call('/search?q=a', 'other-customer')).statusCode, 200, 'open before he starts');
      assert.equal((await call('/search?q=b', andrej)).statusCode, 200, 'his search goes through');
      const blocked = await call('/search?q=c', 'other-customer');
      assert.equal(blocked.statusCode, 429);
      assert.equal(blocked.json().error.code, 'search_reserved');
      assert.ok(Number(blocked.headers['retry-after']) > 0, 'told when to retry');
      assert.equal((await call('/user/info?username=x', 'other-customer')).statusCode, 200,
        'other endpoints are never reserved');
    } finally {
      await app.close();
      resetSearchReservationForTests();
    }
  });
});

// Until more accounts can search, search may belong to the priority subscriber
// outright: nobody else gets it, even when he is not searching at that moment.
test('in exclusive mode others are turned away even before he has searched', async () => {
  await withEnv({ RAPIDAPI_PRIORITY_SEARCH_USERS: 'AndrejRybár', RAPIDAPI_PRIORITY_SEARCH_EXCLUSIVE: 'true' }, () => {
    resetSearchReservationForTests();
    const now = Date.now();
    assert.equal(searchReservation('someone', now), now + 3600000, 'reserved from the start, retry in an hour');
    assert.equal(searchReservation(Buffer.from('AndrejRybár', 'utf8').toString('latin1'), now), 0, 'he always gets through');
    assert.equal(searchReservation('someone', now + 10 * 3600000), now + 11 * 3600000, 'still reserved hours later');
    resetSearchReservationForTests();
  });
});

test('exclusive mode through the real admission layer: search only, him only', async () => {
  await withEnv({
    RAPIDAPI_MODE: 'true',
    RAPIDAPI_PROXY_SECRET: 'test-proxy-secret',
    RAPIDAPI_PRIORITY_SEARCH_USERS: 'andrejrybar',
    RAPIDAPI_PRIORITY_SEARCH_EXCLUSIVE: 'true'
  }, async () => {
    resetSearchReservationForTests();
    const app = Fastify({ logger: false });
    try {
      await app.register(businessControls);
      for (const route of ['/search', '/explore/search-twitter-v2', '/user/info']) app.get(route, async () => ({ ok: true }));
      const call = (url, user) => app.inject({ method: 'GET', url, headers: {
        'x-rapidapi-proxy-secret': 'test-proxy-secret', 'x-rapidapi-user': user } });
      const andrej = Buffer.from('AndrejRybár', 'utf8').toString('latin1');
      const first = await call('/search?q=a', 'other-customer');
      assert.equal(first.statusCode, 429, 'turned away without him having searched');
      assert.equal(first.json().error.code, 'search_reserved');
      assert.equal((await call('/explore/search-twitter-v2?q=a', 'other-customer')).statusCode, 429,
        'every search route is covered');
      assert.equal((await call('/search?q=b', andrej)).statusCode, 200, 'he gets through');
      assert.equal((await call('/user/info?username=x', 'other-customer')).statusCode, 200, 'other endpoints stay open');
    } finally {
      await app.close();
      resetSearchReservationForTests();
    }
  });
});
