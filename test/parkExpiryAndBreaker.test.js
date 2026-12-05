// Two safeguards on the safeguards themselves.
//
// A park is a judgement made from one request, so it expires: a wrong or
// outdated park would otherwise cost that account's capacity forever, and
// nothing would ever say so.
//
// Recovery costs up to four upstream attempts per request. That is cheap for a
// one-off 404 and ruinous when everything is failing, so after repeated
// whole-ladder failures it is suppressed briefly.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  acquireAccount, addAccount, excludeAccountOperation,
  parkedOperationsOf, resetAccountPoolForTests
} from '../src/services/accountPool.js';

async function withEnv(settings, run) {
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(settings)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    // await, or the finally restores the environment before the body has used it
    return await run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function fixture(accountKey) {
  return {
    accountKey,
    authorization: 'Bearer fixture',
    cookieString: `ct0=${accountKey}; auth_token=${accountKey}; twid=u%3D${accountKey.length}`,
    csrfToken: accountKey
  };
}

test('a park expires and the account is tried again', async () => {
  await withEnv({
    X_ACCOUNT_PARK_MS: '40',
    X_ACCOUNT_MIN_INTERVAL_MS: '1',
    X_ACCOUNT_ACQUIRE_TIMEOUT_MS: '60'
  }, async () => {
    const raw = { accountKey: 'solo', parkedOperations: {} };
    assert.equal(excludeAccountOperation(raw, 'Fixture'), true);
    assert.equal(parkedOperationsOf(raw).length, 1, 'parked immediately after');
    assert.equal(excludeAccountOperation(raw, 'Fixture'), false,
      'parking an already-parked account is not counted twice');

    await new Promise(resolve => setTimeout(resolve, 70));
    assert.equal(parkedOperationsOf(raw).length, 0, 'the park lifted on its own');
    assert.equal(excludeAccountOperation(raw, 'Fixture'), true,
      'an expired park can be re-applied if the account is still restricted');
  });
});

test('a parked account is skipped while parked and usable once it lifts', async () => {
  await withEnv({
    X_ACCOUNT_PARK_MS: '400',
    X_ACCOUNT_MIN_INTERVAL_MS: '1',
    X_ACCOUNT_ACQUIRE_TIMEOUT_MS: '40'
  }, async () => {
    resetAccountPoolForTests();
    addAccount(fixture('only'));
    const acquired = await acquireAccount({ operationName: 'Fixture' });
    excludeAccountOperation(acquired, 'Fixture');
    await assert.rejects(acquireAccount({ operationName: 'Fixture' }),
      (error) => error.code === 'account_pool_exhausted');
    await new Promise(resolve => setTimeout(resolve, 450));
    const again = await acquireAccount({ operationName: 'Fixture' });
    assert.equal(again.accountKey, 'only', 'capacity comes back by itself');
    resetAccountPoolForTests();
  });
});

test('weak evidence parks for less time than strong evidence', async () => {
  const strong = { accountKey: 's', parkedOperations: {} };
  const weak = { accountKey: 'w', parkedOperations: {} };
  await withEnv({ X_ACCOUNT_PARK_MS: '600000', X_ACCOUNT_PARK_WEAK_MS: '60000' }, () => {
    excludeAccountOperation(strong, 'Op');
    excludeAccountOperation(weak, 'Op', 'weak');
  });
  const strongUntil = parkedOperationsOf(strong)[0].until;
  const weakUntil = parkedOperationsOf(weak)[0].until;
  assert.ok(weakUntil < strongUntil,
    'a park made on a confounded retry must cost the account less');
});

test('parks are reported with when they lift', async () => {
  const account = { accountKey: 'a', parkedOperations: {} };
  await withEnv({ X_ACCOUNT_PARK_MS: '60000' }, () => {
    excludeAccountOperation(account, 'SearchTimeline');
  });
  const [parked] = parkedOperationsOf(account);
  assert.equal(parked.operationName, 'SearchTimeline');
  assert.ok(parked.until > Date.now(), 'a park states when it ends, not just that it exists');
});
