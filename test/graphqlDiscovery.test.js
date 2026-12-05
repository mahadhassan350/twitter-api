import assert from 'node:assert/strict';
import test from 'node:test';

import { operationFromRequest } from '../src/browser/graphqlDiscovery.js';

test('operationFromRequest extracts GraphQL template without secrets', () => {
  const operation = operationFromRequest(
    'https://x.com/i/api/graphql/query123/SearchTimeline?variables=%7B%22rawQuery%22%3A%22demo%22%7D&features=%7B%22flag%22%3Atrue%7D',
    {
      referer: 'https://x.com/search?q=demo',
      cookie: 'auth_token=secret',
      authorization: 'Bearer secret'
    }
  );

  assert.equal(operation.queryId, 'query123');
  assert.equal(operation.operationName, 'SearchTimeline');
  assert.equal(operation.variables.rawQuery, 'demo');
  assert.equal(operation.features.flag, true);
  assert.equal(operation.headers.referer, 'https://x.com/search?q=demo');
  assert.ok(!JSON.stringify(operation).includes('auth_token'));
  assert.ok(!JSON.stringify(operation).includes('Bearer secret'));
});
