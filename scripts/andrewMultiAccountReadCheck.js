// Production HTTP diagnostic. Start each collection without a continuation cursor.
// Report only public test identities, counts, timing, errors and cache/billing metadata.
import {readFile} from 'node:fs/promises';
const origin=`http://127.0.0.1:${process.env.PORT||3000}`;
if(!process.env.RAPIDAPI_PROXY_SECRET)throw new Error('Production proxy authentication unavailable.');
const headers={'content-type':'application/json','x-rapidapi-proxy-secret':process.env.RAPIDAPI_PROXY_SECRET,
  'x-rapidapi-user':'internal-andrew-multiaccount-diagnostic','x-rapidapi-subscription':'PRO'};
const rows=[];
const source=await readFile('./src/services/batchWebX.js','utf8');
const collector=source.slice(source.indexOf('async collectIds('),source.indexOf('async lookupProfiles('));
console.log(JSON.stringify({type:'scope',layer:'deployed_origin_HTTP',gateway_verified:false,
  collection_starts_without_cursor:true,collection_calls_graphql:collector.includes('await graphql('),
  collection_reads_profile_cache:collector.includes('readProfile('),
  collection_reads_cursor_only_if_supplied:/if\s*\(cursor\)/.test(collector)}));
async function call(label,path,payload) {
  const began=performance.now();
  const row={type:'request',check:label,path,method:payload?'POST':'GET'};
  let body;
  try{
    const r=await fetch(origin+path,{method:row.method,headers,
      body:payload?JSON.stringify(payload):undefined,signal:AbortSignal.timeout(180000)});
    body=await r.json();
    Object.assign(row,{http_status:r.status,duration_ms:Math.round(performance.now()-began),
      cache_control:r.headers.get('cache-control'),cache:body?.meta?.cache??body?.cache??null,
      count:body?.count??null,distinct_ids:Array.isArray(body?.ids)?new Set(body.ids).size:null,
      valid_numeric_ids:Array.isArray(body?.ids)?body.ids.every(id=>/^\d+$/.test(id)):null,
      upstream_requests:body?.upstream_requests??null,billing_units:body?.billing_units??null,
      error_code:body?.error?.code??null,error_message:body?.error?.message??null,
      upstream_status:body?.error?.upstream_status??null,request_id:body?.error?.request_id??null});
    if(payload)Object.assign(row,{requested:payload.limit,no_cursor:!Object.hasOwn(payload,'cursor'),
      exact_count_verified:r.status===200&&Array.isArray(body?.ids)&&body.ids.length===payload.limit
        &&body.count===payload.limit&&new Set(body.ids).size===payload.limit&&body.ids.every(id=>/^\d+$/.test(id)),
      live_upstream_calls_reported:Number.isInteger(body?.upstream_requests)&&body.upstream_requests>0});
  }catch(e){Object.assign(row,{error:e.name,duration_ms:Math.round(performance.now()-began)});}
  rows.push(row);return{row,body};
}
const fixtures=[];
for(const username of ['NASA','github','OpenAI']){
  const {row,body}=await call(`${username}_identity`,'/user/info?username='+encodeURIComponent(username));
  const u=body?.data?.user;
  const actual=u?.username||u?.screen_name;
  const userId=String(u?.id||'');
  row.identity_verified=row.http_status===200&&/^\d+$/.test(userId)&&typeof actual==='string'&&actual.toLowerCase()===username.toLowerCase();
  if(row.identity_verified)fixtures.push({username,userId});
  console.log(JSON.stringify(row));
}
// Three small fresh probes first, then three independent full 5,000-ID requests.
for(const limit of [100,5000])for(const {username,userId}of fixtures){
  const {row}=await call(`${username}_followers_${limit}`,'/batch/follow-ids',{user_id:userId,kind:'followers',limit});
  row.username=username;console.log(JSON.stringify(row));
}
const {row}=await call('andrew_exact_recheck','/batch/follow-ids',{user_id:'987654321',kind:'followers',limit:5000});
console.log(JSON.stringify(row));
console.log(JSON.stringify({type:'summary',completed_at:new Date().toISOString(),fixtures_verified:fixtures.length,
  full_collections_verified:rows.filter(r=>r.requested===5000&&r.check!=='andrew_exact_recheck'&&r.exact_count_verified).length,rows}));
