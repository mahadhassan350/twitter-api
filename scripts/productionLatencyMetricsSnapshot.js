// Fetches and reduces the running API's metrics without printing customer IDs or response data.
const response = await fetch('http://127.0.0.1:3000/metrics', { signal: AbortSignal.timeout(15_000) });
if (!response.ok) throw new Error(`Metrics returned HTTP ${response.status}`);
const snapshot = await response.json();
const spec = JSON.parse(await (await import('node:fs/promises')).readFile('/tmp/openapi.rapidapi.json', 'utf8'));
const publishedRoutes = new Set(Object.keys(spec.paths));
const routes = new Map();
const phases = [];
const errors = [];

for (const [key, value] of Object.entries(snapshot.latencies || {})) {
  if (key.startsWith('search_phase_duration_ms')) {
    phases.push({
      endpoint: /endpoint=([^,}]+)/.exec(key)?.[1] || null,
      phase: /phase=([^,}]+)/.exec(key)?.[1] || null,
      ...value
    });
  }
  if (!key.startsWith('http_request_duration_ms')) continue;
  const route = /route=([^,}]+)/.exec(key)?.[1];
  const status = Number(/status=([^,}]+)/.exec(key)?.[1]);
  const customer = /customer=([^,}]+)/.exec(key)?.[1] || '';
  if (!publishedRoutes.has(route) || customer.includes('internal-latency-audit')) continue;
  const group = routes.get(route) || { route, requests: 0, successes: 0, errors: 0, statuses: {}, weighted_sum_ms: 0, max_cohort_p95_ms: 0 };
  group.requests += value.count;
  if (status < 400) group.successes += value.count;
  else group.errors += value.count;
  group.statuses[status] = (group.statuses[status] || 0) + value.count;
  group.weighted_sum_ms += value.count * value.avg_ms;
  group.max_cohort_p95_ms = Math.max(group.max_cohort_p95_ms, value.p95_ms);
  routes.set(route, group);
}

for (const [key, count] of Object.entries(snapshot.counters || {})) {
  if (!key.startsWith('http_errors_total')) continue;
  const route = /route=([^,}]+)/.exec(key)?.[1];
  if (!publishedRoutes.has(route)) continue;
  errors.push({
    route,
    code: /code=([^,}]+)/.exec(key)?.[1] || null,
    status: Number(/status=([^,}]+)/.exec(key)?.[1]),
    count
  });
}

console.log(JSON.stringify({
  measured_at: new Date().toISOString(),
  metrics_started_at: snapshot.started_at,
  uptime_seconds: snapshot.uptime_seconds,
  routes: [...routes.values()].map(({ weighted_sum_ms, ...entry }) => ({
    ...entry,
    mean_ms: Math.round(weighted_sum_ms / entry.requests)
  })).sort((a, b) => a.route.localeCompare(b.route)),
  search_phases: phases,
  error_events: errors.sort((a, b) => b.count - a.count)
}));
