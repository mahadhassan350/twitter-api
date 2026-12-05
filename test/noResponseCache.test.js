import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,unlink,rmdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {MockAgent,getGlobalDispatcher,setGlobalDispatcher} from 'undici';
import {buildServer} from '../src/api/server.js';
import {resetXGraphQLProviderForTests} from '../src/services/xGraphqlProvider.js';
import {addAccount,resetAccountPoolForTests} from '../src/services/accountPool.js';
import {getCache,setCache} from '../src/services/cache.js';
import {publishMaterializedView} from '../src/services/liveData.js';
import {stableHash} from '../src/utils/hash.js';
import {createWebBatchService} from '../src/services/batchWebX.js';

test('fresh-only mode ignores stored, materialized and stale data, fetches changes, and sets no-store',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'fresh-response-test-')),operations=join(dir,'operations.json');
 const settings={UPSTREAM_PROVIDER:'x_graphql',READ_THROUGH_CACHE_ENABLED:'false',LIVE_DATA_PLANE_ENABLED:'true',LOG_ENABLED:'false',
  ACCOUNT_STORE_PATH:join(dir,'absent.json'),OPERATION_STORE_PATH:operations,REQUIRE_X_CURL_CAPTURE:'false',X_ACCOUNT_MIN_INTERVAL_MS:'1',X_GRAPHQL_ATTEMPTS:'1'};
 const previous=Object.fromEntries(Object.keys(settings).map(k=>[k,process.env[k]]));
 const dispatcher=getGlobalDispatcher(),agent=new MockAgent();agent.disableNetConnect();let app;
 try{
  Object.assign(process.env,settings);setGlobalDispatcher(agent);resetAccountPoolForTests();resetXGraphQLProviderForTests();
  addAccount({accountKey:'fixture',authorization:'Bearer fixture',cookieString:'ct0=fixture',csrfToken:'fixture'});
  await writeFile(operations,JSON.stringify({operations:[{operationName:'UserByScreenName',queryId:'fixture',variables:{screen_name:'captured'},headers:{}}]}));
  const params={username:'fixture'},key=`public:user:info:${stableHash(params)}:reliability-v3`;
  const poison={user:{id:'123',username:'fixture',name:'old stored value'}};
  await setCache(key,poison,300);await setCache('stale:'+key,poison,300);
  await publishMaterializedView({domain:'user',endpoint:'info',params,data:poison,validationRevision:3});
  const pool=agent.get('https://x.com');
  for(const name of ['fresh one','fresh two'])pool.intercept({path:/\/i\/api\/graphql\/fixture\/UserByScreenName\?/,method:'GET'}).reply(200,
   {data:{user:{result:{rest_id:'123',legacy:{id_str:'123',screen_name:'fixture',name}}}}});
  pool.intercept({path:/\/i\/api\/graphql\/fixture\/UserByScreenName\?/,method:'GET'}).reply(503,{});
  app=buildServer();
  for(const name of ['fresh one','fresh two']){
   const response=await app.inject({method:'GET',url:'/user/info?username=fixture'});
   assert.equal(response.statusCode,200);assert.equal(response.json().data.user.name,name);
   assert.equal(response.json().meta.cache,'bypass');assert.equal(response.headers['cache-control'],'no-store, max-age=0');
  }
  assert.deepEqual(await getCache(key),poison);
  const failed=await app.inject({method:'GET',url:'/user/info?username=fixture'});
  assert.equal(failed.statusCode,503);assert.ok(failed.json().error);assert.equal(failed.json().data,undefined);
  assert.equal(failed.headers['cache-control'],'no-store, max-age=0');agent.assertNoPendingInterceptors();
 }finally{
  if(app)await app.close();setGlobalDispatcher(dispatcher);await agent.close();resetAccountPoolForTests();resetXGraphQLProviderForTests();
  for(const[k,v]of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  await unlink(operations);await rmdir(dir);
 }
});

test('fresh-only batch profiles ignore reusable profiles and bill the real upstream work on each call',async()=>{
 const previous=process.env.READ_THROUGH_CACHE_ENABLED;process.env.READ_THROUGH_CACHE_ENABLED='false';
 let reads=0,writes=0,lookups=0;
 const provider=createWebBatchService({readProfile:async()=>{reads++;return {user:{id:'10',username:'fixture',description:'old',followers_count:1,following_count:1}};},
  writeProfile:async()=>{writes++;},rest:async()=>[{id_str:'10',screen_name:'fixture'}],
  graphql:async()=>({data:{users:[{__typename:'User',rest_id:'10',core:{screen_name:'fixture',name:'Fixture'},
   legacy:{description:'fresh '+(++lookups),followers_count:12,friends_count:3}}]}})});
 try{
  for(let i=1;i<=2;i++){
   const result=await provider.lookupProfiles(['10']);assert.equal(result.cache,'bypass');
   assert.equal(result.results[0].user.description,'fresh '+i);assert.equal(result.upstream_requests,2);assert.equal(result.billing_units,2);
  }
  assert.equal(reads,0);assert.equal(writes,0);assert.equal(lookups,2);
 }finally{if(previous===undefined)delete process.env.READ_THROUGH_CACHE_ENABLED;else process.env.READ_THROUGH_CACHE_ENABLED=previous;}
});
