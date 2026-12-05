import assert from 'node:assert/strict';
import test from 'node:test';

import {
  enqueueTransactionHeaders,
  freshTransactionHeaders,
  needsFreshTransactionHeaders,
  resetTransactionHeaderPoolForTests,
  takeQueuedTransactionHeaders,
  transactionHeaderStats
} from '../src/browser/transactionHeaderPool.js';

test('transaction header queue stores and consumes fresh headers', async () => {
  const operationName = `UnitTestOperation${Date.now()}`;
  process.env.X_TRANSACTION_HEADER_REFRESH_ENABLED = 'true';
  process.env.X_TRANSACTION_HEADER_OPERATIONS = operationName;

  resetTransactionHeaderPoolForTests();
  assert.equal(needsFreshTransactionHeaders(operationName), true);

  const accepted = await enqueueTransactionHeaders(operationName, {
    'x-client-transaction-id': 'txn-1',
    'sec-ch-ua': '"Chromium";v="124"',
    _queryId: 'query-id'
  });
  assert.equal(accepted, true);

  const stats = await transactionHeaderStats();
  assert.equal(stats[0].operationName, operationName);
  assert.equal(stats[0].queued, 1);

  const headers = await takeQueuedTransactionHeaders(operationName);
  assert.equal(headers['x-client-transaction-id'], 'txn-1');
  assert.equal(headers._queryId, 'query-id');

  const empty = await takeQueuedTransactionHeaders(operationName);
  assert.equal(empty, null);

  resetTransactionHeaderPoolForTests();
  delete process.env.X_TRANSACTION_HEADER_REFRESH_ENABLED;
  delete process.env.X_TRANSACTION_HEADER_OPERATIONS;
});

test('transaction header queue rejects entries without transaction id', async () => {
  const accepted = await enqueueTransactionHeaders('BadOperation', {
    'sec-ch-ua': '"Chromium";v="124"'
  });

  assert.equal(accepted, false);
});

test('missing generator and browser returns a specific temporary failure', async () => {
  const oldGenerator = process.env.X_TRANSACTION_HEADER_GENERATOR_ENABLED;
  const oldBrowsers = process.env.X_CHROME_DEBUG_URLS;
  const oldPrefetch = process.env.X_TRANSACTION_HEADER_REQUIRE_PREFETCH;
  process.env.X_TRANSACTION_HEADER_GENERATOR_ENABLED = 'false';
  process.env.X_CHROME_DEBUG_URLS = 'http://127.0.0.1:1';
  process.env.X_TRANSACTION_HEADER_REQUIRE_PREFETCH = 'false';
  resetTransactionHeaderPoolForTests();

  try {
    await assert.rejects(
      freshTransactionHeaders('MissingBrowserOperation', 'https://x.com/home'),
      { code: 'transaction_header_unavailable', statusCode: 503 }
    );
  } finally {
    for (const [key, oldValue] of [
      ['X_TRANSACTION_HEADER_GENERATOR_ENABLED', oldGenerator],
      ['X_CHROME_DEBUG_URLS', oldBrowsers],
      ['X_TRANSACTION_HEADER_REQUIRE_PREFETCH', oldPrefetch]
    ]) {
      if (oldValue === undefined) delete process.env[key];
      else process.env[key] = oldValue;
    }
    resetTransactionHeaderPoolForTests();
  }
});
