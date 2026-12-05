// Read-only public gateway audit. No credentials or returned personal records are saved.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const host = 'twitter-x-api8.p.rapidapi.com';
const key = process.env.RAPIDAPI_KEY;
if (!key) throw new Error('Existing RapidAPI application key required; never printed or saved.');
const spec = JSON.parse(await readFile('openapi.rapidapi.json', 'utf8'));
const ref = p => p?.$ref ? p.$ref.split('/').slice(1).reduce((a,k)=>a[k],spec) : p;
const operations = Object.entries(spec.paths).flatMap(([path,item]) => ['get','post'].filter(m=>item[m]).map(m=>({path,method:m.toUpperCase(),operation:item[m],parameters:[...(item.parameters||[]),...(item[m].parameters||[])].map(ref)})));
if (operations.length !== 59) throw new Error('Expected exactly 59 published operations.');
const results = [], bodies = new Map();
const selected = process.env.AUDIT_PATHS?.split(',');
const root = resolve('reports/deployed-59-audit-2026-10-26');
const followBody = {user_id:'2244994945',kind:'followers',limit:5000};
const profileBody = {user_ids:['2244994945','783214'],detail:'full'};
const relationshipBody = {source_user_id:'2244994945',target_user_ids:['783214']};
const id = x => /^\d+$/.test(String(x ?? ''));
const hasRecord = x => x && typeof x==='object' && (id(x.id)||id(x.rest_id)||id(x.id_str)||id(x.tweet_id)||id(x.user_id)||id(x.community_id)||id(x.list_id)||id(x.job_id));

