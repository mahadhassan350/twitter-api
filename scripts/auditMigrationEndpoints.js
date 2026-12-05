import fs from 'node:fs';
import { assess } from './auditDeployedSemantics.js';

const spec=JSON.parse(fs.readFileSync(new URL('./migration-openapi.json',import.meta.url),'utf8'));
const origin='https://167-233-133-202.sslip.io';
if(!process.env.RAPIDAPI_PROXY_SECRET) throw new Error('Existing origin authentication unavailable');
const headers={'x-rapidapi-proxy-secret':process.env.RAPIDAPI_PROXY_SECRET,'x-rapidapi-user':'internal-migration-audit','x-rapidapi-subscription':'PRO','content-type':'application/json'};
const ref=p=>p.$ref?p.$ref.split('/').slice(1).reduce((a,k)=>a[k],spec):p;
const ops=Object.entries(spec.paths).flatMap(([path,item])=>['get','post'].filter(m=>item[m]).map(m=>({path,method:m.toUpperCase(),params:[...(item.parameters||[]),...(item[m].parameters||[])].map(ref)})));
const learned={},results=[];
let pauseUntil=0;
for(const op of ops){
 const row={path:op.path,method:op.method,origin};
 if(pauseUntil>Date.now()){row.verdict='not_tested_retry_after';results.push(row);console.log(JSON.stringify(row));continue;}
 const input=Object.fromEntries(op.params.filter(p=>p.in==='query').map(p=>[p.name,p.example??p.schema?.default??p.schema?.example]).filter(([,v])=>v!==undefined));
 if(op.params.some(p=>p.name==='count'))input.count=3;
 if(op.path==='/community/member')input.username='elonmusk';
 const tweets=learned['/user/timeline']?.data?.items||learned['/user/tweets']?.data?.items||[];
 const post=tweets.find(x=>/^\d+$/.test(x?.id)&&typeof x.text==='string');
 if('tweet_id'in input&&post&&!/media|download|retweets/.test(op.path))input.tweet_id=post.id;
 if('tweet_ids'in input&&post)input.tweet_ids=post.id;
 const community=learned['/community/explore']?.data?.communities?.[0];
 if('community_id'in input&&community?.id)input.community_id=community.id;
 const list=learned['/list/search']?.data?.lists?.[0];
 if('list_id'in input&&list?.id)input.list_id=list.id;
 const job=learned['/jobs/search']?.data?.jobs?.[0];
 if('job_id'in input&&job?.id)input.job_id=job.id;
 if(op.path==='/batch/follow-ids')Object.assign(input,{user_id:'11348282',kind:'followers',limit:3});
 if(op.path==='/batch/users-by-ids')Object.assign(input,{user_ids:['11348282','783214'],detail:'basic'});
 if(op.path==='/batch/relationships')Object.assign(input,{source_user_id:'11348282',target_user_ids:['783214']});
 const action=op.path==='/account/follow-action';
 const url=new URL(op.path,origin);
 if(op.method==='GET')for(const[k,v]of Object.entries(input))url.searchParams.set(k,String(v));
 const start=performance.now();
 try{
  const response=await fetch(url,{method:op.method,headers,body:op.method==='POST'?JSON.stringify(action?{}:input):undefined,redirect:'manual',signal:AbortSignal.timeout(45000)});
  row.status=response.status;row.requestId=response.headers.get('x-request-id');row.retryAfter=response.headers.get('retry-after');
  const raw=await response.text();row.bytes=Buffer.byteLength(raw);let body;try{body=JSON.parse(raw);}catch{}
  row.errorCode=body?.error?.code;row.cache=body?.meta?.cache;
  if(action)row.verdict=response.status===400?'validation_pass_action_untested':'action_guard_unverified';
  else if(op.path==='/media/download'&&[301,302,303,307,308].includes(response.status)){
   let target;try{target=new URL(response.headers.get('location'));}catch{}
   row.verdict=target?.protocol==='https:'&&/(^|\.)twimg\.com$/.test(target.hostname)?'redirect_verified':'invalid_redirect';
  }else if(!response.ok)row.verdict='http_failure';
  else if(!body)row.verdict='invalid_json';
  else {Object.assign(row,op.path==='/community/member'?{verdict:typeof body.data?.member==='boolean'?'membership_response_verified':'membership_unverified'}:assess(op.path,body,input));learned[op.path]=body;}
  row.reachedApplication=Boolean(body?.error?.code||body?.data||body?.ids||body?.relationships||op.path==='/live/capabilities'||row.verdict==='redirect_verified');
  if(response.status===429){const seconds=Number(row.retryAfter);pauseUntil=Date.now()+(Number.isFinite(seconds)&&seconds>0?seconds*1000:60000);}
 }catch(error){row.verdict='transport_failure';row.errorCode=error.name;}
 row.durationMs=Math.round(performance.now()-start);results.push(row);console.log(JSON.stringify(row));
 await new Promise(r=>setTimeout(r,1200));
}
const summary={type:'summary',at:new Date().toISOString(),origin,total:ops.length,counts:results.reduce((a,r)=>(a[r.verdict]=(a[r.verdict]||0)+1,a),{}),results};
fs.writeFileSync('/tmp/migration-endpoint-audit/results.json',JSON.stringify(summary,null,2));
console.log(JSON.stringify({...summary,results:undefined}));
