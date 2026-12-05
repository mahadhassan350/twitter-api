const observations = new Map();

export function recordEndpointSuccess(domain, endpoint, details = {}) {
  const key = `${domain}:${endpoint}`;
  const previous = observations.get(key);
  observations.set(key, {
    key,
    status: details.stale ? 'degraded' : 'ready',
    lastStatusCode: 200,
    lastErrorCode: details.stale ? 'stale_fallback' : null,
    lastErrorMessage: details.stale ? details.warning || 'Served stale data.' : null,
    lastCheckedAt: new Date().toISOString(),
    consecutiveFailures: details.stale ? (previous?.consecutiveFailures || 0) : 0
  });
}

export function recordEndpointFailure(domain, endpoint, error = {}) {
  const key = `${domain}:${endpoint}`;
  const previous = observations.get(key);
  observations.set(key, {
    key,
    status: 'degraded',
    lastStatusCode: Number(error.statusCode) || 0,
    lastErrorCode: error.code || 'upstream_error',
    lastErrorMessage: error.message || 'Endpoint request failed.',
    lastCheckedAt: new Date().toISOString(),
    consecutiveFailures: (previous?.consecutiveFailures || 0) + 1
  });
}

export function recordEndpointReachable(domain, endpoint, details = {}) {
  const key = `${domain}:${endpoint}`;
  observations.set(key, {
    key,
    status: 'ready',
    lastStatusCode: Number(details.statusCode) || null,
    lastErrorCode: details.code || null,
    lastErrorMessage: details.message || null,
    lastCheckedAt: new Date().toISOString(),
    consecutiveFailures: 0
  });
}

export function endpointHealth(key) {
  return observations.get(key) || {
    key,
    status: 'not_checked',
    lastStatusCode: null,
    lastErrorCode: null,
    lastErrorMessage: null,
    lastCheckedAt: null,
    consecutiveFailures: 0
  };
}

export function endpointHealthSnapshot() {
  return Array.from(observations.values());
}

export function resetEndpointHealthForTests() {
  observations.clear();
}
