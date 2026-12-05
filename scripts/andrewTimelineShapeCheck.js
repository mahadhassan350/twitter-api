// Load the deployed read implementation into an isolated diagnostic process.
// An extra in-memory export exposes only the existing GET routine; no server files are changed.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const moduleUrl=new URL('src/services/batchWebX.js',pathToFileURL(process.cwd()+'/'));
let source=await readFile(moduleUrl,'utf8');
source=source.replace(/from\s+(['"])([^'"]+)\1/g,(_match,_quote,name)=>`from ${JSON.stringify(name.startsWith('.')?new URL(name,moduleUrl).href:import.meta.resolve(name))}`);
source+='\nexport { graphql as inspectGraphql };\n';
let inspectGraphql;
try {({inspectGraphql}=await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`));}
catch(e){console.log(JSON.stringify({diagnostic_load_error:e.code||e.name}));process.exit(1);}
for(const [label,userId]of [['reported_id','987654321'],['control_id','2244994945']]) {
  try {
    const b=await inspectGraphql('Followers',{userId,count:20});
    const subject=b?.data?.user?.result;
    const instructions=subject?.timeline?.timeline?.instructions||subject?.timeline_v2?.timeline?.instructions||subject?.timeline?.instructions;
    const reason=subject?.reason||subject?.message;
    console.log(JSON.stringify({check:label,top_keys:Object.keys(b||{}),user_container_keys:Object.keys(b?.data?.user||{}),
      subject_present:Boolean(subject),subject_type:subject?.__typename||null,
      subject_keys:Object.keys(subject||{}),timeline_instructions_present:Array.isArray(instructions),
      unavailable_reason:typeof reason==='string'&&reason.length<200?reason:null,
      x_error_codes:(b?.errors||[]).map(e=>e.code).filter(Number.isFinite),
      x_error_messages:(b?.errors||[]).map(e=>e.message).filter(m=>typeof m==='string'&&m.length<200)}));
  }catch(e){console.log(JSON.stringify({check:label,error_code:e.code,status:e.statusCode,upstream_status:e.upstreamStatus}));}
}
process.exit(0);
