// Isolated real-X stale-definition probe. No deployed server memory/files are modified.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {loadPersistedAccounts,acquireAccount} from './src/services/accountPool.js';
import {queryIdFromBundle} from './src/services/xWebBundle.js';
import {metricsSnapshot} from './src/services/metrics.js';
try{
  const moduleUrl=new URL('src/services/batchWebX.js',pathToFileURL(process.cwd()+'/'));
  let source=await readFile(moduleUrl,'utf8');
  source=source.replace(/from\s+(['"])([^'"]+)\1/g,(_match,_quote,name)=>`from ${JSON.stringify(name.startsWith('.')?new URL(name,moduleUrl).href:import.meta.resolve(name))}`);
  source+='\nexport {currentDefinitions as inspectDefinitions,graphql as inspectGraphql,requestCosts as inspectCosts};\n';
  const module=await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  await loadPersistedAccounts();const account=await acquireAccount({operationName:'Followers'});
  const definitions=await module.inspectDefinitions(account);
  const queryId=queryIdFromBundle(definitions.bundle,'Followers');assert.ok(queryId);
  const needle=`queryId:"${queryId}",operationName:"Followers"`;assert.ok(definitions.bundle.includes(needle));
  definitions.bundle=definitions.bundle.replace(needle,'queryId:"stale_definition_probe_404",operationName:"Followers"');
  const payload=await module.inspectGraphql('Followers',{userId:'335359445',count:20});
  const page=module.parseWebFollowPage(payload,'335359445');
  const attempts=module.inspectCosts.get(payload);
  const counters=metricsSnapshot().counters;
  const notFound=counters['batch_x_web_requests_total{operation=Followers,status=404}']||0;
  const success=counters['batch_x_web_requests_total{operation=Followers,status=200}']||0;
  assert.equal(attempts,2);assert.equal(notFound,1);assert.equal(success,1);assert.ok(page.ids.length>0);
  console.log(JSON.stringify({recovered:true,isolated_probe:true,first_upstream_status:404,retry_upstream_status:200,
    data_attempts:attempts,verified_members:page.ids.length,credentials_or_records_printed:false}));
  process.exit(0);
}catch(error){console.log(JSON.stringify({recovered:false,error_code:error.code||error.name,upstream_status:error.upstreamStatus}));process.exit(1);}
