// Run inside the API container. Reports account selection counts only, never response data or credentials.
const base = 'http://127.0.0.1:3000';
const headers = {
  'x-rapidapi-proxy-secret': process.env.RAPIDAPI_PROXY_SECRET,
  'x-rapidapi-user': 'internal-account-pool-distribution-audit'
};
const expected = Number(process.env.EXPECTED_ACCOUNT_COUNT || 0);
const queries = [
  'OpenAI', 'technology', 'football', 'music', 'science', 'NASA', 'news', 'sports',
  'Istanbul', 'Türkiye', 'weather', 'games', 'movies', 'business', 'space', 'art'
];

async function stats() {
  const response = await fetch(`${base}/accounts/stats`, { headers });
  if (!response.ok) throw new Error(`Account stats returned ${response.status}`);
  return (await response.json()).accounts || [];
}

const before = await stats();
const results = await Promise.all(queries.map(async (query) => {
  const response = await fetch(`${base}/search?q=${encodeURIComponent(query)}`, {
    headers,
    signal: AbortSignal.timeout(25000)
  });
  const body = await response.json().catch(() => ({}));
  return { status: response.status, count: body.data?.items?.length || 0, error: body.error?.code || null };
}));
const after = await stats();
const beforeByKey = new Map(before.map((account) => [account.accountKey, account.requestCount || 0]));
const distribution = after.map((account) => ({
  accountKey: account.accountKey,
  requestDelta: (account.requestCount || 0) - (beforeByKey.get(account.accountKey) || 0),
  cooling: account.cooldownUntil > Date.now()
}));
const allTouched = distribution.length === expected && distribution.every((account) => account.requestDelta > 0);
const allSuccessful = results.every((result) => result.status === 200 && result.count > 0);
console.log(JSON.stringify({
  expected,
  loaded: distribution.length,
  allTouched,
  allSuccessful,
  statusCounts: results.reduce((counts, result) => {
    counts[result.status] = (counts[result.status] || 0) + 1;
    return counts;
  }, {}),
  distribution
}));
process.exit(allTouched && allSuccessful ? 0 : 1);
