import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {MockAgent,getGlobalDispatcher,setGlobalDispatcher} from 'undici';
import {buildServer} from '../src/api/server.js';
import {resetXGraphQLProviderForTests} from '../src/services/xGraphqlProvider.js';
import {addAccount,resetAccountPoolForTests} from '../src/services/accountPool.js';

// The route used to keep only what X's single-post operation returned for the
// first ID. Each spelling below must come back with every post, in request order.
test('posts by IDs returns every requested post in order for comma, repeated and aliased IDs',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'posts-by-ids-test-')),operations=join(dir,'operations.json');
  const settings={UPSTREAM_PROVIDER:'x_graphql',READ_THROUGH_CACHE_ENABLED:'false',LIVE_DATA_PLANE_ENABLED:'false',LOG_ENABLED:'false',
    ACCOUNT_STORE_PATH:join(dir,'absent.json'),OPERATION_STORE_PATH:operations,REQUIRE_X_CURL_CAPTURE:'false',X_ACCOUNT_MIN_INTERVAL_MS:'1',X_GRAPHQL_ATTEMPTS:'1'};
  const previous=Object.fromEntries(Object.keys(settings).map(k=>[k,process.env[k]]));
  const dispatcher=getGlobalDispatcher(),agent=new MockAgent();agent.disableNetConnect();let app;
  try{
    Object.assign(process.env,settings);setGlobalDispatcher(agent);resetAccountPoolForTests();resetXGraphQLProviderForTests();
    addAccount({accountKey:'fixture',authorization:'Bearer fixture',cookieString:'ct0=fixture',csrfToken:'fixture'});
    await writeFile(operations,JSON.stringify({operations:[{operationName:'TweetResultByRestId',queryId:'fixture',variables:{tweetId:'1'},headers:{}}]}));
    const calls=[];
    agent.get('https://x.com').intercept({path:/\/i\/api\/graphql\/fixture\/TweetResultByRestId\?/,method:'GET'}).reply(200,opts=>{
      const id=JSON.parse(new URL(opts.path,'https://x.com').searchParams.get('variables')).tweetId;calls.push(id);
      return {data:{tweetResult:{result:{__typename:'Tweet',rest_id:id,legacy:{id_str:id,full_text:`post ${id}`}}}}};
    }).persist();
    app=buildServer();
    for(const query of ['tweet_ids=30,10,20','tweet_ids=30&tweet_ids=10&tweet_ids=20','tweet_ids=30,10&tweet_ids=20','tweet_ids=30,%2010,20,',
      'ids=30,10,20','tweetIds=30,10,20','tweet_ids[]=30&tweet_ids[]=10&tweet_ids[]=20']){
      for(const path of ['/posts/details-by-ids','/posts/details-by-ids-v2']){
        calls.length=0;
        const response=await app.inject({method:'GET',url:`${path}?${query}`});
        assert.equal(response.statusCode,200,`${path}?${query}: ${response.body}`);
        assert.deepEqual(response.json().data.tweets.map(t=>t.id),['30','10','20'],`${path}?${query}`);
        assert.equal(response.json().meta.result_count,3);
        assert.deepEqual(calls,['30','10','20'],'one upstream call per ID');
      }
    }
    for(const query of ['','tweet_ids=','tweet_ids=1,1','ids=1;2']){
      const response=await app.inject({method:'GET',url:`/posts/details-by-ids?${query}`});
      assert.equal(response.statusCode,400,query);
    }
  }finally{
    await app?.close();setGlobalDispatcher(dispatcher);await agent.close();
    for(const [k,v] of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
    resetAccountPoolForTests();resetXGraphQLProviderForTests();
  }
});
