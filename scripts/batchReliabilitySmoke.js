const origin='http://127.0.0.1:3000';
const headers={'content-type':'application/json','x-rapidapi-proxy-secret':process.env.RAPIDAPI_PROXY_SECRET,
  'x-rapidapi-user':'internal-batch-reliability-smoke','x-rapidapi-subscription':'PRO'};
const rows=[];
async function call(path,payload){
  const start=performance.now();
  try{
    const r=await fetch(origin+path,{method:payload?'POST':'GET',headers,body:payload?JSON.stringify(payload):undefined,signal:AbortSignal.timeout(40000)});
    const b=await r.json();
    const values=b?.data?.items??b?.results??b?.relationships;
    const row={path:path.split('?')[0],status:r.status,duration_ms:Math.round(performance.now()-start),
      count:Array.isArray(values)?values.length:null,error_code:b.error?.code??null,
      upstream_status:b.error?.upstream_status??null,upstream_requests:b.upstream_requests??null,
      billing_units:b.billing_units??null,cache:b?.meta?.cache??b?.cache??null,
      explicit_flags:Array.isArray(b.relationships)?b.relationships.every(x=>typeof x.following==='boolean'&&typeof x.followed_by==='boolean'):undefined,
      full_profiles:Array.isArray(b.results)?b.results.every(x=>x.user?.id===x.id&&typeof x.user.followers_count==='number'&&typeof x.user.friends_count==='number'):undefined};
    rows.push(row);console.log(JSON.stringify(row));
  }catch(e){const row={path:path.split('?')[0],error:e.name};rows.push(row);console.log(JSON.stringify(row));}
}
await call('/batch/users-by-ids',{user_ids:['11348282','13334762'],detail:'full'});
await call('/batch/relationships',{source_user_id:'11348282',target_user_ids:['13334762','4398626122']});
for(const path of ['/search','/explore/search-twitter','/explore/search-twitter-v2','/explore/search-twitter-v3','/explore/autocomplete']){
  await call(path+'?q='+encodeURIComponent(path.endsWith('v3')||path.endsWith('autocomplete')?'NASA':'from:NASA'));
}
console.log(JSON.stringify({type:'summary',completed_at:new Date().toISOString(),rows}));
