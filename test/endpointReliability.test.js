import test from 'node:test';
import assert from 'node:assert/strict';
import {buildVariables,endpointOperations} from '../src/services/xGraphqlProvider.js';
import {normalizeResponse,tweetsFromGraphQL} from '../src/services/normalizer.js';

test('every mapped GraphQL request discards captured pagination and respects explicit caller pagination',()=>{
 for(const [route,operationName] of Object.entries(endpointOperations)){
  const [domain,endpoint]=route.split(':');
  const template={operationName,variables:{cursor:'captured-final-page',count:20}};
  assert.equal(Object.hasOwn(buildVariables(template,domain,endpoint,{}),'cursor'),false,route);
  assert.equal(buildVariables(template,domain,endpoint,{cursor:'customer-page'}).cursor,'customer-page',route);
  assert.equal(template.variables.cursor,'captured-final-page');
 }
});

test('list search sends the customer query to the actual rawQuery variable',()=>{
 const variables=buildVariables({operationName:'ListSearchTimeline',variables:{rawQuery:'captured query',cursor:'old'}},'list','search',{q:'customer query'});
 assert.equal(variables.rawQuery,'customer query');
});

test('job search drops captured location and unrelated filters while preserving required null fields',()=>{
 const template={operationName:'JobSearchQueryScreenJobsQuery',variables:{cursor:'old',searchParams:{keyword:'old',job_location_id:'captured-id',job_location:'captured city',job_location_type:'OnSite',company_name:'captured company',employment_type:'contract',industry:'old',seniority_level:'senior'}}};
 const vars=buildVariables(template,'jobs','search',{q:'engineer'});
 assert.equal(vars.searchParams.keyword,'engineer');
 for(const key of Object.keys(template.variables.searchParams).filter(k=>k!=='keyword'))assert.equal(vars.searchParams[key],null,key);
 assert.equal(buildVariables(template,'jobs','search',{q:'engineer',location:'London'}).searchParams.job_location,'London');
});

test('all GraphQL normalization branches reject error envelopes, even with partial data',()=>{
 for(const route of Object.keys(endpointOperations)){
  const [domain,endpoint]=route.split(':');
  assert.throws(()=>normalizeResponse(domain,endpoint,{},'x_graphql',{data:{},errors:[{code:88,message:'private upstream error'}]}),{statusCode:502,code:'upstream_graphql_error'},route);
 }
});

const post=id=>({rest_id:id,legacy:{id_str:id,full_text:'fixture'}});
test('a post lookup never substitutes an unrelated post from the conversation',()=>{
 for(const endpoint of ['info','thread'])assert.throws(()=>normalizeResponse('tweet',endpoint,{tweet_id:'123'},'x_graphql',{data:{tweet:post('456')}}),{statusCode:502,code:'upstream_identity_mismatch'});
 assert.equal(normalizeResponse('tweet','info',{tweet_id:'123'},'x_graphql',{data:{tweets:[post('456'),post('123')]}}).tweet.id,'123');
});

test('profile lookup verifies the requested username rather than returning a nested user',()=>{
 const user={rest_id:'123',legacy:{id_str:'123',screen_name:'other'}};
 assert.throws(()=>normalizeResponse('user','info',{username:'requested'},'x_graphql',{data:{user:{result:user}}}),{statusCode:502,code:'upstream_identity_mismatch'});
});

test('an unavailable optional list banner cannot hide a valid list, but fatal or unverified list responses fail',()=>{
 const list={__typename:'List',rest_id:'123',name:'Science',member_count:2};
 const error={code:214,path:['data','list','default_banner_media_results','result']};
 const data={data:{list},errors:[error]};
 const result=normalizeResponse('list','details',{list_id:'123'},'x_graphql',data);
 assert.equal(result.list.id,'123');assert.equal(result.warnings[0].code,'upstream_optional_asset_unavailable');
 assert.throws(()=>normalizeResponse('list','details',{list_id:'123'},'x_graphql',{...data,errors:[error,{code:88}]}),{code:'upstream_graphql_error'});
 assert.throws(()=>normalizeResponse('list','details',{list_id:'123'},'x_graphql',{data:{},errors:[error]}),{code:'upstream_graphql_error'});
 assert.throws(()=>normalizeResponse('list','details',{list_id:'999'},'x_graphql',data),{code:'upstream_identity_mismatch'});
});

test('user collections distinguish malformed responses from genuine empty timelines',()=>{
 for(const endpoint of ['timeline','replies','highlights','followers','following','verified_followers','followers_ids','following_ids']){
  for(const invalid of [{},{data:{user:{}}},{data:{user:{result:{__typename:'User'}}}}]){
   assert.throws(()=>normalizeResponse('user',endpoint,{user_id:'123'},'x_graphql',invalid),{code:'upstream_invalid_user_timeline'},endpoint);
  }
  const empty={data:{user:{result:{rest_id:'123',timeline:{timeline:{instructions:[]}}}}}};
  const result=normalizeResponse('user',endpoint,{user_id:'123'},'x_graphql',empty);
  assert.deepEqual(result.items||result.ids||result.users,[]);
  assert.throws(()=>normalizeResponse('user',endpoint,{user_id:'456'},'x_graphql',empty),{code:'upstream_invalid_user_timeline'});
 }
});

test('user timelines exclude embedded quotes, respect counts, and followers exclude the profile subject',()=>{
 const first=post('10');first.quoted_status_result={result:post('99')};
 const page={data:{user:{result:{rest_id:'123',legacy:{id_str:'123',screen_name:'subject'},timeline:{timeline:{instructions:[{entries:[
  {content:{itemContent:{tweet_results:{result:first}}}},
  {content:{itemContent:{tweet_results:{result:post('11')}}}},
  {content:{itemContent:{user_results:{result:{rest_id:'456',legacy:{id_str:'456',screen_name:'follower'}}}}}}
 ]}]}}}}}};
 assert.deepEqual(normalizeResponse('user','timeline',{user_id:'123'},'x_graphql',page).items.map(x=>x.id),['10','11']);
 assert.deepEqual(normalizeResponse('user','timeline',{user_id:'123',count:1},'x_graphql',page).items.map(x=>x.id),['10']);
 assert.deepEqual(normalizeResponse('user','followers',{user_id:'123'},'x_graphql',page).users.map(x=>x.id),['456']);
});

test('conversation IDs never replace post IDs or collapse multiple replies into one post',()=>{
 const data={posts:[{rest_id:'10',legacy:{full_text:'first',conversation_id_str:'1'}},
  {rest_id:'11',legacy:{full_text:'second',conversation_id_str:'1'}},
  {legacy:{full_text:'unidentified',conversation_id_str:'1'}}]};
 assert.deepEqual(tweetsFromGraphQL(data).map(x=>x.id),['10','11']);
});
