// This controls customer response reuse, not quota/cooldown/header state.
export function responseCachingEnabled() {
  return !['false','0','no','off'].includes(String(process.env.READ_THROUGH_CACHE_ENABLED || 'true').toLowerCase());
}

const OFF = ['false', '0', 'no', 'off'];

// Suffix on every public response cache key. Readers and writers must agree, so
// it lives here rather than being spelled out in each of them — the worker and
// the API had drifted apart, and the worker's entries were unreadable.
export const RESPONSE_CACHE_VERSION = ':reliability-v4';

// Serving a slightly-old copy when upstream is exhausted is a different trade
// from reusing responses on the happy path, and it used to be impossible to have
// one without the other. Read-through caching changes what every successful
// request returns and how it bills; the stale fallback changes only what happens
// when a request would otherwise fail with a 503.
//
// Off by default, so the live-only policy set on 2026-10-30 stands until someone
// opts in. Full response caching implies it.
export function staleFallbackEnabled() {
  const value = process.env.STALE_FALLBACK_ENABLED;
  if (value === undefined || value === '') return responseCachingEnabled();
  return !OFF.includes(String(value).toLowerCase());
}

// How old a stale answer may be before it is better to fail honestly. Deliberately
// short: a customer can reason about "up to two minutes behind", but an hour-old
// timeline presented as current is a correctness problem, not a courtesy.
// STALE_CACHE_MAX_TTL_SECONDS remains the hard ceiling on this.
export function staleMaxAgeSeconds() {
  const value = Number(process.env.STALE_IF_ERROR_SECONDS);
  return Number.isFinite(value) && value > 0 ? value : 120;
}
