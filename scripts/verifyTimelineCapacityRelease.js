import {assess} from './auditDeployedSemantics.js';
if(!process.env.RAPIDAPI_KEY)throw new Error('Existing gateway credential required');
const headers={'x-rapidapi-key':process.env.RAPIDAPI_KEY,'x-rapidapi-host':'twitter-x-api8.p.rapidapi.com'};
const rows=[];
for(const[path,params]of [['/user/timeline',{user_id:'11348282',count:3}],['/user/info',{username:'NASA'}]]){
 const url=new URL(path,'https://twitter-x-api8.p.rapidapi.com');for(const[k,v]of Object.entries(params))url.searchParams.set(k,String(v));
 const row={path,layer:'rapidapi_gateway'};
 try{
  const response=await fetch(url,{headers,signal:AbortSignal.timeout(30000)});let body;try{body=await response.json()}catch{}
  Object.assign(row,{status:response.status,cache:body?.meta?.cache,error_code:body?.error?.code,no_store:response.headers.get('cache-control')?.includes('no-store')===true,
   retry_after:response.headers.get('retry-after'),retry_at:body?.error?.retry_at,...assess(path,body,params)});
 }catch(e){Object.assign(row,{status:null,error_name:e.name})}
 rows.push(row);console.log(JSON.stringify(row));
}
const passed=rows.every(r=>r.status===200&&r.verdict==='data_verified'&&r.cache==='bypass'&&r.no_store);
console.log(JSON.stringify({type:'summary',completed_at:new Date().toISOString(),passed,checks:rows.length,scope:'Two low-volume fresh gateway reads; not a sustained-capacity test.'}));
if(!passed)process.exitCode=2;
