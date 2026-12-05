// Stream retained Fastify logs; output only route, time, status, error classification and duration aggregates.
import {createInterface} from 'node:readline';
const requests=new Map(),buckets=new Map();let earliest=null,latest=null,errorEvents=0,totalLines=0;
const read=createInterface({input:process.stdin});
for await(const line of read){
 let row;try{row=JSON.parse(line)}catch{continue;}totalLines++;
 const at=typeof row.time==='number'?row.time:Date.parse(row.time);if(!Number.isFinite(at))continue;
 earliest=earliest===null?at:Math.min(earliest,at);latest=latest===null?at:Math.max(latest,at);
 if(row.reqId&&row.req?.url){requests.set(row.reqId,{at,route:row.req.url.split('?')[0]});}
 const req=requests.get(row.reqId);
 if(row.err&&req){req.code=typeof row.err.code==='string'&&/^[\w.-]{1,80}$/.test(row.err.code)?row.err.code:'unclassified';
  req.upstream_status=row.err.upstreamStatus;req.operation=row.err.operationName;errorEvents++;}
 if(row.res?.statusCode&&req){
  if(req.route==='/user/timeline'||req.route==='/user/tweets'){
   const hour=new Date(req.at).toISOString().slice(0,13)+':00:00Z';
   const key=JSON.stringify({hour_utc:hour,route:req.route,status:row.res.statusCode,code:req.code||null,upstream_status:req.upstream_status??null,operation:req.operation||null});
   const item=buckets.get(key)||{requests:0,min_ms:null,max_ms:0,near_five_seconds:0};const ms=Number(row.responseTime);
   item.requests++;if(Number.isFinite(ms)){item.min_ms=item.min_ms===null?ms:Math.min(item.min_ms,ms);item.max_ms=Math.max(item.max_ms,ms);item.near_five_seconds+=Number(ms>=4900&&ms<=5500);}
   buckets.set(key,item);
  }
  requests.delete(row.reqId);
 }
}
console.log(JSON.stringify({type:'retained_log_summary',measured_at:new Date().toISOString(),earliest_retained_at:earliest===null?null:new Date(earliest).toISOString(),latest_retained_at:latest===null?null:new Date(latest).toISOString(),parsed_lines:totalLines,error_events:errorEvents,
 timeline_buckets:[...buckets.entries()].map(([key,v])=>({...JSON.parse(key),...v,min_ms:Math.round(v.min_ms||0),max_ms:Math.round(v.max_ms)}))}));
