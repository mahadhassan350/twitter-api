// Read-only X identity diagnostic, streamed into the production container.
// Never emits session headers, cookies, account identities, or response records.
import {loadPersistedAccounts,acquireAccount} from './src/services/accountPool.js';
await loadPersistedAccounts();
const account=await acquireAccount({operationName:'FriendshipsLookup'});
const headers={accept:'application/json',authorization:account.authorization,cookie:account.cookieString,
  'x-csrf-token':account.csrfToken,'user-agent':account.userAgent||'Mozilla/5.0',
  'x-twitter-active-user':'yes','x-twitter-auth-type':account.authType||'OAuth2Session',
  'x-twitter-client-language':account.clientLanguage||'en',referer:'https://x.com/'};
for(const [label,path,params]of [
  ['paired_identity_lookup','users/lookup.json',{user_id:'987654321,2244994945'}],
  ['reported_id_show','users/show.json',{user_id:'987654321'}],
  ['known_id_show','users/show.json',{user_id:'2244994945'}]
]) {
  try {
    const url=new URL(path,'https://x.com/i/api/1.1/');
    for(const [k,v]of Object.entries(params))url.searchParams.set(k,v);
    const r=await fetch(url,{headers,redirect:'manual',signal:AbortSignal.timeout(10000)});
    let b;try{b=await r.json();}catch{}
    console.log(JSON.stringify({check:label,status:r.status,array_count:Array.isArray(b)?b.length:null,
      reported_id_present:Array.isArray(b)?b.some(x=>x.id_str==='987654321'):b?.id_str==='987654321',
      control_id_present:Array.isArray(b)?b.some(x=>x.id_str==='2244994945'):b?.id_str==='2244994945',
      x_error_codes:Array.isArray(b?.errors)?b.errors.map(e=>e.code).filter(Number.isFinite):[],
      x_error_messages:Array.isArray(b?.errors)?b.errors.map(e=>e.message).filter(x=>typeof x==='string'&&x.length<150):[]}));
  }catch(e){console.log(JSON.stringify({check:label,error:e.name}));}
}
process.exit(0);
