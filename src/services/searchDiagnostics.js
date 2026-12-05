import { incrementMetric, observeLatency } from './metrics.js';

const searchEndpoints = new Set(['search', 'autocomplete']);

export const searchRoutePaths = new Set([
  '/search',
  '/explore/search-twitter',
  '/explore/search-twitter-v2',
  '/explore/search-twitter-v3',
  '/explore/autocomplete'
]);

export function isSearchOperation(domain, endpoint) {
  return domain === 'search' && searchEndpoints.has(endpoint);
}

export async function measureSearchPhase(domain, endpoint, phase, operation) {
  if (!isSearchOperation(domain, endpoint)) return operation();
  const started = performance.now();
  try {
    return await operation();
  } catch (error) {
    if (phase === 'account_wait') {
      incrementMetric('search_account_acquire_failures_total', {
        endpoint,
        reason: error.code === 'search_account_unavailable' ? 'unavailable' : 'other'
      });
    }
    throw error;
  } finally {
    observeLatency('search_phase_duration_ms', { endpoint, phase }, performance.now() - started);
  }
}

export function recordSearchAttempt(domain, endpoint) {
  if (!isSearchOperation(domain, endpoint)) return;
  incrementMetric('search_upstream_attempts_total', { endpoint });
}

export function recordSearchUpstreamResponse(domain, endpoint, statusCode) {
  if (!isSearchOperation(domain, endpoint)) return;
  const status = [200, 401, 403, 404, 429].includes(statusCode)
    ? String(statusCode)
    : statusCode >= 500 && statusCode < 600 ? '5xx' : 'other';
  incrementMetric('search_upstream_responses_total', { endpoint, status });
}

export function recordSearchRetry(domain, endpoint, reason) {
  if (!isSearchOperation(domain, endpoint)) return;
  incrementMetric('search_retries_total', { endpoint, reason });
}

export function searchRetryReason(error = {}) {
  if (error.statusCode === 401 || error.statusCode === 403) return 'auth_rejected';
  if (error.statusCode === 429) return 'rate_limited';
  if (error.statusCode === 404) return 'upstream_not_found';
  if (Number(error.statusCode) >= 500) return 'upstream_5xx';
  if (new Set(['UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_CONNECT_TIMEOUT', 'ETIMEDOUT'])
    .has(error.code)) return 'timeout';
  if (error.code === 'ECONNRESET') return 'transport';
  return 'other';
}
