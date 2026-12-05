// Isolated diagnostic against the staged implementation; aggregate/error evidence only.
import {webBatchService} from './src/services/batchWebX.js';
const began=performance.now();
try{
  const result=await webBatchService.collectIds({userId:'4398626122',kind:'followers',limit:5000,customerId:'internal-reliability-debug'});
  console.log(JSON.stringify({status:'verified',count:result.count,distinct:new Set(result.ids).size,upstream_requests:result.upstream_requests,duration_ms:Math.round(performance.now()-began)}));
}catch(error){
  console.log(JSON.stringify({status:'error',name:error.name,code:error.code,message:String(error.message).slice(0,200).replace(/[A-Za-z0-9_-]{25,}/g,'[redacted]'),
    source:String(error.stack).split('\n').slice(1,3),duration_ms:Math.round(performance.now()-began),
    upstream_requests:error.upstreamRequests,progress_saved:error.progressSaved??false}));
}
process.exit(0);
