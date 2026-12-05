// Protected (search) accounts used to see other work only when every standard
// account was busy, so in practice they did nothing but search, all day. Eight
// of sixteen were restricted within a day or two of joining. Now a share of
// other requests goes to them first, capped per account so search stays their
// main work, and the cap also holds when they are used as a fallback.
import assert from 'node:assert/strict';
import test from 'node:test';
import { acquireAccount, accountStats, addAccount, resetAccountPoolForTests } from '../src/services/accountPool.js';

const BASE = {
  ACCOUNT_STORE_PATH: 'test-fixtures-absent-store.json',
  X_ACCOUNT_MIN_INTERVAL_MS: '1',
  X_ACCOUNT_INTERVAL_JITTER_MS: '0',
  X_ACCOUNT_ACQUIRE_TIMEOUT_MS: '40',
  X_ACCOUNT_SEARCH_LIMIT: '37',
  X_ACCOUNT_OPERATION_LIMITS: undefined,
  X_ACCOUNT_PREFER_STANDARD_TIER: undefined,
  X_PROTECTED_MIX_SHARE: undefined,
  X_PROTECTED_OTHER_LIMIT: undefined,
  X_PROTECTED_PRIORITY_OPERATIONS: undefined
};

let fixtureId = 9000;
async function withFleet({ protectedCount = 2, standardCount = 2, env = {} }, run) {
  const settings = { ...BASE, ...env };
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(settings)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  resetAccountPoolForTests();
  const add = (key, tier) => {
    fixtureId += 1;
    addAccount({ accountKey: key, authorization: 'Bearer fixture', csrfToken: key,
      cookieString: `ct0=${key}; auth_token=${key}; twid=u%3D${fixtureId}`,
      protectionTier: tier,
      excludedOperationNames: tier === 'protected' ? ['UsersByScreenNames'] : ['SearchTimeline', 'UsersByScreenNames'] });
  };
  for (let i = 1; i <= protectedCount; i += 1) add('p' + i, 'protected');
  for (let i = 1; i <= standardCount; i += 1) add('s' + i, 'standard');
  try { await run(); } finally {
    resetAccountPoolForTests();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 3));
async function take(operationName, times) {
  const keys = [];
  for (let i = 0; i < times; i += 1) {
    keys.push((await acquireAccount({ operationName })).accountKey);
    await pause();
  }
  return keys;
}

test('with no mix, other work stays on standard accounts as before', async () => {
  await withFleet({ env: { X_PROTECTED_MIX_SHARE: '0' } }, async () => {
    const keys = await take('UserByScreenName', 20);
    assert.ok(keys.every((key) => key.startsWith('s')), keys.join(','));
  });
});

test('protected accounts take a share of other work when the mix is on', async () => {
  await withFleet({ env: { X_PROTECTED_MIX_SHARE: '1', X_PROTECTED_OTHER_LIMIT: '100' } }, async () => {
    const keys = await take('UserByScreenName', 10);
    assert.ok(keys.every((key) => key.startsWith('p')), `share 1 sends it to protected first: ${keys}`);
    assert.ok(new Set(keys).size === 2, 'and spreads it across them');
  });
});

test('the default share sends some, not most, other work to protected accounts', async () => {
  await withFleet({ protectedCount: 4, standardCount: 4, env: { X_PROTECTED_OTHER_LIMIT: '1000' } }, async () => {
    const keys = await take('UserOriginalsTimeline', 300);
    const share = keys.filter((key) => key.startsWith('p')).length / keys.length;
    assert.ok(share > 0.05 && share < 0.3, `about 15% goes to protected accounts (${(share * 100).toFixed(1)}%)`);
  });
});

test('each protected account stops taking other work at its cap, but keeps searching', async () => {
  await withFleet({ protectedCount: 1, standardCount: 1, env: { X_PROTECTED_MIX_SHARE: '1', X_PROTECTED_OTHER_LIMIT: '3' } }, async () => {
    const keys = await take('UserByScreenName', 6);
    assert.deepEqual(keys.slice(0, 3), ['p1', 'p1', 'p1'], 'up to the cap on the protected account');
    assert.deepEqual(keys.slice(3), ['s1', 's1', 's1'], 'then on to standard');
    const search = await take('SearchTimeline', 3);
    assert.deepEqual(search, ['p1', 'p1', 'p1'], 'the cap never touches search');
    const stats = accountStats().find((a) => a.accountKey === 'p1');
    assert.deepEqual(stats.protectedOtherUsage, { count: 3, limit: 3 });
  });
});

test('the cap counts all other operations together', async () => {
  await withFleet({ protectedCount: 1, standardCount: 1, env: { X_PROTECTED_MIX_SHARE: '1', X_PROTECTED_OTHER_LIMIT: '2' } }, async () => {
    assert.deepEqual(await take('UserByScreenName', 1), ['p1']);
    assert.deepEqual(await take('Followers', 1), ['p1']);
    assert.deepEqual(await take('UserOriginalsTimeline', 1), ['s1'], 'a third operation is over the shared cap');
  });
});

test('the cap holds on the fallback path, with a reset time when nothing is left', async () => {
  await withFleet({ protectedCount: 1, standardCount: 0, env: { X_PROTECTED_MIX_SHARE: '0', X_PROTECTED_OTHER_LIMIT: '2' } }, async () => {
    assert.deepEqual(await take('UserByScreenName', 2), ['p1', 'p1']);
    await assert.rejects(acquireAccount({ operationName: 'UserByScreenName' }), (error) => {
      assert.equal(error.code, 'account_pool_exhausted');
      const minutes = (error.rateLimitResetAt - Date.now()) / 60000;
      assert.ok(minutes > 14 && minutes <= 15, `reset is when the cap frees (${minutes.toFixed(2)} min)`);
      return true;
    });
    assert.deepEqual(await take('SearchTimeline', 1), ['p1'], 'search is still served');
  });
});

test('a limit of 0 keeps protected accounts off other work entirely', async () => {
  await withFleet({ protectedCount: 1, standardCount: 1, env: { X_PROTECTED_MIX_SHARE: '1', X_PROTECTED_OTHER_LIMIT: '0' } }, async () => {
    assert.deepEqual(await take('UserByScreenName', 3), ['s1', 's1', 's1']);
    assert.deepEqual(await take('SearchTimeline', 1), ['p1']);
  });
});

test('search never goes to standard accounts because of the mix', async () => {
  await withFleet({ env: { X_PROTECTED_MIX_SHARE: '1' } }, async () => {
    const keys = await take('SearchTimeline', 10);
    assert.ok(keys.every((key) => key.startsWith('p')), keys.join(','));
  });
});

test('standard accounts are never capped by the mix', async () => {
  await withFleet({ protectedCount: 0, standardCount: 1, env: { X_PROTECTED_OTHER_LIMIT: '1' } }, async () => {
    assert.deepEqual(await take('UserByScreenName', 4), ['s1', 's1', 's1', 's1']);
    assert.equal(accountStats()[0].protectedOtherUsage, null);
  });
});