function assess(path,body) {
  if (body?.error) return {verdict:'application_error',error_code:safeCode(body.error.code)};
  const data = body?.data ?? body;
  if (!data || typeof data!=='object') return {verdict:'invalid_payload'};
  if (path==='/live/capabilities') return {verdict:Array.isArray(body.endpoints)&&body.endpoints.length>0?'verified':'empty',records:body.endpoints?.length||0,kind:'capability_catalog'};
  if (path==='/batch/follow-ids') {
    const ids=body.ids;
    const valid=Array.isArray(ids)&&ids.length===followBody.limit&&ids.every(id)&&new Set(ids).size===ids.length&&body.count===ids.length;
    return {verdict:valid?'verified':'invalid_payload',records:ids?.length||0,kind:'unique_numeric_ids',upstream_requests:body.upstream_requests,billing_units:body.billing_units};
  }
  if (path==='/batch/users-by-ids') {
    const users=body.results; const a=Array.isArray(users)?users:[];
    const returned=new Set(a.map(u=>String(u.id)));
    const valid=a.length===profileBody.user_ids.length&&profileBody.user_ids.every(i=>returned.has(i))&&a.every(u=>u.status==='ok'&&u.user?.id===u.id&&typeof u.user.username==='string'&&typeof u.user.followers_count==='number'&&typeof u.user.friends_count==='number');
    return {verdict:valid?'verified':a.length?'partial':'empty',records:a.length,kind:'requested_profiles',upstream_requests:body.upstream_requests,billing_units:body.billing_units};
  }
  if (path==='/batch/relationships') {
    const a=body.relationships ?? body.data ?? [];
    const valid=Array.isArray(a)&&a.length===relationshipBody.target_user_ids.length&&a.every(r=>relationshipBody.target_user_ids.includes(String(r.target_user_id))&&typeof r.following==='boolean'&&typeof r.followed_by==='boolean');
    return {verdict:valid?'verified':'invalid_payload',records:a.length||0,kind:'explicit_relationship_flags',upstream_requests:body.upstream_requests,billing_units:body.billing_units};
  }
  let collections=[]; let objects=[];
  if (path.startsWith('/user/')) {
    if (['/user/info','/user/about','/user/by-username'].includes(path)) objects=[data.user];
    else if (path.endsWith('-ids')) collections=[data.ids];
    else if (/followers|following|followings/.test(path)) collections=[data.users];
    else collections=[data.items];
  } else if (['/tweet/info','/post/details-v2'].includes(path)) objects=[data.tweet];
  else if (path.includes('details-by-ids')) collections=[data.tweets];
  else if (path==='/tweet/thread'||path.startsWith('/post/comments')) {objects=[data.tweet];collections=[data.thread];}
  else if (path==='/post/quotes') collections=[data.quotes];
  else if (path.endsWith('/retweets')) collections=[data.users];
  else if (path.endsWith('/media')) collections=[data.media];
  else if (path==='/trends'||path==='/trends/by-location') collections=[data.trends];
  else if (path==='/trends/locations'||path==='/jobs/locations') collections=[data.locations];
  else if (path==='/jobs/search') collections=[data.jobs];
  else if (path==='/jobs/details') objects=[data.job];
  else if (path==='/community/about'||path==='/community/details') {objects=[data.community];collections=[data.communities];}
  else if (path.startsWith('/community/')) collections=[data.communities,data.items];
  else if (path==='/list/details') {objects=[data.list];collections=[data.lists];}
  else if (path==='/list/search') collections=[data.lists,data.items];
  else if (path==='/list/members'||path==='/list/followers') collections=[data.users];
  else collections=[data.items];
  const a=collections.filter(Array.isArray).flat();
  const substantive=a.filter(x=> typeof x==='string' ? x.trim().length>0 : typeof x==='object'&&x&&Object.keys(x).some(k=>!['source','cursor','count','status'].includes(k)));
  const o=objects.filter(x=>hasRecord(x));
  return {verdict:substantive.length||o.length?'verified':'empty',records:Math.max(substantive.length,o.length),kind:o.length?'identity_record':'result_collection',shape:Object.keys(data).filter(k=>!['raw'].includes(k)).slice(0,15)};
}
function safeCode(x) {return typeof x==='string'&&/^[a-zA-Z0-9_.-]{1,100}$/.test(x)?x:undefined;}
function buildQuery(op,override={}) {return Object.fromEntries(op.parameters.filter(p=>p.in==='query').map(p=>[p.name,override[p.name]??p.example??p.schema?.default??p.schema?.example]).filter(([,v])=>v!==undefined));}
async function call(op,phase='first_pass',override={}) {
  if (op.path==='/account/follow-action') {
    const r={path:op.path,method:op.method,phase,verdict:'blocked',http_status:null,latency_ms:null,reason:'No customer-authorized X account or agreed action target; no follow/unfollow performed.'};results.push(r);console.log(JSON.stringify(r));return;
  }
  const url=new URL(`https://${host}${op.path}`);
  for(const [k,v]of Object.entries(buildQuery(op,override)))url.searchParams.set(k,String(v));
  let payload=op.path==='/batch/follow-ids'?followBody:op.path==='/batch/users-by-ids'?profileBody:op.path==='/batch/relationships'?relationshipBody:undefined;
  const start=performance.now();
  let r={path:op.path,method:op.method,phase};
  try {
    const response=await fetch(url,{method:op.method,headers:{'x-rapidapi-key':key,'x-rapidapi-host':host,...(payload?{'content-type':'application/json'}:{})},body:payload?JSON.stringify(payload):undefined,redirect:'manual',signal:AbortSignal.timeout(op.path.startsWith('/batch/')?180000:65000)});
    r.http_status=response.status;
    r.cache_control=response.headers.get('cache-control');
    r.billing_header=response.headers.get('x-billing-units');
    r.quota_remaining=response.headers.get('x-ratelimit-requests-remaining');
    const text=await response.text();r.bytes=Buffer.byteLength(text);
    let body;try{body=JSON.parse(text);}catch{}
    if(op.path==='/media/download'&&[301,302,303,307,308].includes(response.status)) {
      let destination;try{destination=new URL(response.headers.get('location'));}catch{}
      r.verdict=destination?.protocol==='https:'&&/(^|\.)twimg\.com$/.test(destination.hostname)?'verified':'invalid_redirect';
      r.kind='media_redirect';r.destination_host=destination?.hostname;
    } else if(!response.ok) {r.verdict='http_error';r.error_code=safeCode(body?.error?.code);r.gateway_generic_error=typeof body?.messages==='string'&&body.messages.includes('API is unreachable');}
    else if(!body)r.verdict='invalid_json';
    else {Object.assign(r,assess(op.path,body));r.response_cache=body?.meta?.cache;bodies.set(op.path,body);}
  } catch(e) {r.verdict=e.name==='TimeoutError'?'timeout':'network_error';}
  r.latency_ms=Math.round(performance.now()-start);results.push(r);console.log(JSON.stringify(r));
  await save();
}
async function save(){await mkdir(root,{recursive:true});await writeFile(`${root}/results.json`,JSON.stringify({generated_at:new Date().toISOString(),host,scope:'One controlled public RapidAPI gateway pass; no production changes; no action writes.',endpoints_total:59,results},null,2)+'\n');}

