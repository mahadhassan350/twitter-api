// Run inside the API container, or supply SEARCH_AUDIT_BASE_URL and auth via env.
// Reports counts and timing only; never prints credentials or returned user/post data.
const base = process.env.SEARCH_AUDIT_BASE_URL || 'http://127.0.0.1:3000';
const headers = process.env.RAPIDAPI_PROXY_SECRET ? {
  'x-rapidapi-proxy-secret': process.env.RAPIDAPI_PROXY_SECRET,
  'x-rapidapi-user': 'internal-search-reliability-audit'
} : {};
const paths = ['/search', '/explore/search-twitter', '/explore/search-twitter-v2',
  '/explore/search-twitter-v3', '/explore/autocomplete'];

async function check(path, q, expected, fixture) {
  const started = performance.now();
  try {
    const url = new URL(path, base);
    if (q !== null) url.searchParams.set('q', q);
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
    const body = await response.json();
    const items = body.data?.items || [];
    const realItems = items.length > 0 && body.data?.source === 'x_graphql'
      && items.every((item) => item.type === 'tweet'
        ? /^\d+$/.test(item.id) && Boolean(item.text)
        : item.type === 'user' ? /^\d+$/.test(item.id) && Boolean(item.username)
          : Boolean(item.id || item.name || item.text || item.symbol));
    const passed = response.status === expected
      && response.headers.get('cache-control')?.includes('no-store')
      && (expected === 200 ? realItems && body.meta?.cache === 'bypass'
        : expected === 404 ? body.error?.code === 'no_search_results' : body.error?.code === 'bad_request');
    return {
      path, fixture, status: response.status, count: items.length,
      cache: body.meta?.cache, no_store: response.headers.get('cache-control')?.includes('no-store'),
      error: body.error?.code, elapsed_ms: Math.round(performance.now() - started), passed
    };
  } catch (error) {
    return { path, fixture, error: error.name, elapsed_ms: Math.round(performance.now() - started), passed: false };
  }
}

const results = [];
for (const path of paths) results.push(await check(path, 'OpenAI', 200, 'common'));
for (const path of paths) results.push(await check(path, 'zzzznotarealresultqwy92387', 404, 'no_match'));
results.push(...await Promise.all(['space', 'football', 'from:OpenAI']
  .map((q) => check('/search', q, 200, 'concurrent_distinct_query'))));
results.push(await check('/search', null, 400, 'missing_query'));

const metrics = await fetch(new URL('/metrics', base), { headers }).then((r) => r.json());
const accountData = await fetch(new URL('/accounts/stats', base), { headers }).then((r) => r.json());
const transactionData = await fetch(new URL('/transaction-headers/stats', base), { headers }).then((r) => r.json());
const accounts = accountData.accounts || [];
console.log(JSON.stringify({
  generated_at: new Date().toISOString(), base, total: results.length,
  passed: results.filter((result) => result.passed).length, results,
  phases: Object.fromEntries(Object.entries(metrics.latencies || {}).filter(([key]) => key.startsWith('search_phase_'))),
  accounts: {
    loaded: accounts.length, cooling: accounts.filter((a) => a.cooldownUntil > Date.now()).length,
    preserved_cooldowns_skipped: accounts.filter((a) =>
      Object.values(a.operationCooldowns || {}).some((until) => until > Date.now()) && !a.requestCount).length
  },
  transaction_generation: (transactionData.transaction_headers || []).map((operation) => ({
    operation: operation.operationName,
    local_successes: operation.localGenerator?.successes,
    local_failures: operation.localGenerator?.failures,
    browser_failures: operation.browserFleet?.reduce((sum, browser) => sum + (browser.failures || 0), 0)
  }))
}));
if (results.some((result) => !result.passed)) process.exitCode = 1;
