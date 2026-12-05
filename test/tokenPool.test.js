import assert from 'node:assert/strict';
import test from 'node:test';

import {
  addToken,
  getToken,
  markFailure,
  pruneTokens,
  refillTokensIfNeeded,
  resetTokenPoolForTests,
  setRefillHandler,
  tokenStats
} from '../src/services/tokenPool.js';

test('token pool rotates through usable tokens and ignores duplicates', () => {
  resetTokenPoolForTests();

  assert.ok(addToken('one'));
  assert.equal(addToken('one'), null);
  assert.ok(addToken('two'));

  assert.equal(getToken().token, 'one');
  assert.equal(getToken().token, 'two');
  assert.equal(getToken().token, 'one');
  assert.equal(tokenStats().length, 2);
});

test('token pool removes failed tokens at threshold', () => {
  resetTokenPoolForTests();
  process.env.TOKEN_MAX_FAILURES = '2';

  const token = addToken('bad-token');
  markFailure(token);
  assert.equal(tokenStats().length, 1);

  markFailure(token);
  assert.equal(tokenStats().length, 0);

  delete process.env.TOKEN_MAX_FAILURES;
});

test('token pool prunes expired tokens', () => {
  resetTokenPoolForTests();

  addToken('expired-token', { expiresAt: Date.now() - 1 });
  addToken('fresh-token', { expiresAt: Date.now() + 60_000 });

  assert.equal(pruneTokens(), 1);
  assert.equal(getToken().token, 'fresh-token');
});

test('token refill is shared across concurrent callers', async () => {
  resetTokenPoolForTests();

  let calls = 0;
  setRefillHandler(async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 20));
    return { token: `generated-${calls}`, source: 'test' };
  });

  const [first, second, third] = await Promise.all([
    refillTokensIfNeeded(1),
    refillTokensIfNeeded(1),
    refillTokensIfNeeded(1)
  ]);

  assert.equal(first, 1);
  assert.equal(second, 1);
  assert.equal(third, 1);
  assert.equal(calls, 1);
  assert.equal(tokenStats().length, 1);
});
