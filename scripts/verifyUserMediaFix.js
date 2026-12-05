// Redacted, read-only checks. Keys stay in process memory; posts/URLs/IDs are not printed.
const gateway=Boolean(process.env.RAPIDAPI_KEY);
const origin=process.env.MEDIA_PROOF_ORIGIN||(gateway?'https://twitter-x-api8.p.rapidapi.com':'http://127.0.0.1:3000');
const headers=gateway?{'x-rapidapi-key':process.env.RAPIDAPI_KEY,'x-rapidapi-host':'twitter-x-api8.p.rapidapi.com'}
 :{'x-rapidapi-proxy-secret':process.env.RAPIDAPI_PROXY_SECRET,'x-rapidapi-user':'internal-media-proof','x-rapidapi-subscription':'PRO'};
if(!gateway&&!process.env.RAPIDAPI_PROXY_SECRET)throw new Error('Existing proxy authentication required');
const layer=gateway?'rapidapi_gateway':process.env.MEDIA_PROOF_LAYER||'deployed_origin';
const identity=await fetch(origin+'/user/info?username=socialistadri',{headers,signal:AbortSignal.timeout(30000)});
const profile=await identity.json();
const identityVerified=identity.ok&&profile.data?.user?.id==='869526979619561480'&&profile.data?.user?.username?.toLowerCase()==='socialistadri';
console.log(JSON.stringify({type:'identity',layer,status:identity.status,reported_identity_verified:identityVerified,reported_media_count:profile.data?.user?.metrics?.media??null}));
if(!identityVerified)process.exit(1);
const rows=[];
for(const[label,id,count]of [
 ['reported_first','869526979619561480','40'],['reported_repeat','869526979619561480','40'],
 ['reported_without_count','869526979619561480',null],['reported_limit_one','869526979619561480','1'],
 ['independent_control_a','44196397','40'],['independent_control_b','11348282','40']
]){
 const url=new URL('/user/media',origin);url.searchParams.set('user_id',id);if(count)url.searchParams.set('count',count);
 const began=performance.now();let row={type:'probe',label,layer};
 try{
  const r=await fetch(url,{headers,signal:AbortSignal.timeout(40000)});const b=await r.json();
  const items=b.data?.items;
  const verified=r.status===200&&Array.isArray(items)&&items.length>0&&new Set(items.map(x=>x.id)).size===items.length
   &&items.every(x=>/^\d{1,19}$/.test(x.id)&&x.author?.id===id&&((Array.isArray(x.media)&&x.media.length>0)
     ||(typeof x.card?.image_url==='string'&&x.card.image_url.startsWith('https://'))))
   &&(!count||items.length<=Number(count))&&b.meta?.cache==='bypass'&&r.headers.get('cache-control')?.includes('no-store');
  row={...row,status:r.status,verified,records:items?.length??null,cache:b.meta?.cache??null,cache_control:r.headers.get('cache-control'),
   error_code:b.error?.code??null,duration_ms:Math.round(performance.now()-began)};
 }catch(e){row={...row,verified:false,error_name:e.name,duration_ms:Math.round(performance.now()-began)};}
 rows.push(row);console.log(JSON.stringify(row));
}
const passed=rows.every(row=>row.verified);
console.log(JSON.stringify({type:'summary',layer,completed_at:new Date().toISOString(),reported_identity_verified:identityVerified,
 checks_passed:passed,total_media_checks:rows.length,rows,scope:'Three account fixtures, repeats, default count and count=1; not all historical media or every future account.'}));
if(!passed)process.exitCode=1;
