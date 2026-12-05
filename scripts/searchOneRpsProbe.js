// Bounded 30-second production read test. No credentials or result content logged.
const base = process.env.SEARCH_AUDIT_BASE_URL || 'http://127.0.0.1:3000';
const headers = {
  'x-rapidapi-proxy-secret': process.env.RAPIDAPI_PROXY_SECRET,
  'x-rapidapi-user': 'internal-search-one-rps-probe'
};
const queries = ['OpenAI', 'football', 'space', 'from:OpenAI', 'from:NASA'];
const started = performance.now();
const pending = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
for (let i = 0; i < 30; i += 1) {
  await sleep(Math.max(0, started + i * 1000 - performance.now()));
  pending.push((async () => {
    const at = performance.now();
    try {
      const url = new URL('/search', base);
      url.searchParams.set('q', queries[i % queries.length]);
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
      const body = await response.json();
      return { status: response.status, count: body.data?.items?.length || 0,
        cache: body.meta?.cache, error: body.error?.code, ms: Math.round(performance.now() - at) };
    } catch (error) { return { error: error.name, ms: Math.round(performance.now() - at) }; }
  })());
}
const results = await Promise.all(pending);
const times = results.map((r) => r.ms).sort((a, b) => a - b);
const percentile = (fraction) => times[Math.ceil(times.length * fraction) - 1];
const accountData = await fetch(new URL('/accounts/stats', base), { headers }).then((r) => r.json());
const quotas = (accountData.accounts || []).map((a) => a.operationRateLimits?.SearchTimeline).filter(Boolean);
console.log(JSON.stringify({
  generated_at: new Date().toISOString(), scope: 'public origin; 30-second sample during existing customer traffic',
  scheduled_rps: 1, requests: results.length, elapsed_ms: Math.round(performance.now() - started),
  successes: results.filter((r) => r.status === 200 && r.count > 0 && r.cache === 'bypass').length,
  statuses: results.reduce((out, r) => (out[r.status || r.error] = (out[r.status || r.error] || 0) + 1, out), {}),
  latency_ms: { average: Math.round(times.reduce((a, b) => a + b, 0) / times.length),
    p50: percentile(0.5), p95: percentile(0.95), max: times.at(-1) },
  quotas: { observed_accounts: quotas.length, limits: [...new Set(quotas.map((q) => q.limit))],
    observed_windows_seconds: [...new Set(quotas.map((q) => q.observed_window_seconds).filter(Boolean))],
    remaining_snapshot: quotas.map((q) => q.remaining) }, results
}));
if (results.some((r) => r.status !== 200 || r.count === 0 || r.cache !== 'bypass')) process.exitCode = 1;
