// Pipe bounded Fastify logs to this script. Prints no customer or request data.
import {createInterface} from 'node:readline';
const requests=new Map(),statuses={};
const input=createInterface({input:process.stdin});
input.on('line',line=>{
 let row;try{row=JSON.parse(line);}catch{return;}
 if(row.req?.url?.split('?')[0]==='/batch/follow-ids'&&row.reqId)requests.set(row.reqId,{start:row.time});
 if(row.reqId&&row.res?.statusCode&&requests.has(row.reqId)){
  requests.get(row.reqId).complete=true;statuses[row.res.statusCode]=(statuses[row.res.statusCode]||0)+1;
 }
});
input.on('close',()=>{
 const active=[...requests.values()].filter(row=>!row.complete);
 console.log(JSON.stringify({window:'last_5_minutes',observed_batches:requests.size,completed_statuses:statuses,
  active_batch_collections:active.length,active_durations_seconds:active.map(row=>Math.round((Date.now()-row.start)/1000))}));
 if(process.env.REQUIRE_IDLE_BATCHES==='true'&&active.length)process.exitCode=75;
});
