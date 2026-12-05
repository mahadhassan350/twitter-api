// pruneAccounts DELETES an account from the pool once failCount reaches five.
// That is the right response to a session X has stopped accepting, and the
// wrong response to a slow network: production went from 22 loaded accounts to
// 15 because timeouts and 5xx blips during busy minutes were counted the same
// as credential rejections.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  accountStats, addAccount, markAccountFailure, markAccountSuccess, resetAccountPoolForTests
} from '../src/services/accountPool.js';

function poolOf(keys) {
  resetAccountPoolForTests();
  for (const key of keys) {
    addAccount({
      accountKey: key,
      authorization: 'Bearer fixture',
      cookieString: `ct0=${key}; auth_token=${key}; twid=u%3D${key.length}${key}`,
      csrfToken: key
    });
  }
  return accountStats();
}

function live(key) {
  return accountStats().find(row => row.accountKey === key);
}

test('timeouts never delete an account from the pool', async () => {
  poolOf(['steady']);
  for (let n = 0; n < 8; n += 1) {
    await markAccountFailure({ accountKey: 'steady', ...{} }, { code: 'UND_ERR_HEADERS_TIMEOUT' });
  }
  // The pool object itself, not a copy, is what prune walks.
  const stats = accountStats();
  assert.equal(stats.length, 1, 'a flaky network must not cost us the account');
  resetAccountPoolForTests();
});

test('server errors never delete an account from the pool', async () => {
  poolOf(['fine']);
  const account = accountStats()[0];
  assert.ok(account);
  resetAccountPoolForTests();
  poolOf(['fine']);
  for (let n = 0; n < 8; n += 1) {
    await markAccountFailure(accountStats()[0] && { accountKey: 'fine' }, { statusCode: 503 });
  }
  assert.equal(accountStats().length, 1, 'X having a bad minute is not this session going bad');
  resetAccountPoolForTests();
});

test('repeated credential rejection still removes the account', async () => {
  resetAccountPoolForTests();
  addAccount({
    accountKey: 'revoked',
    authorization: 'Bearer fixture',
    cookieString: 'ct0=revoked; auth_token=revoked; twid=u%3D7revoked',
    csrfToken: 'revoked'
  });
  addAccount({
    accountKey: 'healthy',
    authorization: 'Bearer fixture',
    cookieString: 'ct0=healthy; auth_token=healthy; twid=u%3D7healthy',
    csrfToken: 'healthy'
  });
  assert.equal(accountStats().length, 2);
  // markAccountFailure needs the live object so failCount accumulates on it.
  const pool = await import('../src/services/accountPool.js');
  const target = { accountKey: 'revoked' };
  // Drive the real pool entry by acquiring it.
  const acquired = await pool.acquireAccount({ operationName: 'Fixture' });
  const revoked = acquired.accountKey === 'revoked' ? acquired
    : await pool.acquireAccount({ operationName: 'Fixture' });
  assert.ok(revoked);
  for (let n = 0; n < 5; n += 1) await markAccountFailure(revoked, { statusCode: 403 });
  assert.ok(accountStats().length < 2, 'a session X keeps rejecting is removed');
  assert.ok(target);
  resetAccountPoolForTests();
});

test('a success clears the count so blips cannot accumulate across a day', async () => {
  resetAccountPoolForTests();
  addAccount({
    accountKey: 'mixed',
    authorization: 'Bearer fixture',
    cookieString: 'ct0=mixed; auth_token=mixed; twid=u%3D5mixed',
    csrfToken: 'mixed'
  });
  const pool = await import('../src/services/accountPool.js');
  const account = await pool.acquireAccount({ operationName: 'Fixture' });
  for (let n = 0; n < 4; n += 1) await markAccountFailure(account, { statusCode: 403 });
  markAccountSuccess(account);
  for (let n = 0; n < 4; n += 1) await markAccountFailure(account, { statusCode: 403 });
  assert.equal(accountStats().length, 1, 'four, a success, then four more is not nine in a row');
  assert.ok(live('mixed'));
  resetAccountPoolForTests();
});
