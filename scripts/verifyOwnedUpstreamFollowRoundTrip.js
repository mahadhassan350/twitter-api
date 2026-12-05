// Explicitly authorized live round trip between two accounts already in our upstream store.
// This verifies X's session-authenticated actions, NOT the public customer OAuth endpoint.
import {loadStoredAccounts} from './src/services/accountStore.js';
import {webBatchService} from './src/services/batchWebX.js';
import {ClientTransaction} from '@lami/x-client-transaction-id';
import {parseHTML} from 'linkedom';

if(process.env.UPSTREAM_LIVE_WRITE_AUTHORIZED!=='true')throw new Error('Explicit live-write authorization flag required.');
const rows=[];let source,targetId,generator,attemptedWrite=false,restored=false;
const record=row=>{rows.push(row);console.log(JSON.stringify(row));};
function ownId(account){const raw=/(?:^|;\s*)twid=([^;]+)/.exec(account.cookieString||'')?.[1];if(!raw)return null;try{const id=decodeURIComponent(raw).replace(/^"?u=/,'').replace(/"$/,'');return /^\d{1,19}$/.test(id)?id:null;}catch{return null;}}
async function call(method,path,params={}){
 const url=new URL(path,'https://x.com');
 if(method==='GET')for(const[k,v]of Object.entries(params))url.searchParams.set(k,String(v));
 const headers={accept:'application/json',authorization:source.account.authorization,cookie:source.account.cookieString,
  'x-csrf-token':source.account.csrfToken,'user-agent':source.account.userAgent||'Mozilla/5.0',
  'x-twitter-active-user':'yes','x-twitter-auth-type':source.account.authType||'OAuth2Session','x-twitter-client-language':'en',referer:'https://x.com/'};
 if(generator)headers['x-client-transaction-id']=await generator.generateTransactionId(method,url.pathname);
 if(method==='POST')headers['content-type']='application/x-www-form-urlencoded';
 const began=performance.now();const r=await fetch(url,{method,headers,redirect:'error',...(method==='POST'?{body:new URLSearchParams(params).toString()}:{}),signal:AbortSignal.timeout(20000)});
 let b;try{b=await r.json();}catch{}
 if(!r.ok||b?.errors?.length){record({phase:method==='POST'?'action_request_rejected':'identity_or_relationship_rejected',status:r.status,
   x_error_codes:(b?.errors||[]).map(e=>e.code).filter(Number.isFinite),duration_ms:Math.round(performance.now()-began)});throw Object.assign(new Error('X rejected the owned-account probe'),{status:r.status});}
 return {body:b,status:r.status,duration_ms:Math.round(performance.now()-began)};
}
async function relationship(){
 const r=await call('GET','/i/api/1.1/friendships/show.json',{source_id:source.id,target_id:targetId});
 const s=r.body?.relationship?.source,t=r.body?.relationship?.target;
 if(s?.id_str!==source.id||t?.id_str!==targetId||typeof s.following!=='boolean')throw new Error('Relationship identity was not verified');
 return s.following;
}
async function action(kind){
 const r=await call('POST',`/i/api/1.1/friendships/${kind}.json`,{user_id:targetId});
 if(r.body?.id_str!==targetId)throw new Error('Action target identity was not verified');
 record({phase:kind==='create'?'follow_request':'unfollow_request',status:r.status,target_identity_verified:true,duration_ms:r.duration_ms});
}
try{
 const owned=[...new Map((await loadStoredAccounts()).filter(a=>a.cookieString&&a.authorization&&a.csrfToken).map(account=>[ownId(account),account])).entries()]
  .filter(([id])=>id).map(([id,account])=>({id,account}));
 if(owned.length<2)throw new Error('Two distinct owned upstream identities are required');
 // Bounded candidates, all demonstrably from the existing upstream store.
 const profiles=await webBatchService.lookupProfiles(owned.slice(0,5).map(a=>a.id),{detail:'basic'});
 const publicOwned=owned.slice(0,5).filter(a=>profiles.results?.some(r=>r.id===a.id&&r.status==='ok'&&r.user?.id===a.id&&r.user.protected===false));
 if(publicOwned.length<2)throw new Error('Two verified public owned accounts were not available');
 source=publicOwned[0];
 const home=await fetch('https://x.com/home',{headers:{cookie:source.account.cookieString,'user-agent':source.account.userAgent||'Mozilla/5.0'},signal:AbortSignal.timeout(10000)});
 if(!home.ok)throw new Error('Authenticated X document was unavailable');
 const homeHtml=await home.text();
 const bootstrap=/window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*?\});/.exec(homeHtml);
 let state;try{state=JSON.parse(bootstrap?.[1]||'null');}catch{}
 if(state?.session?.user_id!==source.id||state.session.isRestrictedSession===true)throw new Error('Authenticated actor identity did not match an unrestricted owned session');
 record({phase:'actor_verified',status:home.status,identity_method:'authenticated_home_state',owned_source_verified:true,owned_public_targets_available:publicOwned.length-1});
 for(const candidate of publicOwned.slice(1)){targetId=candidate.id;if(!(await relationship()))break;targetId=null;}
 if(!targetId)throw new Error('No initially unfollowed owned public target was available');
 record({phase:'before',following:false,owned_target_verified:true});
 generator=await ClientTransaction.create(parseHTML(homeHtml).window.document);
 attemptedWrite=true;
 await action('create');
 const after=await relationship();record({phase:'follow_verified',following:after});
 if(!after)throw new Error('X did not confirm following');
 await action('destroy');
 restored=!(await relationship());record({phase:'unfollow_verified',following:!restored,original_state_restored:restored});
 if(!restored)throw new Error('Original relationship was not restored');
 record({phase:'summary',completed_at:new Date().toISOString(),upstream_session_round_trip_verified:true,
   customer_oauth_endpoint_verified:false,original_state_restored:true,account_identities_or_credentials_printed:false});
}catch(e){
 if(attemptedWrite&&!restored&&source&&targetId){
  try{if(await relationship())await action('destroy');restored=!(await relationship());}catch{}
 }
 record({phase:'summary',completed_at:new Date().toISOString(),upstream_session_round_trip_verified:false,
  customer_oauth_endpoint_verified:false,write_attempted:attemptedWrite,original_state_restored:attemptedWrite?restored:null,
  failure_status:e.status||null,failure_reason:e.status?'X rejected the probe request.':e.message});
 process.exitCode=1;
}
process.exit(process.exitCode||0);
