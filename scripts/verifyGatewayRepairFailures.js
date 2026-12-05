const base='https://twitter-x-api8.p.rapidapi.com';
const headers={'x-rapidapi-key':process.env.RAPIDAPI_KEY,'x-rapidapi-host':'twitter-x-api8.p.rapidapi.com'};
for(const[path,label]of [
 ['/posts/details-by-ids?tweet_ids=2081803897883046220,1','missing_requested_post'],
 ['/community/search?q=codexnomatchingcommunity79ff53c91','verified_no_community_match'],
 ['/jobs/locations?q=codexnomatchingplace79ff53c91','verified_no_place_match']
].filter(([path])=>!process.env.FAILURE_PATHS||process.env.FAILURE_PATHS.split(',').includes(path.split('?')[0]))){
 const r=await fetch(base+path,{headers,signal:AbortSignal.timeout(45000)});const b=await r.json();
 console.log(JSON.stringify({label,path:path.split('?')[0],status:r.status,error_code:b.error?.code,
  error_message:b.error?.message,partial_success_rejected:!r.ok,returned_post_count:b.data?.tweets?.length??null}));
}
