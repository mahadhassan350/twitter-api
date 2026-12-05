import assert from 'node:assert/strict';
import test from 'node:test';

import {
  isSearchOperation,
  measureSearchPhase,
  recordSearchAttempt,
  recordSearchRetry,
  recordSearchUpstreamResponse,
  searchRetryReason,
  searchRoutePaths
} from '../src/services/searchDiagnostics.js';
import { metricsSnapshot, resetMetricsForTests } from '../src/services/metrics.js';

test('search telemetry uses bounded labels and never records query or account data', async () => {
  resetMetricsForTests();
  assert.equal(searchRoutePaths.size, 5);
  assert.equal(isSearchOperation('search', 'search'), true);
  assert.equal(isSearchOperation('search', 'autocomplete'), true);
  assert.equal(isSearchOperation('search', 'trends'), false);

  recordSearchAttempt('search', 'search');
  recordSearchUpstreamResponse('search', 'search', 429);
  recordSearchUpstreamResponse('search', 'search', 599);
  recordSearchRetry('search', 'search', searchRetryReason({ statusCode: 429 }));
  await measureSearchPhase('search', 'search', 'upstream_http', async () => 'ok');
  recordSearchAttempt('user', 'info');

  const snapshot = metricsSnapshot();
  assert.equal(snapshot.counters['search_upstream_attempts_total{endpoint=search}'], 1);
  assert.equal(snapshot.counters['search_upstream_responses_total{endpoint=search,status=429}'], 1);
  assert.equal(snapshot.counters['search_upstream_responses_total{endpoint=search,status=5xx}'], 1);
  assert.equal(snapshot.counters['search_retries_total{endpoint=search,reason=rate_limited}'], 1);
  assert.equal(snapshot.latencies['search_phase_duration_ms{endpoint=search,phase=upstream_http}'].count, 1);
  assert.equal(Object.keys(snapshot.counters).some((key) => key.includes('user')), false);
});

test('search retry reasons distinguish auth, stale operation, rate limit, and timeout', () => {
  assert.equal(searchRetryReason({ statusCode: 403 }), 'auth_rejected');
  assert.equal(searchRetryReason({ statusCode: 404 }), 'upstream_not_found');
  assert.equal(searchRetryReason({ statusCode: 429 }), 'rate_limited');
  assert.equal(searchRetryReason({ statusCode: 503 }), 'upstream_5xx');
  assert.equal(searchRetryReason({ code: 'UND_ERR_HEADERS_TIMEOUT' }), 'timeout');
  assert.equal(searchRetryReason({ code: 'ECONNRESET' }), 'transport');
});

test('failed account acquisition is counted without changing the error', async () => {
  resetMetricsForTests();
  const error = Object.assign(new Error('unavailable'), { code: 'search_account_unavailable' });
  await assert.rejects(measureSearchPhase('search', 'search', 'account_wait', async () => {
    throw error;
  }), (actual) => actual === error);
  assert.equal(metricsSnapshot().counters[
    'search_account_acquire_failures_total{endpoint=search,reason=unavailable}'
  ], 1);
});