for(const op of operations.filter(o=>!selected||selected.includes(o.path))) {
  const collected=bodies.get('/batch/follow-ids')?.ids;
  if(Array.isArray(collected)&&collected.length>=100) {
    profileBody.user_ids=collected.slice(0,100);
    relationshipBody.target_user_ids=collected.slice(0,100);
  }
  await call(op);await new Promise(r=>setTimeout(r,400));
}

// Bounded retest using fresh public fixtures collected during this very pass.
if(!selected) {
  const timeline=bodies.get('/user/timeline')?.data?.items||[];
  const tweets=timeline.filter(x=>hasRecord(x)&&typeof (x.text||x.full_text)==='string');
  const postId=x=>String(x?.id||x?.rest_id||x?.id_str||x?.tweet_id||'');
  const fresh=tweets.map(postId).filter(id);
  const mediaPost=tweets.find(x=>Array.isArray(x.media)&&x.media.length>0);
  const communities=bodies.get('/community/explore')?.data?.communities||bodies.get('/community/popular')?.data?.communities||[];
  const community=communities.find(hasRecord);
  const lists=bodies.get('/list/search')?.data?.lists||[];
  const list=lists.find(hasRecord);
  const jobs=bodies.get('/jobs/search')?.data?.jobs||[];
  const job=jobs.find(hasRecord);
  for(const op of operations.filter(o=>o.method==='GET'&&results.find(r=>r.path===o.path)?.verdict!=='verified')) {
    const q={};let changed=false;
    for(const p of op.parameters) {
      if(p.name==='tweet_id'&&fresh[0]){q[p.name]=/media|download/.test(op.path)&&mediaPost?postId(mediaPost):fresh[0];changed=true;}
      if(p.name==='tweet_ids'&&fresh.length){q[p.name]=fresh.slice(0,2).join(',');changed=true;}
      if(p.name==='community_id'&&community){q[p.name]=postId(community);changed=true;}
      if(p.name==='list_id'&&list){q[p.name]=postId(list);changed=true;}
      if(p.name==='job_id'&&job){q[p.name]=postId(job);changed=true;}
    }
    await call(op,changed?'fresh_fixture_retest':'same_fixture_retest',q);
    await new Promise(r=>setTimeout(r,1000));
  }
}
await save();
const latest=operations.filter(o=>!selected||selected.includes(o.path)).map(o=>results.filter(r=>r.path===o.path).at(-1));
const counts=Object.fromEntries([...new Set(latest.map(r=>r.verdict))].map(v=>[v,latest.filter(r=>r.verdict===v).length]));
console.log(JSON.stringify({finished:true,counts,requests_sent:results.filter(r=>r.http_status!==null).length,report:`${root}/results.json`}));
