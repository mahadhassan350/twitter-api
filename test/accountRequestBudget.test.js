// Sustained volume per account is what gets a fleet flagged, and nothing in the
// pool used to bound it: X_ACCOUNT_MIN_INTERVAL_MS paces requests a second
// apart but puts no ceiling on a day. These tests pin the budget that rests an
// account once it has done its share, so one busy customer cannot burn the pool.
import assert from 'node:assert/strict';
import test from 'node:test';
import { acquireAccount, addAccount, accountStats, resetAccountPoolForTests } from '../src/services/accountPool.js';

function withPool(settings, run) {
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  Object.assign(process.env, settings);
  resetAccountPoolForTests();
  for (const name of ['first', 'second']) {
    addAccount({
      accountKey: name,
      authorization: 'Bearer fixture',
      cookieString: `ct0=${name}; auth_token=${name}; twid=u%3D${name === 'first' ? 1 : 2}`,
      csrfToken: name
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
  X_ACCOUNT_ACQUIRE_TIMEOUT_MS: '60',
  X_ACCOUNT_REQUEST_BUDGET_WINDOW_MS: '600000'
};

test('an account rests once it has spent its budget, and the pool moves on', async () => {
  await withPool({ ...FAST, X_ACCOUNT_REQUEST_BUDGET: '2' }, async () => {
    const used = [];
    for (let n = 0; n < 4; n += 1) {
      const account = await acquireAccount({ operationName: 'Fixture' });
      used.push(account.accountKey);
      await new Promise(resolve => setTimeout(resolve, 3));
    }
    assert.equal(used.length, 4, 'two accounts with a budget of two serve four requests');
    assert.deepEqual([...new Set(used)].sort(), ['first', 'second'],
      'the load spreads instead of landing on one account');
    await assert.rejects(acquireAccount({ operationName: 'Fixture' }), (error) => {
      assert.equal(error.code, 'account_pool_exhausted');
      assert.ok(error.retryAt, 'a resting fleet tells the caller when to come back');
      return true;
    });
  });
});

test('the budget is reported so resting is distinguishable from being blocked', async () => {
  await withPool({ ...FAST, X_ACCOUNT_REQUEST_BUDGET: '2' }, async () => {
    await acquireAccount({ operationName: 'Fixture' });
    const [stats] = accountStats().filter(row => row.budgetCount > 0);
    assert.equal(stats.budgetLimit, 2);
    assert.equal(stats.budgetCount, 1);
    assert.equal(stats.budgetExhaustedUntil, null, 'not resting until the budget is spent');
  });
});

test('a budget of zero disables the limit', async () => {
  await withPool({ ...FAST, X_ACCOUNT_REQUEST_BUDGET: '0' }, async () => {
    for (let n = 0; n < 6; n += 1) {
      const account = await acquireAccount({ operationName: 'Fixture' });
      assert.ok(account, 'no ceiling applies when the budget is switched off');
      await new Promise(resolve => setTimeout(resolve, 3));
    }
    const [stats] = accountStats();
    assert.equal(stats.budgetExhaustedUntil, null);
  });
});
