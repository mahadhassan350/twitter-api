import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,unlink,rmdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {MockAgent,getGlobalDispatcher,setGlobalDispatcher} from 'undici';
import {buildServer} from '../src/api/server.js';
import {resetXGraphQLProviderForTests} from '../src/services/xGraphqlProvider.js';
import {addAccount,resetAccountPoolForTests} from '../src/services/accountPool.js';

test('an exhausted timeline budget returns a real 503 with safe retry guidance and never sends another known-over-budget request',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'capacity-response-test-')),operations=join(dir,'operations.json');
 const settings={UPSTREAM_PROVIDER:'x_graphql',NODE_ENV:'production',READ_THROUGH_CACHE_ENABLED:'false',LOG_ENABLED:'false',
  ACCOUNT_STORE_PATH:join(dir,'absent.json'),OPERATION_STORE_PATH:operations,REQUIRE_X_CURL_CAPTURE:'false',X_ACCOUNT_MIN_INTERVAL_MS:'1',X_ACCOUNT_ACQUIRE_TIMEOUT_MS:'5'};
 const previous=Object.fromEntries(Object.keys(settings).map(k=>[k,process.env[k]]));
 const dispatcher=getGlobalDispatcher(),agent=new MockAgent();agent.disableNetConnect();let app;
 try{
  Object.assign(process.env,settings);setGlobalDispatcher(agent);resetAccountPoolForTests();resetXGraphQLProviderForTests();
  addAccount({accountKey:'fixture',authorization:'Bearer fixture',cookieString:'ct0=fixture',csrfToken:'fixture'});
  await writeFile(operations,JSON.stringify({operations:[{operationName:'UserTweets',queryId:'fixture',variables:{userId:'123',count:20},headers:{}}]}));
  const reset=Math.ceil(Date.now()/1000)+60;
  agent.get('https://x.com').intercept({path:/\/i\/api\/graphql\/fixture\/UserTweets\?/,method:'GET'}).reply(200,
   {data:{user:{result:{timeline:{timeline:{instructions:[{entries:[{content:{itemContent:{tweet_results:{result:{rest_id:'10',legacy:{id_str:'10',full_text:'real mocked upstream response'}}}}}}]}]}}}}}},
   {headers:{'x-rate-limit-limit':'50','x-rate-limit-remaining':'0','x-rate-limit-reset':String(reset)}});
  app=buildServer();
  const success=await app.inject({method:'GET',url:'/user/timeline?user_id=123&count=1'});
  assert.equal(success.statusCode,200);assert.equal(success.json().data.items[0].id,'10');
  const denied=await app.inject({method:'GET',url:'/user/timeline?user_id=123&count=1'});
  assert.equal(denied.statusCode,503);assert.equal(denied.json().error.code,'account_pool_exhausted');
  assert.match(denied.json().error.message,/upstream capacity/i);
  assert.equal(denied.json().error.retry_at,new Date(reset*1000).toISOString());
  assert.ok(Number(denied.headers['retry-after'])>0);assert.equal(denied.headers['cache-control'],'no-store, max-age=0');
  assert.equal(denied.json().data,undefined);agent.assertNoPendingInterceptors();
 }finally{
  if(app)await app.close();setGlobalDispatcher(dispatcher);await agent.close();resetAccountPoolForTests();resetXGraphQLProviderForTests();
  for(const[k,v]of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  await unlink(operations);await rmdir(dir);
 }
});
