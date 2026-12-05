import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,unlink,rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {MockAgent,getGlobalDispatcher,setGlobalDispatcher} from 'undici';
import {fetchXGraphQL,resetXGraphQLProviderForTests} from '../src/services/xGraphqlProvider.js';
import {addAccount,accountStats,resetAccountPoolForTests} from '../src/services/accountPool.js';
import {enqueueTransactionHeaders,takeQueuedTransactionHeaders,resetTransactionHeaderPoolForTests} from '../src/browser/transactionHeaderPool.js';

test('server dependency failures get one bounded retry without treating credentials as bad or retrying rate errors',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'endpoint-dependency-test-'));
 const operations=join(dir,'operations.json');
 const settings={ACCOUNT_STORE_PATH:join(dir,'absent-accounts.json'),OPERATION_STORE_PATH:operations,REQUIRE_X_CURL_CAPTURE:'false',X_GRAPHQL_ATTEMPTS:'2',X_ACCOUNT_MIN_INTERVAL_MS:'1'};
 const previous=Object.fromEntries(Object.keys(settings).map(k=>[k,process.env[k]]));
 const dispatcher=getGlobalDispatcher();
 const dependency={data:{job_search:null},errors:[{extensions:{kind:'Operational',name:'DependencyError',source:'Server'}}]};
 const valid={data:{job_search:{items_results:[{__typename:'ApiJob',job_id:'123',title:'Engineer',company:'Fixture'}]}}};
 let agent;
 try{
  Object.assign(process.env,settings);
  await writeFile(operations,JSON.stringify({operations:[{operationName:'JobSearchQueryScreenJobsQuery',queryId:'fixture-query',variables:{count:25},headers:{}}]}));
  for(const scenario of ['recovery','persistent','rate_error','operation_404_recovery','operation_404_persistent']){
   resetAccountPoolForTests();resetXGraphQLProviderForTests();
   addAccount({accountKey:'fixture',authorization:'Bearer fixture',cookieString:'ct0=fixture; auth_token=fixture',csrfToken:'fixture'});
   agent=new MockAgent();agent.disableNetConnect();setGlobalDispatcher(agent);
   const pool=agent.get('https://x.com');
   const intercept=(body,status=200)=>pool.intercept({path:/\/i\/api\/graphql\/fixture-query\/JobSearchQueryScreenJobsQuery\?/,method:'GET'}).reply(status,body);
   if(scenario==='rate_error')intercept({errors:[{code:88}]});
   else if(scenario.startsWith('operation_404')){intercept({},404);intercept(scenario==='operation_404_recovery'?valid:{},scenario==='operation_404_recovery'?200:404);}
   else{intercept(dependency);intercept(scenario==='recovery'?valid:dependency);}
   if(['recovery','operation_404_recovery'].includes(scenario)){
    const response=await fetchXGraphQL('jobs','search',{q:'engineer'});
    assert.equal(response.jobs[0].id,'123');
   }else await assert.rejects(fetchXGraphQL('jobs','search',{q:'engineer'}),{code:scenario==='persistent'?'upstream_dependency_unavailable':scenario==='operation_404_persistent'?'upstream_operation_unavailable':'upstream_graphql_error',statusCode:scenario==='rate_error'?502:503});
   assert.equal(accountStats()[0].requestCount,scenario==='rate_error'?1:2);
   assert.equal(accountStats()[0].failCount,0);
   agent.assertNoPendingInterceptors();await agent.close();agent=null;
  }
 }finally{
  setGlobalDispatcher(dispatcher);if(agent)await agent.close();
  resetAccountPoolForTests();resetXGraphQLProviderForTests();
  for(const[k,v]of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  await unlink(operations);await rmdir(dir);
 }
});

test('successive follower requests use fresh transaction headers instead of replaying a capture',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'endpoint-followers-test-')),operations=join(dir,'operations.json');
 const settings={ACCOUNT_STORE_PATH:join(dir,'absent.json'),OPERATION_STORE_PATH:operations,REQUIRE_X_CURL_CAPTURE:'false',X_ACCOUNT_MIN_INTERVAL_MS:'1',
  X_TRANSACTION_HEADER_GENERATOR_ENABLED:'false',X_TRANSACTION_HEADER_REQUIRE_PREFETCH:'true',X_TRANSACTION_HEADER_QUEUE_HIGH_WATERMARK:'1',X_TRANSACTION_HEADER_QUEUE_LOW_WATERMARK:'1',X_TRANSACTION_HEADER_RESERVE_SECONDS:'1'};
 const previous=Object.fromEntries(Object.keys(settings).map(k=>[k,process.env[k]]));
 const dispatcher=getGlobalDispatcher(),agent=new MockAgent();agent.disableNetConnect();
 try{
  Object.assign(process.env,settings);setGlobalDispatcher(agent);
  resetAccountPoolForTests();resetXGraphQLProviderForTests();resetTransactionHeaderPoolForTests();
  addAccount({accountKey:'fixture',authorization:'Bearer fixture',cookieString:'ct0=fixture; auth_token=fixture',csrfToken:'fixture'});
  await writeFile(operations,JSON.stringify({operations:[{operationName:'Followers',queryId:'fixture-followers',variables:{count:20},headers:{'x-client-transaction-id':'old-captured-header'}}]}));
  for(let i=1;i<=5;i++)await enqueueTransactionHeaders('Followers',{'x-client-transaction-id':'fresh-fixture-'+i});
  const payload={data:{user:{result:{timeline:{timeline:{instructions:[]}}}}}};
  for(let i=1;i<=2;i++)agent.get('https://x.com').intercept({method:'GET',path:/\/i\/api\/graphql\/fixture-followers\/Followers\?/,
   headers:{'x-client-transaction-id':'fresh-fixture-'+i}}).reply(200,payload);
  for(let i=1;i<=2;i++)assert.deepEqual((await fetchXGraphQL('user','followers',{user_id:'123'})).users,[]);
  agent.assertNoPendingInterceptors();assert.equal(accountStats()[0].failCount,0);
 }finally{
  setGlobalDispatcher(dispatcher);await agent.close();
  while(await takeQueuedTransactionHeaders('Followers')){}
  resetAccountPoolForTests();resetXGraphQLProviderForTests();resetTransactionHeaderPoolForTests();
  for(const[k,v]of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  await unlink(operations);await rmdir(dir);
 }
});
