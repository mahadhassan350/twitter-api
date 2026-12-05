// Bounded isolated pagination-shape diagnostic; no follower IDs or cursors are printed.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
try{
 const moduleUrl=new URL('src/services/batchWebX.js',pathToFileURL(process.cwd()+'/'));
 let source=await readFile(moduleUrl,'utf8');
 source=source.replace(/from\s+(['"])([^'"]+)\1/g,(_match,_quote,name)=>`from ${JSON.stringify(name.startsWith('.')?new URL(name,moduleUrl).href:import.meta.resolve(name))}`);
 source+='\nexport {graphql as inspectGraphql};\n';
 const module=await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
 let cursor,previous;const seen=new Set(),recent=[];
 for(let n=1;n<=65;n++){
  const b=await module.inspectGraphql('Followers',{userId:'335359445',count:200,...(cursor?{cursor}:{})});
  const subject=b?.data?.user?.result;
  const instructions=subject?.timeline?.timeline?.instructions||subject?.timeline_v2?.timeline?.instructions||subject?.timeline?.instructions||[];
  const parsed=module.parseWebFollowPage(b,'335359445');
  const before=seen.size;parsed.ids.forEach(id=>seen.add(id));
  const entries=instructions.flatMap(i=>i.entries||[]);
  const bottoms=entries.filter(e=>e?.content?.cursorType==='Bottom');
  const row={page:n,page_ids:parsed.ids.length,new_ids:seen.size-before,total_unique:seen.size,
   instructions:instructions.map(i=>({type:i.type,direction:i.direction,keys:Object.keys(i)})),
   bottom_cursor_zero:bottoms.some(e=>e.content.value==='0'),bottom_cursor_negative_one:bottoms.some(e=>e.content.value==='-1'),
   bottom_cursor_zero_prefix:bottoms.some(e=>String(e.content.value).startsWith('0|')),
   cursor_present:Boolean(parsed.nextCursor),cursor_repeated:parsed.nextCursor===cursor,
   entry_types:[...new Set(entries.map(e=>e?.content?.__typename||e?.content?.entryType||e?.content?.itemContent?.itemType||'unknown'))]};
  recent.push(row);if(recent.length>5)recent.shift();
  if(n%10===0)console.log(JSON.stringify({progress_page:n,total_unique:seen.size}));
  if(!parsed.nextCursor||parsed.nextCursor===cursor||parsed.ids.length===0){console.log(JSON.stringify({terminal_observation:true,recent}));break;}
  previous=cursor;cursor=parsed.nextCursor;
 }
}catch(e){console.log(JSON.stringify({diagnostic_error:e.code||e.name,status:e.statusCode,upstream_status:e.upstreamStatus}));}
process.exit(0);
