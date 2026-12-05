// Stream into the deployed API container. Prints counts/errors only, never credentials or returned records.
const origin = process.env.ANDREW_PROOF_ORIGIN || `http://127.0.0.1:${process.env.PORT || 3000}`;
if (!process.env.RAPIDAPI_PROXY_SECRET) throw new Error('Production proxy authentication is not configured.');
const headers = {'content-type':'application/json','x-rapidapi-proxy-secret':process.env.RAPIDAPI_PROXY_SECRET,
  'x-rapidapi-user':'internal-andrew-batch-diagnostic','x-rapidapi-subscription':'PRO'};
const rows=[];
async function check(label,path,payload) {
  const began=performance.now();
  let row={check:label,path};
  try {
    const r=await fetch(origin+path,{method:'POST',headers,body:JSON.stringify(payload),signal:AbortSignal.timeout(180000)});
    const b=await r.json();
    row={...row,status:r.status,duration_ms:Math.round(performance.now()-began),count:b.count??b.returned??null,
      distinct_ids:Array.isArray(b.ids)?new Set(b.ids).size:null,
      numeric_ids_verified:Array.isArray(b.ids)?b.ids.every(id=>/^\d+$/.test(id)):null,
      upstream_requests:b.upstream_requests??null,billing_units:b.billing_units??null,
      error_code:b.error?.code??null,error_message:b.error?.message??null,upstream_status:b.error?.upstream_status??null,
      request_id:b.error?.request_id??null};
  }catch(e){row={...row,error:e.name,duration_ms:Math.round(performance.now()-began)};}
  rows.push(row);console.log(JSON.stringify(row));return row;
}
const reportedId=process.env.ANDREW_PROOF_USER_ID||'987654321';
await check('andrew_exact_5000','/batch/follow-ids',{user_id:reportedId,kind:'followers',limit:5000});
if(process.env.ANDREW_PROOF_ONLY==='true')process.exit(0);
if(process.env.ANDREW_PROOF_COMPARE==='true'){
  await check('reported_identity_lookup','/batch/users-by-ids',{user_ids:[reportedId],detail:'basic'});
  await check('known_account_100','/batch/follow-ids',{user_id:'11348282',kind:'followers',limit:100});
  process.exit(0);
}
const control=await check('known_account_100','/batch/follow-ids',{user_id:'2244994945',kind:'followers',limit:100});
await check('andrew_identity_lookup','/batch/users-by-ids',{user_ids:['987654321'],detail:'basic'});
if(control.status===200&&control.count===100)await check('known_account_5000','/batch/follow-ids',{user_id:'2244994945',kind:'followers',limit:5000});
console.log(JSON.stringify({completed_at:new Date().toISOString(),layer:'deployed_origin_HTTP',gateway_verified:false,rows}));
