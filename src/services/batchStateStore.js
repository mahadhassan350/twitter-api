import {createHash, randomBytes} from 'node:crypto';
import {mkdir, readFile, writeFile, rename, unlink, readdir, stat} from 'node:fs/promises';
import {resolve, join} from 'node:path';
import {apiError} from './batchX.js';

// Batch continuations/cooldowns use the existing persistent host volume. This
// deliberately does not alter the shared cache or the original 55 routes.
export function createBatchStateStore(directory, {now=Date.now}={}) {
  let maintenanceAt=0;
  let maintenance;
  const filename=key=>join(directory,createHash('sha256').update(key).digest('hex')+'.json');
  async function cleanExpiredFiles(){
    if(maintenance)return maintenance;
    if(now()<maintenanceAt)return;
    maintenanceAt=now()+60000;
    maintenance=(async()=>{
      const files=await readdir(directory,{withFileTypes:true});
      for(const file of files){
        if(!file.isFile()||!(/^[a-f0-9]{64}\.json$/.test(file.name)))continue;
        const path=join(directory,file.name);
        const details=await stat(path).catch(()=>null);
        if(details&&details.mtimeMs<now()-3600000){
          const entry=await readFile(path,'utf8').then(JSON.parse).catch(()=>null);
          if(entry&&entry.expiresAt<=now())await unlink(path).catch(()=>{});
        }
      }
    })().finally(()=>{maintenance=null;});
    return maintenance;
  }
  return {
    async get(key){
      try{
        const entry=JSON.parse(await readFile(filename(key),'utf8'));
        if(entry.expiresAt<=now()){await unlink(filename(key)).catch(()=>{});return null;}
        return entry.value;
      }catch(error){
        if(error.code==='ENOENT')return null;
        throw apiError(503,'batch_state_unavailable','Saved batch state is temporarily unavailable.');
      }
    },
    async set(key,value,ttlSeconds){
      let temporary;
      try{
        await mkdir(directory,{recursive:true,mode:0o700});
        await cleanExpiredFiles();
        const target=filename(key);
        temporary=target+'.'+randomBytes(8).toString('hex')+'.tmp';
        await writeFile(temporary,JSON.stringify({expiresAt:now()+ttlSeconds*1000,value}),{mode:0o600,flag:'wx'});
        await rename(temporary,target);
      }catch{
        throw apiError(503,'batch_state_unavailable','Batch progress could not be saved. Retry later.');
      }finally{if(temporary)await unlink(temporary).catch(()=>{});}
    }
  };
}

const directory=process.env.BATCH_X_STATE_DIR||
  (process.env.NODE_ENV==='production'?'/data/batch-x-state':resolve('sessions/batch-x-state'));
export const batchStateStore=createBatchStateStore(directory);

// Optional full-profile reuse is bounded and local; an ID-only request no longer
// issues thousands of remote cache writes just to warm unrequested profiles.
const profiles=new Map();
export async function readBatchProfile(id){
  const entry=profiles.get(id);
  if(!entry||entry.until<=Date.now()){profiles.delete(id);return null;}
  return entry.value;
}
export async function writeBatchProfile(id,value){
  profiles.delete(id);profiles.set(id,{until:Date.now()+600000,value});
  while(profiles.size>2000)profiles.delete(profiles.keys().next().value);
}
