// Read fresh definition metadata and bounded first pages; never prints credentials or records.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadPersistedAccounts,acquireAccount} from './src/services/accountPool.js';
import {queryIdFromBundle} from './src/services/xWebBundle.js';
const moduleUrl=new URL('src/services/batchWebX.js',pathToFileURL(process.cwd()+'/'));
let source=await readFile(moduleUrl,'utf8');
source=source.replace(/from\s+(['"])([^'"]+)\1/g,(_match,_quote,name)=>`from ${JSON.stringify(name.startsWith('.')?new URL(name,moduleUrl).href:import.meta.resolve(name))}`);
source+='\nexport { currentDefinitions as inspectDefinitions, graphql as inspectGraphql };\n';
try{
  const {inspectDefinitions,inspectGraphql}=await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  await loadPersistedAccounts();const account=await acquireAccount({operationName:'Followers'});
  const definitions=await inspectDefinitions(account);
  console.log(JSON.stringify({type:'definitions',bundle_fingerprint:createHash('sha256').update(definitions.bundle).digest('hex').slice(0,16),
    operations:['Followers','Following','UsersByScreenNames'].map(name=>({operation:name,
      current_query_id:queryIdFromBundle(definitions.bundle,name),captured_query_id:definitions.operations.find(o=>o.operationName===name)?.queryId||null,
      name_present:definitions.bundle.includes(`operationName:"${name}"`)}))}));
  for(const [name,userId]of [['reported','335359445'],['control','11348282']]){
    try{
      const b=await inspectGraphql('Followers',{userId,count:20});
      const subject=b?.data?.user?.result;
      const instructions=subject?.timeline?.timeline?.instructions||subject?.timeline_v2?.timeline?.instructions||subject?.timeline?.instructions;
      console.log(JSON.stringify({check:name,subject_present:Boolean(subject),subject_type:subject?.__typename||null,
        timeline_present:Array.isArray(instructions),x_error_codes:(b.errors||[]).map(e=>e.code).filter(Number.isFinite)}));
    }catch(e){console.log(JSON.stringify({check:name,error_code:e.code,status:e.statusCode,upstream_status:e.upstreamStatus}));}
  }
}catch(e){console.log(JSON.stringify({diagnostic_error:e.code||e.name}));}
process.exit(0);
