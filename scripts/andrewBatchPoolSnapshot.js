// Read existing runtime stats only. Never emit account identities or unfiltered metrics.
const origin=`http://127.0.0.1:${process.env.PORT||3000}`;
const headers={'x-rapidapi-proxy-secret':process.env.RAPIDAPI_PROXY_SECRET,
  'x-rapidapi-user':'internal-andrew-pool-diagnostic','x-rapidapi-subscription':'PRO'};
async function read(path){const r=await fetch(origin+path,{headers,signal:AbortSignal.timeout(10000)});if(!r.ok)throw new Error(`${path} returned ${r.status}`);return r.json();}
const now=Date.now();
const stats=await read('/accounts/stats');
const accounts=stats.accounts||[];
const rates=accounts.map(a=>a.operationRateLimits?.Followers).filter(Boolean);
const metrics=await read('/metrics');
const rateRemaining=rates.map(r=>r.remaining).filter(Number.isFinite);
const resetSeconds=rates.map(r=>Math.max(0,Math.ceil((r.reset_at-now)/1000))).filter(Number.isFinite);
const summary={measured_at:new Date().toISOString(),metrics_started_at:metrics.started_at,
  account_count:accounts.length,followers_rate_records:rates.length,
  followers_limits:[...new Set(rates.map(r=>r.limit))],
  followers_remaining_min:rateRemaining.length?Math.min(...rateRemaining):null,
  followers_remaining_max:rateRemaining.length?Math.max(...rateRemaining):null,
  followers_future_resets:resetSeconds.filter(s=>s>0).length,
  followers_min_positive_reset_seconds:resetSeconds.filter(s=>s>0).length?Math.min(...resetSeconds.filter(s=>s>0)):null,
  followers_cooling_accounts:accounts.filter(a=>(a.operationCooldowns?.Followers||0)>now).length,
  globally_cooling_accounts:accounts.filter(a=>(a.globalCooldownUntil||0)>now).length,
  accounts_with_last_429:accounts.filter(a=>a.lastStatus===429).length,
  last_429_with_fresh_followers_rate_headers:accounts.filter(a=>a.lastStatus===429
    &&a.operationRateLimits?.Followers?.observed_at>=(a.lastFailureAt||0)-1000).length,
  last_429_with_older_followers_rate_headers:accounts.filter(a=>a.lastStatus===429
    &&a.operationRateLimits?.Followers?.observed_at<(a.lastFailureAt||0)-1000).length,
  configured_pool_offset:Number(process.env.X_ACCOUNT_POOL_OFFSET||0),
  configured_pool_limit:process.env.X_ACCOUNT_POOL_LIMIT?Number(process.env.X_ACCOUNT_POOL_LIMIT):null,
  min_interval_ms:Number(process.env.X_ACCOUNT_MIN_INTERVAL_MS||1000),
  batch_rate_reserve:Number(process.env.BATCH_X_RATE_RESERVE||10),
  counters:Object.fromEntries(Object.entries(metrics.counters||{}).filter(([k])=>k.startsWith('batch_x_web_')&&k.includes('operation=Followers')))};
console.log(JSON.stringify(summary));
