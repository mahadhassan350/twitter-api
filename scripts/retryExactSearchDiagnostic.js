// Replays one reported customer query without printing returned post data or credentials.
const base = 'http://127.0.0.1:3000';
const headers = {
  'x-rapidapi-proxy-secret': process.env.RAPIDAPI_PROXY_SECRET,
  'x-rapidapi-user': 'internal-exact-search-diagnostic'
};
const query = '(from:diz__zee OR from:TeddyinMedia OR from:martiano OR from:XaireBlanco OR from:iiiichigo_chan OR from:Bearlovesbull OR from:hoatanhoano OR from:zahragr8r OR from:AMannhaft OR from:TShirtnJeans2 OR from:aitrackerbot OR from:dummerspast39 OR from:0xSrM3ta OR from:Beaver_0x OR from:gemnuna OR from:AndrewM61370616 OR from:whaleyxbt OR from:heyartzy OR from:Iris97w OR from:simoncase78) -filter:replies -filter:retweets min_faves:25 since_time:1792094400 until_time:1792180800 max_id:2110863321716936905';
const attempts = Number(process.env.SEARCH_DIAGNOSTIC_ATTEMPTS || 4);

async function accountSnapshot() {
  const body = await fetch(`${base}/accounts/stats`, { headers }).then((response) => response.json());
  const now = Date.now();
  return (body.accounts || []).map((account) => ({
    accountKey: account.accountKey,
    requests: account.requestCount || 0,
    searchCooldown: (account.operationCooldowns?.SearchTimeline || 0) > now,
    globalCooldown: (account.globalCooldownUntil || 0) > now
  }));
}

const before = await accountSnapshot();
const results = [];
for (let index = 0; index < attempts; index += 1) {
  const started = performance.now();
  const url = new URL('/search', base);
  url.searchParams.set('product', 'Latest');
  url.searchParams.set('q', query);
  try {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(25000) });
    const body = await response.json().catch(() => ({}));
    results.push({
      attempt: index + 1,
      status: response.status,
      error: body.error?.code || null,
      count: body.data?.items?.length || 0,
      elapsedMs: Math.round(performance.now() - started)
    });
  } catch (error) {
    results.push({ attempt: index + 1, transportError: error.name, elapsedMs: Math.round(performance.now() - started) });
  }
}
const after = await accountSnapshot();
const beforeByKey = new Map(before.map((account) => [account.accountKey, account]));
const accountChanges = after.map((account) => ({
  accountKey: account.accountKey,
  requestDelta: account.requests - (beforeByKey.get(account.accountKey)?.requests || 0),
  newSearchCooldown: account.searchCooldown && !beforeByKey.get(account.accountKey)?.searchCooldown,
  newGlobalCooldown: account.globalCooldown && !beforeByKey.get(account.accountKey)?.globalCooldown
})).filter((account) => account.requestDelta || account.newSearchCooldown || account.newGlobalCooldown);

console.log(JSON.stringify({ attempts, results, accountChanges }));
