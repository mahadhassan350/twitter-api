// Read-only snapshot. Aggregate customer labels before output; never print raw metrics or identities.
const base='http://127.0.0.1:3000';
const headers={'x-rapidapi-proxy-secret':process.env.RAPIDAPI_PROXY_SECRET,'x-rapidapi-user':'internal-incident-read','x-rapidapi-subscription':'PRO'};
const get=async path=>{const r=await fetch(base+path,{headers,signal:AbortSignal.timeout(15000)});if(!r.ok)throw new Error('Diagnostic endpoint returned '+r.status);return r.json()};
const [metrics,pool]=await Promise.all([get('/metrics'),get('/accounts/stats')]);
const known=new Set(globalThis.incidentRoutes||[]),aggregated=new Map();
for(const[key,value]of Object.entries(metrics.counters||{})){
 if(!key.startsWith('http_requests_total{')&&!key.startsWith('http_errors_total{'))continue;
 const labels=Object.fromEntries((key.match(/\{(.*)\}/)?.[1]||'').split(',').map(x=>{const i=x.indexOf('=');return[x.slice(0,i),x.slice(i+1)]}));
 const route=known.has(labels.route)?labels.route:'other';
 const kind=key.startsWith('http_errors_total')?'error':'response';
 const code=/^[\w.-]{1,80}$/.test(labels.code||'')?labels.code:undefined;
 const k=JSON.stringify({kind,route,status:labels.status,...(code?{code}: {})});aggregated.set(k,(aggregated.get(k)||0)+value);
}
const accounts=pool.accounts||[],now=Date.now(),operations={};
for(const a of accounts)for(const[operation,rate]of Object.entries(a.operationRateLimits||{})){
 const row=operations[operation]||={records:0,limits:new Set(),windows:new Set(),fresh_records:0,exhausted_fresh_records:0,total_fresh_remaining:0,cooling_accounts:0};
 row.records++;row.limits.add(rate.limit);if(rate.observed_window_seconds)row.windows.add(rate.observed_window_seconds);
 if(rate.reset_at>now){row.fresh_records++;row.exhausted_fresh_records+=Number(rate.remaining<=0);row.total_fresh_remaining+=Math.max(0,rate.remaining||0)}
 row.cooling_accounts+=Number((a.operationCooldowns?.[operation]||0)>now);
}
console.log(JSON.stringify({measured_at:new Date().toISOString(),metrics_started_at:metrics.started_at,uptime_seconds:metrics.uptime_seconds,
 effective_config:{response_cache_enabled:process.env.READ_THROUGH_CACHE_ENABLED!=='false',acquire_timeout_ms:Number(process.env.X_ACCOUNT_ACQUIRE_TIMEOUT_MS||5000),min_account_interval_ms:Number(process.env.X_ACCOUNT_MIN_INTERVAL_MS||1000),account_pool_limit:process.env.X_ACCOUNT_POOL_LIMIT?Number(process.env.X_ACCOUNT_POOL_LIMIT):null},
 account_count:accounts.length,globally_cooling_accounts:accounts.filter(a=>(a.globalCooldownUntil||0)>now).length,
 operations:Object.fromEntries(Object.entries(operations).map(([k,v])=>[k,{...v,limits:[...v.limits],windows:[...v.windows]}])),
 http_counts:[...aggregated.entries()].map(([key,count])=>({...JSON.parse(key),count})),
 search_counters:Object.fromEntries(Object.entries(metrics.counters||{}).filter(([k])=>k.startsWith('search_')))}));
