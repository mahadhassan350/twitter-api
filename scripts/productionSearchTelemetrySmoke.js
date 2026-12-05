// Run inside the production API container. Never prints credentials, queries, or response bodies.
const origin = process.env.SEARCH_SMOKE_ORIGIN || 'http://127.0.0.1:3000';
const secret = process.env.RAPIDAPI_PROXY_SECRET;
if (!secret) throw new Error('RAPIDAPI_PROXY_SECRET is missing');

const routes = [
  '/search',
  '/explore/search-twitter',
  '/explore/search-twitter-v2',
  '/explore/search-twitter-v3',
  '/explore/autocomplete'
];

const headers = {
  'x-rapidapi-proxy-secret': secret,
  'x-rapidapi-user': 'internal-search-telemetry-smoke',
  'x-rapidapi-subscription': 'BASIC'
};

const results = [];
for (const route of routes) {
  const url = new URL(route, origin);
  url.searchParams.set('q', 'OpenAI');
  const started = performance.now();
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
  const data = await response.json();
  results.push({
    route,
    status: response.status,
    elapsed_ms: Math.round(performance.now() - started),
    result_count: data.meta?.result_count ?? data.data?.items?.length ?? null,
    cache: data.meta?.cache ?? null,
    error_code: data.error?.code ?? null
  });
}

const metricsResponse = await fetch(new URL('/metrics', origin), { signal: AbortSignal.timeout(15_000) });
if (!metricsResponse.ok) throw new Error(`Metrics returned HTTP ${metricsResponse.status}`);
const snapshot = await metricsResponse.json();
const counters = Object.fromEntries(Object.entries(snapshot.counters || {})
  .filter(([key]) => key.startsWith('search_')));
const latencies = Object.fromEntries(Object.entries(snapshot.latencies || {})
  .filter(([key]) => key.startsWith('search_')));

console.log(JSON.stringify({
  checked_at: new Date().toISOString(),
  metrics_started_at: snapshot.started_at,
  routes: results,
  counters,
  latencies
}));

if (results.some((result) => result.status !== 200 || result.result_count < 1 || result.cache !== 'bypass')) {
  process.exitCode = 1;
}
