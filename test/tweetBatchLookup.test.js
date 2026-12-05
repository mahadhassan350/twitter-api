import test from 'node:test';
import assert from 'node:assert/strict';
import {requestedTweetIds,lookupTweetsIndividually,tweetIdsQuery,MAX_TWEET_IDS} from '../src/services/tweetBatchLookup.js';
import {normalizeResponse,usersFromGraphQL} from '../src/services/normalizer.js';
test('singular post fallback fetches each ID once and excludes embedded unrequested posts',async()=>{
  const calls=[];const result=await lookupTweetsIndividually(['1','2'],async id=>{calls.push(id);return {tweets:[{id:'99',text:'quoted'},{id,text:'requested'}]};});
  assert.deepEqual(calls,['1','2']);assert.deepEqual(result.tweets.map(t=>t.id),['1','2']);
});
test('a missing requested post fails the batch instead of returning partial success',async()=>{
  await assert.rejects(lookupTweetsIndividually(['1','2'],async id=>({tweets:[{id:id==='1'?id:'99'}]})),{code:'upstream_incomplete_post_lookup',statusCode:502});
  for(const input of ['', '1,1', 'x', Array(101).fill('1')])assert.throws(()=>requestedTweetIds(input),{statusCode:400});
});
test('multi-post normalization preserves request order and verifies all requested identities',()=>{
  const tweet=id=>({rest_id:id,legacy:{id_str:id,full_text:'post'}});
  const payload={results:[tweet('1'),tweet('2'),tweet('99')]};
  assert.deepEqual(normalizeResponse('tweet','details_by_ids',{tweet_ids:'2,1'},'x_graphql',payload).tweets.map(t=>t.id),['2','1']);
  assert.throws(()=>normalizeResponse('tweet','details_by_ids',{tweet_ids:'1,3'},'x_graphql',payload),{statusCode:502,code:'upstream_incomplete_post_lookup'});
});
test('recursive user parsing discards global IDs and incomplete user-shaped metadata',()=>{
  const payload={valid:{__typename:'User',rest_id:'123',core:{screen_name:'real',name:'Real'}},global:{id:'VXNlcjoxMjM=',legacy:{name:'metadata'}},partial:{rest_id:'456',legacy:{name:'incomplete'}}};
  assert.deepEqual(usersFromGraphQL(payload).map(u=>u.id),['123']);
});
test('community search validates its actual result slice and distinguishes empty from invalid responses',()=>{
  assert.throws(()=>normalizeResponse('community','search',{},'x_graphql',{data:{viewer:{}}}),{statusCode:502});
  assert.throws(()=>normalizeResponse('community','search',{},'x_graphql',{data:{communities_search_slice:{items_results:[]}}}),{statusCode:404,code:'no_community_search_results'});
  const payload={data:{communities_search_slice:{items_results:[{result:{__typename:'Community',rest_id:'123',name:'Technology',member_count:42}}]}}};
  const result=normalizeResponse('community','search',{},'x_graphql',payload);
  assert.equal(result.communities[0].id,'123');assert.equal(result.items[0].type,'community');
});
test('Explore preserves typed real trends even when X supplies no posts',()=>{
  const result=normalizeResponse('explore','page',{},'x_graphql',{data:{entries:[{__typename:'TimelineTrend',name:'#real',trend_url:'https://x.com/search?q=real'}]}});
  assert.equal(result.items[0].type,'trend');assert.equal(result.trends.length,1);
  assert.throws(()=>normalizeResponse('explore','page',{},'x_graphql',{data:{}}),{statusCode:502,code:'upstream_empty_explore_response'});
});
test('empty community recommendations are a retryable error, not a fabricated empty success',()=>{
  assert.throws(()=>normalizeResponse('community','explore',{},'x_graphql',{data:{viewer:{}}}),{statusCode:502,code:'upstream_empty_community_explore'});
});
test('job location search requires the real typeahead shape and rejects unrelated job-search data',()=>{
  assert.throws(()=>normalizeResponse('jobs','locations',{},'x_graphql',{data:{job_search:{items_results:[]}}}),{statusCode:502,code:'upstream_invalid_job_location_response'});
  assert.throws(()=>normalizeResponse('jobs','locations',{},'x_graphql',{data:{location_type_ahead:[]}}),{statusCode:404,code:'no_job_locations'});
});
test('multi-ID parsing accepts commas, repeated and aliased parameters and keeps request order',()=>{
  const ids=q=>tweetIdsQuery(q).tweet_ids;
  assert.equal(ids({tweet_ids:'3,1,2'}),'3,1,2');
  assert.equal(ids({tweet_ids:['3','1','2']}),'3,1,2');
  assert.equal(ids({tweet_ids:['3,1','2']}),'3,1,2');
  assert.equal(ids({tweet_ids:' 3, 1 ,2, '}),'3,1,2');
  assert.equal(ids({tweet_ids:'3 1\n2'}),'3,1,2');
  assert.equal(ids({ids:'3,1,2'}),'3,1,2');
  assert.equal(ids({tweetIds:'3,1,2'}),'3,1,2');
  assert.equal(ids({'tweet_ids[]':['3','1','2']}),'3,1,2');
  assert.deepEqual(tweetIdsQuery({ids:'3,1',lang:'en'}),{lang:'en',tweet_ids:'3,1'});
  assert.deepEqual(tweetIdsQuery({lang:'en'}),{lang:'en'});
  assert.equal(requestedTweetIds(Array.from({length:MAX_TWEET_IDS},(_,i)=>String(i+1)).join(',')).length,MAX_TWEET_IDS);
  for(const q of [{tweet_ids:''},{tweet_ids:'1,1'},{ids:'1;2'},{tweet_ids:'[1,2]'},{tweet_ids:Array.from({length:MAX_TWEET_IDS+1},(_,i)=>String(i+1))}])
    assert.throws(()=>tweetIdsQuery(q),{statusCode:400,code:'bad_request'});
});
