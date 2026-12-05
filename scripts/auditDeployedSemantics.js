// Stream into the deployed container with globalThis.auditSpec set. Prints redacted evidence only.
const numeric = value => typeof value === 'string' && /^\d{1,19}$/.test(value);
const user = value => numeric(value?.id) && typeof value.username === 'string' && value.username.length > 0;
const post = value => numeric(value?.id) && typeof value.text === 'string' && value.text.length > 0;
const named = value => value && typeof value === 'object' && typeof value.name === 'string' && value.name.length > 0;
const entity = value => numeric(value?.id) && (named(value) || typeof value.title === 'string');
const collection = (value, predicate) => !Array.isArray(value) ? 'invalid_payload'
  : !value.length ? 'empty_unverified' : value.every(predicate) ? 'data_verified' : 'invalid_payload';

export function assess(path, body, input = {}) {
  if (body?.error) return {verdict:'application_error'};
  if (!body || typeof body !== 'object') return {verdict:'invalid_payload'};
  const d = body.data ?? body;
  let verdict, records = 0;
  if (['/user/info','/user/about','/user/by-username'].includes(path)) {
    verdict = user(d.user) && d.user.username.toLowerCase() === String(input.username).toLowerCase() ? 'data_verified' : 'identity_mismatch'; records = Number(Boolean(d.user));
  } else if (['/tweet/info','/post/details-v2','/tweet/thread','/post/comments','/post/comments-v2'].includes(path)) {
    verdict = post(d.tweet) && d.tweet.id === input.tweet_id ? 'data_verified' : 'identity_mismatch'; records = Number(Boolean(d.tweet));
    if (/thread|comments/.test(path) && (!Array.isArray(d.thread) || !d.thread.every(post))) verdict = 'invalid_payload';
  } else if (path.includes('details-by-ids')) {
    verdict = collection(d.tweets, post); records = d.tweets?.length || 0;
    const wanted = String(input.tweet_ids).split(',');
    if (verdict === 'data_verified' && (records !== wanted.length || !wanted.every(id => d.tweets.some(t => t.id === id)))) verdict = 'identity_mismatch';
  } else if (path === '/batch/follow-ids') {
    records = body.ids?.length || 0; verdict = collection(body.ids,numeric);
    if (verdict === 'data_verified' && (new Set(body.ids).size !== records || body.count !== records || records > input.limit
      || (records < input.limit && body.complete !== true))) verdict = 'invalid_payload';
  } else if (path === '/batch/users-by-ids') {
    records = body.results?.length || 0; verdict = collection(body.results,r => r.status === 'ok' && r.id === r.user?.id && user(r.user));
    if (verdict === 'data_verified' && (records !== input.user_ids.length || !input.user_ids.every(id => body.results.some(r => r.id === id)))) verdict = 'identity_mismatch';
  } else if (path === '/batch/relationships') {
    records = body.relationships?.length || 0;
    verdict = collection(body.relationships,r => body.source_user_id === input.source_user_id && input.target_user_ids.includes(r.target_user_id)
      && typeof r.following === 'boolean' && typeof r.followed_by === 'boolean');
    if (verdict === 'data_verified' && (records !== input.target_user_ids.length || new Set(body.relationships.map(r=>r.target_user_id)).size !== records)) verdict = 'identity_mismatch';
  } else if (path === '/live/capabilities') {
    records = body.endpoints?.length || 0; verdict = records > 0 && body.endpoints.every(e=>e && typeof e === 'object') ? 'catalog_verified' : 'invalid_payload';
  } else if (path === '/jobs/details') {
    records = Number(Boolean(d.job)); verdict = entity(d.job) && d.job.id === input.job_id ? 'data_verified' : 'identity_mismatch';
  } else if (['/community/about','/community/details','/list/details'].includes(path)) {
    const value = path.startsWith('/list/') ? d.list : d.community;
    records = Number(Boolean(value)); verdict = entity(value) && value.id === (input.list_id || input.community_id) ? 'data_verified' : 'identity_mismatch';
  } else {
    let values, predicate;
    if (path.endsWith('-ids')) { values=d.ids; predicate=numeric; }
    else if (/^\/user\/(followers|following|followings|verified-followers)$/.test(path) || /\/retweets$/.test(path) || /^\/list\/(members|followers)$/.test(path)) {values=d.users;predicate=user;}
    else if (['/tweet/media','/posts/media'].includes(path)) {values=d.media;predicate=x=>x && typeof x.type==='string' && (typeof x.url==='string'||typeof x.media_url_https==='string'||Array.isArray(x.variants)); if(d.tweet_id!==input.tweet_id)return {verdict:'identity_mismatch',records:0};}
    else if (path==='/post/quotes') {values=d.quotes;predicate=post;}
    else if (path==='/trends'||path==='/trends/by-location') {values=d.trends;predicate=x=>typeof x==='string'?x.length>0:named(x);}
    else if (path.endsWith('/locations')) {values=d.locations;predicate=named;}
    else if (path==='/jobs/search') {values=d.jobs;predicate=entity;}
    else if (['/community/explore','/community/popular','/community/search'].includes(path)) {values=d.communities ?? (Array.isArray(d.items)&&!d.items.length?[]:undefined);predicate=entity;}
    else if (path==='/list/search') {values=d.lists;predicate=entity;}
    else if (path==='/explore/search-twitter-v3') {values=d.items;predicate=user;}
    else if (path==='/explore/autocomplete') {values=d.items;predicate=x=>user(x)||named(x)||typeof x?.query==='string'||typeof x?.topic==='string';}
    else if (/^\/community\/(posts|timeline|tweets)$/.test(path)||['/list/timeline','/explore/page','/timeline/home'].includes(path)) {
      const content=x=>post(x)||(path==='/explore/page'&&x?.type==='trend'&&named(x));
      values=d.items;predicate=x=>content(x)||user(x)||entity(x);
      if(Array.isArray(values)&&values.length&&!values.some(content))return {verdict:'empty_unverified',records:0};
      if(Array.isArray(values)&&values.some(content)&&!values.every(predicate))return {verdict:'response_quality_issue',records:values.filter(content).length,
        invalid_cards:values.filter(x=>!predicate(x)).length};
    }
    else {values=d.items;predicate=post;}
    records=values?.length||0;verdict=collection(values,predicate);
  }
  return {verdict,records};
}

