// Aggregate runtime evidence only; no identities, keys, queries or raw metrics.
const r=await fetch('http://127.0.0.1:3000/metrics',{headers:{
  'x-rapidapi-proxy-secret':process.env.RAPIDAPI_PROXY_SECRET,
  'x-rapidapi-user':'internal-batch-read-status','x-rapidapi-subscription':'PRO'
},signal:AbortSignal.timeout(10000)});
if(!r.ok)throw new Error(`Metrics returned ${r.status}`);
const m=await r.json();
console.log(JSON.stringify({measured_at:new Date().toISOString(),metrics_started_at:m.started_at,
  counters:Object.fromEntries(Object.entries(m.counters||{}).filter(([k])=>k.startsWith('batch_x_web_')&&k.includes('operation=Followers'))),
  latencies:Object.fromEntries(Object.entries(m.latencies||{}).filter(([k])=>k.startsWith('batch_x_web_')&&k.includes('operation=Followers')))}));
