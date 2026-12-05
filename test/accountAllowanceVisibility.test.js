// X states each operation's allowance on every response, in x-rate-limit-limit.
// The pool records it and accountStats has always reported it, but nothing
// covered that, and it went unnoticed long enough that a route's ceiling got
// taken from a report written by hand instead of read from X. These tests pin
// the path down, so a cap can be derived from what X said rather than from what
// someone assumed.
//
// The allowance is recorded on the pool's own copy of an account, not on the
// object handed to addAccount, so these tests record through an acquired
// account exactly as the request path does.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  acquireAccount,
  addAccount,
  accountStats,
  recordAccountRateLimit,
  resetAccountPoolForTests
} from '../src/services/accountPool.js';

const PREVIOUS = {
  X_ACCOUNT_MIN_INTERVAL_MS: process.env.X_ACCOUNT_MIN_INTERVAL_MS,
  X_ACCOUNT_ACQUIRE_TIMEOUT_MS: process.env.X_ACCOUNT_ACQUIRE_TIMEOUT_MS
};

function headers(limit, now = Date.now()) {
  return {
    'x-rate-limit-limit': String(limit),
    'x-rate-limit-remaining': String(limit - 1),
    'x-rate-limit-reset': String(Math.floor((now + 900000) / 1000)),
    date: new Date(now).toUTCString()
  };
}

async function withPool(key, run) {
  process.env.X_ACCOUNT_MIN_INTERVAL_MS = '1';
  process.env.X_ACCOUNT_ACQUIRE_TIMEOUT_MS = '500';
  resetAccountPoolForTests();
  addAccount({
    accountKey: key,
    authorization: 'Bearer fixture',
    cookieString: `ct0=${key}; auth_token=${key}; twid=u%3D${key}`,
    csrfToken: key
  });
  try {
    await run(await acquireAccount({}));
  } finally {
    resetAccountPoolForTests();
    for (const [name, value] of Object.entries(PREVIOUS)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

function statsFor(key) {
  return accountStats().find((item) => item.accountKey === key);
}

test('a recorded allowance is visible in account stats', async () => {
  await withPool('alpha', (account) => {
    recordAccountRateLimit(account, 'UserOriginalsTimeline', headers(250));
    const seen = statsFor('alpha')?.operationRateLimits?.UserOriginalsTimeline;
    assert.ok(seen, 'the measured allowance reaches the stats');
    assert.equal(seen.limit, 250, 'the allowance X stated is reported');
    assert.equal(seen.remaining, 249);
    // remaining === limit - 1 means this was the window's first request, so the
    // distance to the reset is the window length itself.
    assert.equal(seen.observed_window_seconds, 900,
      'the window is derived from the one request that can establish it');
  });
});

test('an account with nothing measured reports an empty map, not undefined', async () => {
  await withPool('beta', () => {
    assert.deepEqual(statsFor('beta').operationRateLimits, {},
      'a never-used account is distinguishable from one whose limits are unknown');
  });
});

// Two operations on one account must not overwrite each other: a route's
// ceiling is derived per operation, and the fallback's allowance is five times
// smaller than the primary's.
test('allowances are kept per operation', async () => {
  await withPool('gamma', (account) => {
    recordAccountRateLimit(account, 'UserOriginalsTimeline', headers(250));
    recordAccountRateLimit(account, 'UserTweets', headers(50));
    const seen = statsFor('gamma').operationRateLimits;
    assert.equal(seen.UserOriginalsTimeline.limit, 250);
    assert.equal(seen.UserTweets.limit, 50,
      'the fallback operation has its own, much smaller allowance');
  });
});
