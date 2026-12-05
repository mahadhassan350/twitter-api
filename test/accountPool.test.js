import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import test from 'node:test';

import {
  accountStats,
  acquireAccount,
  addAccount,
  getAccount,
  loadAccountsFromCurlDirectory,
  loadAccountsFromCaptures,
  loadPersistedAccounts,
  markAccountFailure,
  persistAccounts,
  recordAccountRateLimit,
  resetAccountPoolForTests
} from '../src/services/accountPool.js';
import { parseCurlCaptures } from '../src/utils/curlCapture.js';

test('a successful final quota unit blocks only that operation until its advertised reset',async()=>{
 resetAccountPoolForTests();
 addAccount({accountKey:'quota-final-unit',authorization:'Bearer fixture',cookieString:'fixture=1'});
 const account=getAccount();
 const reset=Math.ceil(Date.now()/1000)+60;
 recordAccountRateLimit(account,'UserTweets',{'x-rate-limit-limit':'50','x-rate-limit-remaining':'0','x-rate-limit-reset':String(reset)});
 assert.equal(accountStats()[0].failCount,0);
 await assert.rejects(acquireAccount({operationName:'UserTweets',timeoutMs:5}),error=>
  error.statusCode===503&&error.code==='account_pool_exhausted'&&error.publicMessage===true&&Date.parse(error.retryAt)===reset*1000);
 assert.equal((await acquireAccount({operationName:'UserByScreenName',timeoutMs:20})).accountKey,'quota-final-unit');
 resetAccountPoolForTests();
});

test('missing rate headers never invent an exhausted quota or block healthy capacity',()=>{
 resetAccountPoolForTests();
 addAccount({accountKey:'no-rate-headers',authorization:'Bearer fixture',cookieString:'fixture=1'});
 const account=getAccount();
 recordAccountRateLimit(account,'UserTweets',{});
 assert.deepEqual(accountStats()[0].operationCooldowns,{});
 resetAccountPoolForTests();
});

test('account pool groups captures by account and removes failed accounts', () => {
  resetAccountPoolForTests();
  process.env.X_ACCOUNT_MAX_FAILURES = '2';

  const captures = parseCurlCaptures(`
curl 'https://x.com/i/api/graphql/query123/SearchTimeline?variables=%7B%7D' \\
  -H 'authorization: Bearer test-bearer' \\
  -H 'x-csrf-token: csrf-token' \\
  -b 'auth_token=secret-auth; ct0=csrf-token; twid=u%3D123'
curl 'https://x.com/i/api/graphql/query456/TweetDetail?variables=%7B%7D' \\
  -H 'authorization: Bearer test-bearer' \\
  -H 'x-csrf-token: csrf-token' \\
  -b 'auth_token=secret-auth; ct0=csrf-token; twid=u%3D123'
`);

  assert.equal(loadAccountsFromCaptures(captures), 1);
  assert.deepEqual(accountStats()[0].operationNames.sort(), ['SearchTimeline', 'TweetDetail']);

  const account = getAccount();
  // Only credential rejection removes an account now: a timeout or a 5xx says
  // nothing about the session, and counting those shrank the live fleet.
  markAccountFailure(account, { statusCode: 403 });
  assert.equal(accountStats().length, 1);
  markAccountFailure(account, { statusCode: 403 });
  assert.equal(accountStats().length, 0);

  delete process.env.X_ACCOUNT_MAX_FAILURES;
});

test('account pool imports all capture files from a directory', async () => {
  resetAccountPoolForTests();
  const dir = `sessions/test-captures-${Date.now()}`;
  await mkdir(dir, { recursive: true });
  await writeFile(`${dir}/one.txt`, `
curl 'https://x.com/i/api/graphql/query123/SearchTimeline?variables=%7B%7D' \\
  -H 'authorization: Bearer test-bearer' \\
  -H 'x-csrf-token: csrf-token' \\
  -b 'auth_token=secret-auth; ct0=csrf-token; twid=u%3D123'
`);
  await writeFile(`${dir}/two.txt`, `
curl 'https://x.com/i/api/graphql/query456/UserTweets?variables=%7B%7D' \\
  -H 'authorization: Bearer test-bearer' \\
  -H 'x-csrf-token: csrf-token-2' \\
  -b 'auth_token=secret-auth-2; ct0=csrf-token-2; twid=u%3D456'
`);

  assert.equal(await loadAccountsFromCurlDirectory(dir), 2);
  assert.equal(accountStats().length, 2);
});

