// Already-restricted accounts should be spent freely on what they can still do,
// so the scarce healthy accounts keep their allowance for work only they can do.
// Holding back a restricted account protects nothing and under-delivers.
import assert from 'node:assert/strict';
import test from 'node:test';
import { accountHealthSummary, accountTier, acquireAccount, addAccount, resetAccountPoolForTests }
  from '../src/services/accountPool.js';

function withPool(settings, accounts, run) {
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  Object.assign(process.env, settings);
  resetAccountPoolForTests();
  for (const account of accounts) {
    addAccount({
      authorization: 'Bearer fixture',
      cookieString: `ct0=${account.accountKey}; auth_token=${account.accountKey}; twid=u%3D${account.twid}`,
      csrfToken: account.accountKey,
      ...account
    });
  }
  return (async () => {
    try {
      return await run();
    } finally {
      resetAccountPoolForTests();
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  })();
}

const FAST = {
  X_ACCOUNT_MIN_INTERVAL_MS: '1',
  X_ACCOUNT_ACQUIRE_TIMEOUT_MS: '80',
  X_ACCOUNT_REQUEST_BUDGET_WINDOW_MS: '600000'
};

const PAIR = [
  { accountKey: 'restricted', twid: 1, protectionTier: 'standard' },
  { accountKey: 'healthy', twid: 2, protectionTier: 'protected' }
];

test('an unlabelled account is treated as protected', () => {
  assert.equal(accountTier({ accountKey: 'a' }), 'protected');
  assert.equal(accountTier({ accountKey: 'b', protectionTier: 'standard' }), 'standard');
  assert.equal(accountTier(undefined), 'protected');
});

// With the mix of other work for protected accounts turned off; the mix itself
// is covered in protectedMix.test.js.
test('the restricted account is spent first, sparing the healthy one', async () => {
  await withPool({ ...FAST, X_ACCOUNT_REQUEST_BUDGET: '500', X_PROTECTED_MIX_SHARE: '0' }, PAIR, async () => {
    const used = [];
    for (let n = 0; n < 4; n += 1) {
      const account = await acquireAccount({ operationName: 'UserTweets' });
      used.push(account.accountKey);
      await new Promise(resolve => setTimeout(resolve, 3));
    }
    assert.deepEqual([...new Set(used)], ['restricted'],
      'work that either account could do goes to the already-restricted one');
  });
});

test('the healthy account still serves work only it can do', async () => {
  const pair = [
    { accountKey: 'restricted', twid: 1, protectionTier: 'standard', excludedOperationNames: ['SearchTimeline'] },
    { accountKey: 'healthy', twid: 2, protectionTier: 'protected' }
  ];
  await withPool({ ...FAST, X_ACCOUNT_REQUEST_BUDGET: '500' }, pair, async () => {
    const account = await acquireAccount({ operationName: 'SearchTimeline' });
    assert.equal(account.accountKey, 'healthy',
      'search can only run on the account that is not restricted for it');
  });
});

test('a restricted account has no local budget; a healthy one does', async () => {
  await withPool({ ...FAST, X_ACCOUNT_REQUEST_BUDGET: '2', X_PROTECTED_MIX_SHARE: '0' }, PAIR, async () => {
    // Far beyond the budget of 2, and all of it lands on the restricted account.
    for (let n = 0; n < 6; n += 1) {
      const account = await acquireAccount({ operationName: 'UserTweets' });
      assert.equal(account.accountKey, 'restricted');
      await new Promise(resolve => setTimeout(resolve, 3));
    }
    // The healthy account is reached only for work the other cannot do, and is
    // still budgeted there.
    const health = accountHealthSummary();
    assert.equal(health.standard, 1);
    assert.equal(health.protected, 1);
  });
});

test('preference can be switched off', async () => {
  await withPool({ ...FAST, X_ACCOUNT_REQUEST_BUDGET: '500', X_ACCOUNT_PREFER_STANDARD_TIER: 'false' },
    PAIR, async () => {
      const used = [];
      for (let n = 0; n < 4; n += 1) {
        const account = await acquireAccount({ operationName: 'UserTweets' });
        used.push(account.accountKey);
        await new Promise(resolve => setTimeout(resolve, 3));
      }
      assert.deepEqual([...new Set(used)].sort(), ['healthy', 'restricted'],
        'one flat rotation again');
    });
});
