// Run in the unchanged worker container so the diagnostic survives the API restart.
// The opaque cursor and actual follower IDs remain in memory and are never printed.
const stage='http://batch-reliability-20261028-151000-staging:3000';
const production='http://twitter-api-api-1:3000';
const headers={'content-type':'application/json','x-rapidapi-proxy-secret':process.env.RAPIDAPI_PROXY_SECRET,
  'x-rapidapi-user':'internal-cursor-deployment-proof','x-rapidapi-subscription':'PRO'};
const snapshot=await fetch(production+'/metrics',{headers}).then(r=>r.json());
const firstResponse=await fetch(stage+'/batch/follow-ids',{method:'POST',headers,
  body:JSON.stringify({user_id:'11348282',kind:'followers',limit:1}),signal:AbortSignal.timeout(30000)});
const first=await firstResponse.json();
if(!firstResponse.ok||first.count!==1||!first.next_cursor)throw new Error('Staged cursor fixture failed');
console.log(JSON.stringify({ready_for_activation:true,staged_status:firstResponse.status,staged_count:first.count,cursor_retained_in_memory:true}));
let restarted=false;
for(let poll=0;poll<180;poll++){
  await new Promise(resolve=>setTimeout(resolve,1000));
  try{
    const state=await fetch(production+'/metrics',{headers,signal:AbortSignal.timeout(2000)}).then(r=>r.json());
    if(state.started_at!==snapshot.started_at){restarted=true;break;}
  }catch{}
}
if(!restarted)throw new Error('Production API did not restart within this bounded proof');
const response=await fetch(production+'/batch/follow-ids',{method:'POST',headers,
  body:JSON.stringify({user_id:'11348282',kind:'followers',limit:1,cursor:first.next_cursor}),signal:AbortSignal.timeout(30000)});
const result=await response.json();
console.log(JSON.stringify({production_status:response.status,count:result.count,
  cursor_survived_deployment:response.ok&&result.count===1&&result.ids[0]!==first.ids[0],
  upstream_requests:result.upstream_requests,billing_units:result.billing_units}));