test('account pool persists and reloads account sessions', async () => {
  resetAccountPoolForTests();
  process.env.ACCOUNT_STORE_PATH = `sessions/test-accounts-${Date.now()}.json`;

  addAccount({
    accountKey: 'persisted-account',
    authorization: 'Bearer test',
    csrfToken: 'csrf',
    cookieString: 'auth_token=secret; ct0=csrf',
    operationNames: new Set(['SearchTimeline'])
  });
  await persistAccounts();

  resetAccountPoolForTests();
  assert.equal(await loadPersistedAccounts(), 1);
  assert.equal(accountStats()[0].accountKey, 'persisted-account');
  assert.deepEqual(accountStats()[0].operationNames, ['SearchTimeline']);

  delete process.env.ACCOUNT_STORE_PATH;
});

test('account pool can scope persisted accounts for a controlled probe', async () => {
  resetAccountPoolForTests();
  process.env.ACCOUNT_STORE_PATH = `sessions/test-account-scope-${Date.now()}.json`;
  process.env.X_ACCOUNT_POOL_OFFSET = '1';
  process.env.X_ACCOUNT_POOL_LIMIT = '1';

  await writeFile(process.env.ACCOUNT_STORE_PATH, JSON.stringify({
    accounts: [
      { accountKey: 'scope-1', authorization: 'Bearer test', cookieString: 'auth_token=1' },
      { accountKey: 'scope-2', authorization: 'Bearer test', cookieString: 'auth_token=2' },
      { accountKey: 'scope-3', authorization: 'Bearer test', cookieString: 'auth_token=3' }
    ]
  }));

  assert.equal(await loadPersistedAccounts(), 1);
  assert.equal(accountStats()[0].accountKey, 'scope-2');

  delete process.env.ACCOUNT_STORE_PATH;
  delete process.env.X_ACCOUNT_POOL_OFFSET;
  delete process.env.X_ACCOUNT_POOL_LIMIT;
});

test('account acquisition spaces requests per account', async () => {
  resetAccountPoolForTests();
  process.env.X_ACCOUNT_MIN_INTERVAL_MS = '40';
  process.env.X_ACCOUNT_ACQUIRE_TIMEOUT_MS = '250';

  addAccount({
    accountKey: 'spacing-account',
    authorization: 'Bearer test',
    csrfToken: 'csrf',
    cookieString: 'auth_token=secret; ct0=csrf',
    operationNames: new Set(['SearchTimeline'])
  });

  const first = await acquireAccount();
  const firstAt = Date.now();
  const second = await acquireAccount();
  const elapsed = Date.now() - firstAt;

  assert.equal(first.accountKey, second.accountKey);
  assert.ok(elapsed >= 30);

  delete process.env.X_ACCOUNT_MIN_INTERVAL_MS;
  delete process.env.X_ACCOUNT_ACQUIRE_TIMEOUT_MS;
});

test('account failure applies cooldown and exposes health stats', async () => {
  resetAccountPoolForTests();
  process.env.X_ACCOUNT_MIN_INTERVAL_MS = '1';
  process.env.X_ACCOUNT_RATE_LIMIT_COOLDOWN_MS = '50';
  process.env.X_ACCOUNT_ACQUIRE_TIMEOUT_MS = '250';

  addAccount({
    accountKey: 'cooldown-account',
    authorization: 'Bearer test',
    csrfToken: 'csrf',
    cookieString: 'auth_token=secret; ct0=csrf',
    operationNames: new Set(['SearchTimeline'])
  });

  const account = await acquireAccount();
  markAccountFailure(account, { statusCode: 429 });

  const stats = accountStats()[0];
  assert.equal(stats.lastStatus, 429);
  assert.ok(stats.cooldownUntil > Date.now());

  const reacquired = await acquireAccount();
  assert.equal(reacquired.accountKey, 'cooldown-account');

  delete process.env.X_ACCOUNT_MIN_INTERVAL_MS;
  delete process.env.X_ACCOUNT_RATE_LIMIT_COOLDOWN_MS;
  delete process.env.X_ACCOUNT_ACQUIRE_TIMEOUT_MS;
});