async function run(spec) {
  const origin=process.env.AUDIT_ORIGIN||'https://167-233-133-202.sslip.io';
  const gateway=Boolean(process.env.RAPIDAPI_KEY);
  const layer=gateway?'rapidapi_gateway':process.env.AUDIT_LAYER||'production_origin_https';
  if(!gateway&&!process.env.RAPIDAPI_PROXY_SECRET)throw new Error('Existing authentication unavailable');
  const headers=gateway?{'x-rapidapi-key':process.env.RAPIDAPI_KEY,'x-rapidapi-host':new URL(origin).host}
    :{'x-rapidapi-proxy-secret':process.env.RAPIDAPI_PROXY_SECRET,'x-rapidapi-user':'internal-semantic-audit','x-rapidapi-subscription':'PRO'};
  headers['content-type']='application/json';
  const ref=p=>p.$ref?p.$ref.split('/').slice(1).reduce((a,k)=>a[k],spec):p;
  const ops=Object.entries(spec.paths).flatMap(([path,item])=>['get','post'].filter(m=>item[m]).map(m=>({path,method:m.toUpperCase(),params:[...(item.parameters||[]),...(item[m].parameters||[])].map(ref)})));
  if(ops.length!==59)throw new Error('Expected 59 operations');
  const results=[], learned={};
  const emit=row=>{results.push(row);console.log(JSON.stringify(row));};
  async function call(op,phase,input) {
    const start=performance.now(),url=new URL(op.path,origin);
    if(op.method==='GET')for(const [k,v]of Object.entries(input))url.searchParams.set(k,String(v));
    // A unique ignored query parameter changes the response-cache key without
    // changing the upstream operation or any customer-requested input.
    const requireFresh=process.env.AUDIT_FRESH_PROBES==='true'&&op.method==='GET'&&phase.startsWith('positive_sample');
    if(requireFresh)url.searchParams.set('_audit_probe',crypto.randomUUID());
    const row={type:'probe',path:op.path,method:op.method,phase,layer};
    try{
      const r=await fetch(url,{method:op.method,headers,redirect:'manual',body:op.method==='POST'?JSON.stringify(input):undefined,signal:AbortSignal.timeout(op.path.startsWith('/batch/')?180000:65000)});
      row.status=r.status;row.cache_control=r.headers.get('cache-control');row.billing_header=r.headers.get('x-billing-units');
      let body;try{body=await r.json();}catch{}
      row.cache=body?.meta?.cache;row.error_code=typeof body?.error?.code==='string'?body.error.code:undefined;
      row.upstream_error_code=body?.error?.upstream_error_code;
      if(Array.isArray(body?.data?.warnings))row.warning_codes=body.data.warnings.map(item=>item.code).filter(code=>typeof code==='string'&&/^[a-z0-9_]{1,80}$/.test(code));
      if(phase==='missing_required_input') {
        const gatewayValidation=gateway&&r.status===400&&typeof body?.message==='string'&&/required|missing|query parameter|invalid parameter/i.test(body.message);
        row.verdict=r.status===400&&(Boolean(body?.error)||gatewayValidation)?'validation_verified':'validation_failed';
        row.validation_layer=gatewayValidation?'rapidapi_request_validation':'api';
      }
      else if(phase==='authorization_guard')row.verdict=r.status===409&&body?.error?.code==='x_account_not_connected'?'guard_verified_action_unverified':'unexpected_guard_result';
      else if(op.path==='/media/download'&&[301,302,303,307,308].includes(r.status)){
        let target;try{target=new URL(r.headers.get('location'));}catch{}
        row.verdict=target?.protocol==='https:'&&['pbs.twimg.com','video.twimg.com'].includes(target.hostname)?'redirect_verified':'invalid_redirect';
      }else if(r.status!==200)row.verdict='http_failure';
      else {Object.assign(row,assess(op.path,body,input));if(row.verdict==='data_verified')learned[op.path]=body;}
      row.upstream_requests=body?.upstream_requests;row.billing_units=body?.billing_units;
      if(op.path.startsWith('/batch/')&&row.verdict==='data_verified'&&Number(row.billing_header)!==body.billing_units)row.verdict='billing_mismatch';
      if(['/search','/explore/search-twitter','/explore/search-twitter-v2','/explore/search-twitter-v3','/explore/autocomplete'].includes(op.path)&&row.verdict==='data_verified'&&(row.cache!=='bypass'||!row.cache_control?.includes('no-store')))row.verdict='search_cache_failure';
      if(requireFresh&&['hit','stale','materialized','deduped'].includes(row.cache))row.verdict='freshness_not_verified';
    }catch(e){row.verdict=e.name==='TimeoutError'?'timeout':'request_failure';row.error_code=e.code||e.name;}
    row.duration_ms=Math.round(performance.now()-start);emit(row);await new Promise(r=>setTimeout(r,500));return row;
  }
  function inputFor(op,pass){
    const q=Object.fromEntries(op.params.filter(p=>p.in==='query').map(p=>[p.name,p.example??p.schema?.default??p.schema?.example]).filter(([,v])=>v!==undefined));
    if(pass===2){
      if('username'in q)q.username='NASA';if('user_id'in q)q.user_id='11348282';
      const tweets=learned['/user/timeline']?.data?.items||[];
      const fresh=tweets.filter(post);
      if('tweet_id'in q&&fresh.length&&!/media|download|retweets/.test(op.path))q.tweet_id=fresh[0].id;
      if('tweet_ids'in q&&fresh.length)q.tweet_ids=fresh.slice(0,2).map(t=>t.id).join(',');
      const c=learned['/community/explore']?.data?.communities?.[0];if('community_id'in q&&c)q.community_id=c.id;
      const l=learned['/list/search']?.data?.lists?.[0];if('list_id'in q&&l)q.list_id=l.id;
      const j=learned['/jobs/search']?.data?.jobs?.[0];if('job_id'in q&&j)q.job_id=j.id;
      if('q'in q&&op.path.includes('search-twitter-v3'))q.q='NASA';
      else if('q'in q&&['/search','/explore/search-twitter','/explore/search-twitter-v2'].includes(op.path))q.q='from:NASA';
      else if('q'in q&&op.path==='/community/search')q.q='crypto';
      else if('q'in q&&op.path==='/explore/autocomplete')q.q='NASA';
    }
    if(op.path==='/jobs/locations'&&process.env.AUDIT_LOCATION_FIXTURES==='true')q.q=pass===1?'London':'New York';
    if(op.path==='/batch/follow-ids')return {
      user_id:pass===1?'335359445':'11348282',
      kind:'followers',
      limit:process.env.AUDIT_BOUNDED_ACCOUNT_TEST==='true'?20:5000
    };
    const collected=learned['/batch/follow-ids']?.ids;
    if(op.path==='/batch/users-by-ids')return {user_ids:collected?.length>=100?collected.slice(0,100):['11348282','335359445'],detail:pass===1?'full':'basic'};
    if(op.path==='/batch/relationships')return {source_user_id:'11348282',target_user_ids:collected?.length>=100?collected.filter(id=>id!=='11348282').slice(0,100):['335359445','783214']};
    return q;
  }
  const selected=process.env.AUDIT_PATHS?.split(',');
  for(let pass=1;pass<=Number(process.env.AUDIT_PASSES||2);pass++)for(const op of ops.filter(o=>!selected||selected.includes(o.path))){
    if(op.path==='/account/follow-action'){
      if(pass===1){await call(op,'missing_required_input',{});
        // Only exercise the connected-account guard when this synthetic test customer is demonstrably unconnected.
        if(!gateway){let configured;try{configured=JSON.parse(process.env.X_CUSTOMER_ACCOUNTS_JSON||'{}');}catch{configured=null;}
          if(configured&&!configured['rapidapi:internal-semantic-audit'])await call(op,'authorization_guard',{action:'follow',target_user_id:'11348282'});
        }
        emit({type:'coverage',path:op.path,verdict:'action_unverified',reason:'No customer-authorized live action was performed.'});
      }continue;
    }
    await call(op,`positive_sample_${pass}`,inputFor(op,pass));
    if(pass===1&&((op.params||[]).some(p=>p.required)||op.method==='POST'))await call(op,'missing_required_input',{});
  }
  const endpoints=ops.filter(o=>!selected||selected.includes(o.path)).map(op=>{
    const samples=results.filter(r=>r.path===op.path&&r.phase?.startsWith('positive_sample'));
    const good=new Set(['data_verified','catalog_verified','redirect_verified']);
    return {path:op.path,outcome:op.path==='/account/follow-action'?'action_unverified':samples.length&&samples.every(r=>good.has(r.verdict))?'sampled_pass':samples.some(r=>good.has(r.verdict))?'mixed_results':'not_verified',samples};
  });
  const allVerified=endpoints.length===59&&endpoints.every(e=>e.outcome==='sampled_pass');
  console.log(JSON.stringify({type:'summary',completed_at:new Date().toISOString(),layer,gateway_verified:gateway,
    all_endpoints_verified:allVerified,
    endpoints_total:endpoints.length,counts:Object.fromEntries(['sampled_pass','mixed_results','not_verified','action_unverified'].map(v=>[v,endpoints.filter(e=>e.outcome===v).length])),
    limitations:'Sampled behavior only; response structure/identity checked, not external truth of every record. Cached or stale results are labeled; retries never erase failures. No live follow action.',endpoints}));
  // A completed run is not an all-clear. CI/callers must see unverified checks.
  if(!allVerified)process.exitCode=2;
}
if(globalThis.auditSpec)await run(globalThis.auditSpec);
