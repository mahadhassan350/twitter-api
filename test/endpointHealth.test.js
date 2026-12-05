import assert from 'node:assert/strict';
import test from 'node:test';

import {
  endpointHealth,
  recordEndpointFailure,
  recordEndpointSuccess,
  resetEndpointHealthForTests
} from '../src/services/endpointHealth.js';

test('endpoint health distinguishes untested, ready, and degraded states', () => {
  resetEndpointHealthForTests();
  assert.equal(endpointHealth('search:search').status, 'not_checked');

  recordEndpointSuccess('search', 'search');
  assert.equal(endpointHealth('search:search').status, 'ready');

  recordEndpointFailure('search', 'search', {
    statusCode: 429,
    code: 'rate_limited',
    message: 'Rate limited'
  });
  const degraded = endpointHealth('search:search');
  assert.equal(degraded.status, 'degraded');
  assert.equal(degraded.lastStatusCode, 429);
  assert.equal(degraded.consecutiveFailures, 1);
});

test('stale fallback is reported as degraded but usable', () => {
  resetEndpointHealthForTests();
  recordEndpointSuccess('tweet', 'info', { stale: true, warning: 'stale fallback' });
  const health = endpointHealth('tweet:info');
  assert.equal(health.status, 'degraded');
  assert.equal(health.lastStatusCode, 200);
  assert.equal(health.lastErrorCode, 'stale_fallback');
});
