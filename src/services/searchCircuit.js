import { getCache, setCache } from './cache.js';
import { incrementMetric } from './metrics.js';

const operation = 'SearchTimeline';
let inFlight = 0;

export async function withSearchPermit(action) {
  const limit = positiveDuration('SEARCH_MAX_IN_FLIGHT', 1);
  if (inFlight >= limit) {
    incrementMetric('search_circuit_rejected_total', { reason: 'concurrency' });
    const retryAt = Date.now() + positiveDuration('SEARCH_BUSY_RETRY_MS', 1000);
    const error = new Error('Search is already using its safe upstream slot. No upstream request was sent; retry shortly.');
    error.statusCode = 503;
    error.code = 'search_capacity_busy';
    error.publicMessage = true;
    error.operationName = operation;
    error.rateLimitResetAt = retryAt;
    error.retryAt = new Date(retryAt).toISOString();
    throw error;
  }
  inFlight += 1;
  try {
    return await action();
  } finally {
    inFlight = Math.max(0, inFlight - 1);
  }
}

export async function assertSearchCircuitClosed() {
  const state = await getCache(circuitKey());
  if (!state || Number(state.until) <= Date.now()) return;
  incrementMetric('search_circuit_rejected_total', { reason: safeReason(state.reason) });
  throw cooldownError(state);
}

export async function openSearchCircuit(cause = {}) {
  const proposedUntil = circuitUntil(cause);
  if (!proposedUntil) return null;

  const existing = await getCache(circuitKey()).catch(() => null);
  const until = Math.max(proposedUntil, Number(existing?.until) || 0);
  const reason = circuitReason(cause);
  const state = { until, reason, operation };
  await setCache(circuitKey(), state, Math.max(1, Math.ceil((until - Date.now()) / 1000)));
  incrementMetric('search_circuit_open_total', { reason });
  return state;
}

export function circuitUntil(cause = {}, now = Date.now()) {
  const advertisedReset = Number(cause.rateLimitResetAt);
  if (cause.code === 'account_pool_exhausted' || cause.code === 'search_account_unavailable') {
    if (Number.isFinite(advertisedReset) && advertisedReset > now) return advertisedReset;
    return now + positiveDuration('SEARCH_RATE_LIMIT_FALLBACK_MS', 15 * 60 * 1000);
  }
  if (Number(cause.statusCode || cause.upstreamStatus) === 404) {
    return now + positiveDuration('SEARCH_OPERATION_COOLDOWN_MS', 15 * 60 * 1000);
  }
  return null;
}

function cooldownError(state) {
  const error = new Error('Search is temporarily at upstream capacity or cooling down. No upstream request was sent; retry after the indicated time.');
  // Capacity used up is "slow down and retry at this time", which is what a 429
  // tells a client; 503 is kept for X refusing search, which is an outage.
  error.statusCode = state.reason === 'capacity' ? 429 : 503;
  error.code = 'search_capacity_cooldown';
  error.publicMessage = true;
  error.operationName = operation;
  error.rateLimitResetAt = Number(state.until);
  error.retryAt = new Date(Number(state.until)).toISOString();
  return error;
}

function circuitReason(cause) {
  const status = Number(cause.statusCode || cause.upstreamStatus);
  if (status === 429 || cause.code === 'account_pool_exhausted' || cause.code === 'search_account_unavailable') return 'capacity';
  if ([401, 403].includes(status)) return 'denied';
  if (status === 404) return 'operation_rejected';
  if (status >= 500) return 'upstream_5xx';
  if (/TIMEOUT|ETIMEDOUT/i.test(String(cause.code || ''))) return 'timeout';
  if (cause.code === 'transaction_header_unavailable') return 'transaction_header';
  return 'transport';
}

function safeReason(value) {
  return ['capacity', 'denied', 'operation_rejected', 'upstream_5xx', 'timeout',
    'transaction_header', 'transport', 'concurrency'].includes(value) ? value : 'other';
}

function positiveDuration(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function circuitKey() {
  return `upstream-circuit:v1:${process.env.SEARCH_CIRCUIT_NAMESPACE || 'production'}:${operation}`;
}
