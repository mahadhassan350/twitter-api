// Read-only redacted verification. Sequential repeats deliberately use identical URLs.
import {assess} from './auditDeployedSemantics.js';
const gateway=Boolean(process.env.RAPIDAPI_KEY);
const origin=process.env.FRESH_PROOF_ORIGIN||(gateway?'https://twitter-x-api8.p.rapidapi.com':'http://127.0.0.1:3000');
const headers=gateway?{'x-rapidapi-key':process.env.RAPIDAPI_KEY,'x-rapidapi-host':'twitter-x-api8.p.rapidapi.com'}
 :{'x-rapidapi-proxy-secret':process.env.RAPIDAPI_PROXY_SECRET,'x-rapidapi-user':'internal-fresh-response-proof','x-rapidapi-subscription':'PRO'};
headers['content-type']='application/json';
if(!gateway&&!process.env.RAPIDAPI_PROXY_SECRET)throw new Error('Existing authentication required');
const layer=gateway?'rapidapi_gateway':process.env.FRESH_PROOF_LAYER||'deployed_origin';
const rows=[];
async function call(path,input,label,{method='GET',redirect=false}={}){
 const url=new URL(path,origin);if(method==='GET')for(const[k,v]of Object.entries(input))url.searchParams.set(k,String(v));
 const row={type:'probe',path,label,layer};let body;
 try{
  const r=await fetch(url,{method,headers,body:method==='GET'?undefined:JSON.stringify(input),redirect:'manual',signal:AbortSignal.timeout(65000)});
  row.status=r.status;row.no_store=r.headers.get('cache-control')?.includes('no-store')===true;
  if(redirect){
   let destination;try{destination=new URL(r.headers.get('location'))}catch{}
   row.data_verified=[301,302,303,307,308].includes(r.status)&&destination?.protocol==='https:'&&['pbs.twimg.com','video.twimg.com'].includes(destination.hostname);
   row.policy_verified=row.no_store;
  }else{
   try{body=await r.json()}catch{}
   row.cache=body?.meta?.cache||body?.cache||null;
   row.error_code=body?.error?.code||null;row.upstream_requests=body?.upstream_requests;
   row.billing_units=body?.billing_units;row.billing_header=r.headers.get('x-billing-units');
   const assessment=assess(path,body,input);row.data_verdict=assessment.verdict;row.records=assessment.records;
   row.data_verified=r.status===200&&assessment.verdict==='data_verified';
   row.policy_verified=row.no_store&&(r.status!==200||row.cache==='bypass');
   if(path==='/batch/users-by-ids'&&r.status===200){
    row.fresh_batch_work=Number(row.upstream_requests)>0&&Number(row.billing_units)===Number(row.upstream_requests)
     &&Number(row.billing_header)===Number(row.billing_units);
    row.policy_verified=row.policy_verified&&row.fresh_batch_work;
   }
  }
 }catch(e){row.error_name=e.name;row.policy_verified=false;row.data_verified=false;}
 rows.push(row);console.log(JSON.stringify(row));return body;
}
await call('/user/info',{username:'NASA'},'profile_first');
await call('/user/info',{username:'NASA'},'profile_repeat');
const timeline=await call('/user/timeline',{user_id:'11348282',count:5},'timeline');
await call('/user/followers-ids',{user_id:'11348282',count:5},'follower_ids');
const tweet=timeline?.data?.items?.find(item=>/^\d+$/.test(item.id)&&item.text);
if(tweet){await call('/tweet/info',{tweet_id:tweet.id},'post_first');await call('/tweet/info',{tweet_id:tweet.id},'post_repeat');}
else rows.push({type:'coverage',path:'/tweet/info',policy_verified:false,data_verified:false,reason:'No fresh post fixture available'});
const media=await call('/user/media',{user_id:'869526979619561480',count:5},'reported_media');
await call('/list/search',{q:'science',count:5},'list_search');
const mediaPost=[...(timeline?.data?.items||[]),...(media?.data?.items||[])].find(item=>item.media?.length);
if(mediaPost)await call('/media/download',{tweet_id:mediaPost.id},'media_redirect',{redirect:true});
else rows.push({type:'coverage',path:'/media/download',policy_verified:false,data_verified:false,reason:'No fresh media fixture available'});
for(const label of ['batch_profiles_first','batch_profiles_repeat'])await call('/batch/users-by-ids',{user_ids:['11348282','335359445'],detail:'full'},label,{method:'POST'});
const policyVerified=rows.every(r=>r.policy_verified),dataVerified=rows.every(r=>r.data_verified);
console.log(JSON.stringify({type:'summary',layer,completed_at:new Date().toISOString(),response_cache_policy_verified:policyVerified,
 all_probes_data_verified:dataVerified,probes:rows.length,rows,scope:'Repeated identical reads, original media case, a redirect, and cold billed batch profile lookups; no live account actions.'}));
if(!policyVerified||!dataVerified)process.exitCode=2;
