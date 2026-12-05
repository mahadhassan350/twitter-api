const headers={'content-type':'application/json','x-rapidapi-key':process.env.RAPIDAPI_KEY,'x-rapidapi-host':'twitter-x-api8.p.rapidapi.com'};
if(!process.env.RAPIDAPI_KEY)throw new Error('Existing RapidAPI application key required.');
for(const[check,userId,limit]of [['andrew_exact_5000','987654321',5000],['control_100','11348282',100]]){
 const start=performance.now();
 try{
  const r=await fetch('https://twitter-x-api8.p.rapidapi.com/batch/follow-ids',{method:'POST',headers,body:JSON.stringify({user_id:userId,kind:'followers',limit}),signal:AbortSignal.timeout(175000)});
  let body;try{body=await r.json();}catch{}
  console.log(JSON.stringify({check,layer:'rapidapi_gateway',status:r.status,duration_ms:Math.round(performance.now()-start),
   error_code:body?.error?.code??null,error_message:body?.error?.message??null,
   gateway_unreachable:typeof body?.messages==='string'&&body.messages.includes('API is unreachable'),
   count:body?.count??null,unique_numeric_ids:Array.isArray(body?.ids)&&new Set(body.ids).size===body.ids.length&&body.ids.every(x=>/^\d+$/.test(x)),
   upstream_requests:body?.upstream_requests??null,billing_units:body?.billing_units??null,billing_header:r.headers.get('x-billing-units'),
   origin_request_id:body?.error?.request_id??null,gateway_request_id:r.headers.get('x-rapidapi-request-id'),completed_at:new Date().toISOString()}));
 }catch(e){console.log(JSON.stringify({check,status:null,error_name:e.name,duration_ms:Math.round(performance.now()-start)}));}
}
