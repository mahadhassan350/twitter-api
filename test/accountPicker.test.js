// How the pool chooses an account for an operation.
//
// It used to share one rotating position across every request type and take the
// first free account after it. Accounts unable to run an operation still moved
// the position, so an account placed after a long run of them caught most of
// that operation's traffic. In production slot 16 sat after fourteen accounts
// that cannot search, took the most searches and batch lookups, and was gated
// by X. See reports/account-gating-16-vs-19-2026-11-30.md.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  acquireAccount,
  addAccount,
  excludeAccountOperation,
  recordAccountRateLimit,
  resetAccountPoolForTests
} from '../src/services/accountPool.js';
import { capacityRule } from '../src/api/plugins/businessControls.js';

const SETTINGS = {
  ACCOUNT_STORE_PATH: 'test-fixtures-absent-store.json',
  X_ACCOUNT_MIN_INTERVAL_MS: '1',
  X_ACCOUNT_INTERVAL_JITTER_MS: '0',
  X_ACCOUNT_ACQUIRE_TIMEOUT_MS: '60',
  X_ACCOUNT_SEARCH_LIMIT: undefined,
  X_ACCOUNT_OPERATION_LIMITS: undefined,
  RAPIDAPI_SEARCH_SAFE_LIMIT: undefined,
  RAPIDAPI_ROUTE_CAPACITY_JSON: undefined
};

async function withLayout(searchSlots, total, run, env = {}) {
  const previous = Object.fromEntries(Object.keys({ ...SETTINGS, ...env }).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries({ ...SETTINGS, ...env })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  resetAccountPoolForTests();
  // Production's shape: slot 1 protected but barred from search, the rest of
  // the non-search slots standard and barred from search.
  for (let slot = 1; slot <= total; slot += 1) {
    const search = searchSlots.includes(slot);
    addAccount({
      accountKey: 'slot' + slot,
      authorization: 'Bearer fixture',
      cookieString: `ct0=c${slot}; auth_token=a${slot}; twid=u%3D${slot}`,
      csrfToken: 'c' + slot,
      protectionTier: search || slot === 1 ? 'protected' : 'standard',
      excludedOperationNames: search ? [] : ['SearchTimeline', 'UsersByScreenNames']
    });
  }
  try {
    await run();
  } finally {
    resetAccountPoolForTests();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 2));
const slotOf = (account) => Number(account.accountKey.slice(4));

test('ordinary traffic between searches cannot steer search onto one account', async () => {
  await withLayout([16, 19, 22], 22, async () => {
    // Three ordinary requests between searches: under the old picker this exact
    // rhythm gave slot 19 no searches at all.
    const counts = {};
    for (let i = 0; i < 90; i += 1) {
      for (let k = 0; k < 3; k += 1) {
        await acquireAccount({ operationName: 'UserOriginalsTimeline' });
        await pause();
      }
      const account = await acquireAccount({ operationName: 'SearchTimeline' });
      counts[slotOf(account)] = (counts[slotOf(account)] || 0) + 1;
      await pause();
    }
    assert.deepEqual(counts, { 16: 30, 19: 30, 22: 30 }, 'each search-capable account gets an equal share');
  }, { X_ACCOUNT_SEARCH_LIMIT: '0' });
});

test('no account goes past its per-account search limit', async () => {
  await withLayout([16, 19], 22, async () => {
    const counts = {};
    for (let i = 0; i < 4; i += 1) {
      const account = await acquireAccount({ operationName: 'SearchTimeline' });
      counts[slotOf(account)] = (counts[slotOf(account)] || 0) + 1;
      await pause();
    }
    assert.deepEqual(counts, { 16: 2, 19: 2 });
    await assert.rejects(acquireAccount({ operationName: 'SearchTimeline' }),
      (error) => error.code === 'account_pool_exhausted',
      'once every account is at its limit, the request is refused rather than overloading one');
    // Other operations are not affected by the search limit.
    assert.ok(await acquireAccount({ operationName: 'UserOriginalsTimeline' }));
  }, { X_ACCOUNT_SEARCH_LIMIT: '2' });
});

test('setting the search limit to 0 turns it off', async () => {
  await withLayout([16], 22, async () => {
    for (let i = 0; i < 25; i += 1) {
      assert.equal(slotOf(await acquireAccount({ operationName: 'SearchTimeline' })), 16);
      await pause();
    }
  }, { X_ACCOUNT_SEARCH_LIMIT: '0' });
});

test('with equal local use, the account X says has more left is preferred', async () => {
  await withLayout([16, 19], 22, async () => {
    const first = await acquireAccount({ operationName: 'SearchTimeline' });
    await pause();
    const second = await acquireAccount({ operationName: 'SearchTimeline' });
    const now = Date.now();
    const headers = (remaining) => ({
      'x-rate-limit-limit': '50', 'x-rate-limit-remaining': String(remaining),
      'x-rate-limit-reset': String(Math.floor((now + 900000) / 1000)), date: new Date(now).toUTCString()
    });
    // Both used once here, but X reports the second one far more used.
    recordAccountRateLimit(first, 'SearchTimeline', headers(45));
    recordAccountRateLimit(second, 'SearchTimeline', headers(10));
    await pause();
    const next = await acquireAccount({ operationName: 'SearchTimeline' });
    assert.equal(next.accountKey, first.accountKey);
  }, { X_ACCOUNT_SEARCH_LIMIT: '0' });
});

test('the search cap shrinks when an account drops out of search', async () => {
  await withLayout([16, 19, 22], 22, async () => {
    assert.equal(capacityRule('/search').limit, 45, '15 per account x 3 healthy accounts');
    assert.equal(capacityRule('/post/quotes')?.limit, undefined, 'routes outside the search group are untouched');
    const gated = await acquireAccount({ operationName: 'SearchTimeline' });
    excludeAccountOperation(gated, 'SearchTimeline', 'strong');
    assert.equal(capacityRule('/search').limit, 30, 'losing an account lowers the cap instead of loading the rest');
  }, { X_ACCOUNT_SEARCH_LIMIT: '15', RAPIDAPI_SEARCH_SAFE_LIMIT: '240', RAPIDAPI_DEFAULT_ROUTE_CAPACITY: '0' });
});

test('the derived search cap never exceeds the configured one', async () => {
  await withLayout([16, 19, 22], 22, async () => {
    assert.equal(capacityRule('/search').limit, 20);
  }, { X_ACCOUNT_SEARCH_LIMIT: '15', RAPIDAPI_SEARCH_SAFE_LIMIT: '20' });
});

test('a configured route in the search group is held to the same derived cap', async () => {
  await withLayout([16, 19], 22, async () => {
    assert.equal(capacityRule('/post/quotes').limit, 30);
  }, {
    X_ACCOUNT_SEARCH_LIMIT: '15',
    RAPIDAPI_ROUTE_CAPACITY_JSON: JSON.stringify({ '/post/quotes': { group: 'search', limit: 240, windowMs: 900000 } })
  });
});