test('account rate-limit cooldown honors an upstream reset timestamp', () => {
  resetAccountPoolForTests();
  addAccount({
    accountKey: 'reset-aware-account',
    authorization: 'Bearer test',
    csrfToken: 'csrf',
    cookieString: 'auth_token=secret; ct0=csrf',
    operationNames: new Set(['SearchTimeline'])
  });

  const resetAt = Date.now() + 90_000;
  markAccountFailure(getAccount(), { statusCode: 429, rateLimitResetAt: resetAt });

  const stats = accountStats()[0];
  assert.ok(stats.cooldownUntil >= resetAt - 100);
});

test('rate-limited accounts stay unavailable after the local pool reloads', async () => {
  const credentials = {
    accountKey: 'shared-cooldown-reload', authorization: 'Bearer test',
    csrfToken: 'csrf', cookieString: 'auth_token=test; ct0=csrf'
  };
  resetAccountPoolForTests();
  const resetAt = Date.now() + 60_000;
  addAccount(credentials);
  await markAccountFailure(getAccount(), { statusCode: 429, rateLimitResetAt: resetAt });
  resetAccountPoolForTests();
  addAccount(credentials);
  await assert.rejects(acquireAccount({ timeoutMs: 10 }), (error) =>
    error.code === 'account_pool_exhausted' && error.rateLimitResetAt >= resetAt - 100);
  addAccount({ ...credentials, accountKey: 'shared-cooldown-healthy' });
  assert.equal((await acquireAccount()).accountKey, 'shared-cooldown-healthy');
  resetAccountPoolForTests();
});

test('concurrent acquisitions keep the per-account spacing after the shared cooldown read', async () => {
  resetAccountPoolForTests();
  const oldInterval = process.env.X_ACCOUNT_MIN_INTERVAL_MS;
  process.env.X_ACCOUNT_MIN_INTERVAL_MS = '30';
  addAccount({ accountKey: 'concurrent-spacing', authorization: 'Bearer test', cookieString: 'test=1' });
  try {
    const times = await Promise.all(Array.from({ length: 3 }, async () => {
      await acquireAccount({ timeoutMs: 500 });
      return Date.now();
    }));
    times.sort((a, b) => a - b);
    assert.ok(times[1] - times[0] >= 20);
    assert.ok(times[2] - times[1] >= 20);
  } finally {
    if (oldInterval === undefined) delete process.env.X_ACCOUNT_MIN_INTERVAL_MS;
    else process.env.X_ACCOUNT_MIN_INTERVAL_MS = oldInterval;
    resetAccountPoolForTests();
  }
});

test('a shared search quota cooldown does not block user lookup or remove the account', async () => {
  resetAccountPoolForTests();
  const credentials = { accountKey: 'search-operation-isolation', authorization: 'Bearer test', cookieString: 'test=1' };
  addAccount(credentials);
  const resetAt = Date.now() + 60_000;
  const account = getAccount();
  for (let n = 0; n < 6; n += 1) {
    await markAccountFailure(account, { statusCode: 429, operationName: 'SearchTimeline', rateLimitResetAt: resetAt });
  }
  assert.equal(accountStats().length, 1);
  resetAccountPoolForTests();
  addAccount(credentials);
  await assert.rejects(acquireAccount({ operationName: 'SearchTimeline', timeoutMs: 10 }),
    (error) => error.code === 'account_pool_exhausted' && error.rateLimitResetAt >= resetAt - 100);
  assert.equal((await acquireAccount({ operationName: 'UserByScreenName', timeoutMs: 100 })).accountKey,
    credentials.accountKey);
  resetAccountPoolForTests();
});

