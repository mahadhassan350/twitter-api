// The stale fallback answers a request that would otherwise 503 with a recent
// copy. It used to be inseparable from read-through caching, which changes what
// every successful request returns and how it bills — so these tests pin that it
// is independent, off by default, and bounded to a short, declared age.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  RESPONSE_CACHE_VERSION,
  responseCachingEnabled,
  staleFallbackEnabled,
  staleMaxAgeSeconds
} from '../src/services/responseCachePolicy.js';

function withEnv(settings, run) {
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  // Assigning undefined to process.env stores the string "undefined"; unset means delete.
  for (const [key, value] of Object.entries(settings)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('the live-only policy stands until someone opts in', () => {
  withEnv({ READ_THROUGH_CACHE_ENABLED: 'false', STALE_FALLBACK_ENABLED: undefined }, () => {
    assert.equal(responseCachingEnabled(), false);
    assert.equal(staleFallbackEnabled(), false,
      'turning caching off must not quietly leave stale answers enabled');
  });
});

test('the stale fallback can be enabled without enabling response caching', () => {
  withEnv({ READ_THROUGH_CACHE_ENABLED: 'false', STALE_FALLBACK_ENABLED: 'true' }, () => {
    assert.equal(responseCachingEnabled(), false,
      'every successful request still goes upstream, so freshness and billing are unchanged');
    assert.equal(staleFallbackEnabled(), true);
  });
});

test('full response caching implies the stale fallback', () => {
  withEnv({ READ_THROUGH_CACHE_ENABLED: 'true', STALE_FALLBACK_ENABLED: undefined }, () => {
    assert.equal(staleFallbackEnabled(), true);
  });
});

test('stale answers are bounded to two minutes unless configured otherwise', () => {
  withEnv({ STALE_IF_ERROR_SECONDS: undefined }, () => {
    assert.equal(staleMaxAgeSeconds(), 120,
      'an hour-old timeline presented as current is a correctness problem');
  });
  withEnv({ STALE_IF_ERROR_SECONDS: '300' }, () => {
    assert.equal(staleMaxAgeSeconds(), 300);
  });
  // Nonsense values fall back to the safe default rather than disabling the bound.
  withEnv({ STALE_IF_ERROR_SECONDS: '0' }, () => assert.equal(staleMaxAgeSeconds(), 120));
  withEnv({ STALE_IF_ERROR_SECONDS: 'abc' }, () => assert.equal(staleMaxAgeSeconds(), 120));
});

test('one cache key version is shared, so writers and readers cannot drift', () => {
  assert.equal(RESPONSE_CACHE_VERSION, ':reliability-v4');
  assert.match(RESPONSE_CACHE_VERSION, /^:/);
});
