// Run inside staging/production. No credentials, follower IDs or opaque cursors are printed.
const origin=process.env.BATCH_PROOF_ORIGIN||`http://127.0.0.1:${process.env.PORT||3000}`;
const headers={'content-type':'application/json','x-rapidapi-proxy-secret':process.env.RAPIDAPI_PROXY_SECRET,
  'x-rapidapi-user':'internal-batch-reliability-proof','x-rapidapi-subscription':'PRO'};
if(!process.env.RAPIDAPI_PROXY_SECRET)throw new Error('Production proxy authentication unavailable.');
const rows=[];
const directId=process.env.BATCH_PROOF_USER_ID;
const usernames=directId?['reported_account']:(process.env.BATCH_PROOF_USERNAMES||'NASA,github,OpenAI').split(',');
const limit=Number(process.env.BATCH_PROOF_LIMIT||5000);
for(const username of usernames){
  const lookup=await fetch(origin+(directId?'/batch/users-by-ids':'/user/info?username='+encodeURIComponent(username)),{
    ...(directId?{method:'POST',body:JSON.stringify({user_ids:[directId],detail:'basic'})}:{}),headers,signal:AbortSignal.timeout(30000)});
  const identity=await lookup.json();
  const profile=directId?identity?.results?.[0]?.user:identity?.data?.user;
  const userId=String(profile?.id||'');
  if(!lookup.ok||!/^\d+$/.test(userId)||(directId?userId!==directId:(profile.username||profile.screen_name||'').toLowerCase()!==username.toLowerCase())){
    console.log(JSON.stringify({username,identity_verified:false,status:lookup.status}));continue;
  }
  let cursor;
  for(let attempt=0;attempt<2;attempt++){
    const began=performance.now();
    const r=await fetch(origin+'/batch/follow-ids',{method:'POST',headers,
      body:JSON.stringify({user_id:userId,kind:'followers',limit,...(cursor?{cursor}:{})}),signal:AbortSignal.timeout(175000)});
    const b=await r.json();
    const row={username,user_id:userId,attempt:attempt+1,resumed:Boolean(cursor),status:r.status,
      duration_ms:Math.round(performance.now()-began),count:b.count??null,
      requested_limit:limit,list_exhausted:b.complete??null,profile_followers_count:profile.followers_count??null,
      exact_ids_verified:r.ok&&b.count===limit&&Array.isArray(b.ids)&&b.ids.length===limit
        &&new Set(b.ids).size===limit&&b.ids.every(i=>/^\d+$/.test(i)),
      available_ids_verified:r.ok&&Array.isArray(b.ids)&&b.count===b.ids.length&&b.count>0&&b.count<=limit
        &&new Set(b.ids).size===b.count&&b.ids.every(i=>/^\d+$/.test(i))&&(b.count===limit||b.complete===true),
      upstream_requests:b.upstream_requests??null,billing_units:b.billing_units??null,
      billing_header:r.headers.get('x-billing-units'),cache_control:r.headers.get('cache-control'),
      error_code:b.error?.code??null,progress_saved:b.error?.progress_saved??false,
      collected_count:b.error?.collected_count??null,
      resume_cursor_present:typeof b.error?.resume_cursor==='string',
      retry_after_seconds:Number(r.headers.get('retry-after'))||null};
    rows.push(row);console.log(JSON.stringify(row));
    if(r.ok)break;
    if(r.status!==429||!b.error?.resume_cursor||attempt>=1)break;
    const retry=Number(r.headers.get('retry-after'));
    if(!Number.isFinite(retry)||retry<=0||retry>120){console.log(JSON.stringify({username,resume_deferred:true,reason:'Retry timing exceeds this bounded proof.'}));break;}
    cursor=b.error.resume_cursor;
    console.log(JSON.stringify({username,waiting_for_retry_seconds:retry}));
    await new Promise(resolve=>setTimeout(resolve,retry*1000+250));
  }
}
console.log(JSON.stringify({type:'summary',completed_at:new Date().toISOString(),layer:origin.startsWith('https:')?'deployed_origin_HTTPS':'deployed_HTTP',
  gateway_verified:false,verified_accounts:[...new Set(rows.filter(r=>r.exact_ids_verified).map(r=>r.username))],rows}));