test('operation-scoped accounts are never selected for excluded operations', async () => {
  resetAccountPoolForTests();
  process.env.X_ACCOUNT_MIN_INTERVAL_MS = '1';
  addAccount({
    accountKey: 'scoped-account', authorization: 'Bearer test', cookieString: 'test=1',
    excludedOperationNames: new Set(['SearchTimeline'])
  });
  addAccount({ accountKey: 'general-account', authorization: 'Bearer test', cookieString: 'test=2' });

  const searchAccount = await acquireAccount({ operationName: 'SearchTimeline', timeoutMs: 50 });
  assert.equal(searchAccount.accountKey, 'general-account');
  const permittedAccount = await acquireAccount({ operationName: 'UserTweets', timeoutMs: 50 });
  assert.equal(permittedAccount.accountKey, 'scoped-account');

  delete process.env.X_ACCOUNT_MIN_INTERVAL_MS;
  resetAccountPoolForTests();
});

test('an excluded operation reports exhausted capacity instead of using the scoped account', async () => {
  resetAccountPoolForTests();
  addAccount({
    accountKey: 'scoped-only', authorization: 'Bearer test', cookieString: 'test=1',
    excludedOperationNames: new Set(['CommunitiesRankedTimeline'])
  });

  await assert.rejects(
    acquireAccount({ operationName: 'CommunitiesRankedTimeline', timeoutMs: 5 }),
    (error) => error.code === 'account_pool_exhausted' && error.statusCode === 503
  );
  assert.equal(
    (await acquireAccount({ operationName: 'CommunityTweetsTimeline', timeoutMs: 20 })).accountKey,
    'scoped-only'
  );
  resetAccountPoolForTests();
});

test('operation exclusions persist and reload with account sessions', async () => {
  resetAccountPoolForTests();
  process.env.ACCOUNT_STORE_PATH = `sessions/test-account-exclusions-${Date.now()}.json`;
  addAccount({
    accountKey: 'persisted-scoped-account', authorization: 'Bearer test', cookieString: 'test=1',
    excludedOperationNames: new Set(['SearchTimeline', 'SearchTypeahead'])
  });
  await persistAccounts();

  resetAccountPoolForTests();
  assert.equal(await loadPersistedAccounts(), 1);
  assert.deepEqual(accountStats()[0].excludedOperationNames.sort(), ['SearchTimeline', 'SearchTypeahead']);

  delete process.env.ACCOUNT_STORE_PATH;
  resetAccountPoolForTests();
});

test('production isolation requirements reject missing metadata and duplicate identities or profiles', () => {
  resetAccountPoolForTests();
  process.env.X_REQUIRE_PROFILE_ASSIGNMENT = 'true';
  process.env.X_REQUIRE_CAPTURED_CLIENT_METADATA = 'true';
  const complete = {
    authorization: 'Bearer fixture', csrfToken: 'csrf', userAgent: 'Fixture Browser/1',
    acceptLanguage: 'en-US,en;q=0.9', clientLanguage: 'en', profileDirectory: 'Default'
  };
  try {
    assert.equal(addAccount({ accountKey: 'missing-profile', cookieString: 'auth_token=1; ct0=csrf', ...complete }), null);
    assert.ok(addAccount({ accountKey: 'first', cookieString: 'auth_token=1; ct0=csrf; twid=u%3D123',
      profileDir: 'profiles/one', ...complete }));
    assert.equal(addAccount({ accountKey: 'duplicate-actor', cookieString: 'auth_token=2; ct0=csrf; twid=u%3D123',
      profileDir: 'profiles/two', ...complete }), null);
    assert.equal(addAccount({ accountKey: 'duplicate-profile', cookieString: 'auth_token=3; ct0=csrf; twid=u%3D456',
      profileDir: 'PROFILES/ONE', ...complete }), null);
    assert.equal(accountStats().length, 1);
  } finally {
    delete process.env.X_REQUIRE_PROFILE_ASSIGNMENT;
    delete process.env.X_REQUIRE_CAPTURED_CLIENT_METADATA;
    resetAccountPoolForTests();
  }
});
