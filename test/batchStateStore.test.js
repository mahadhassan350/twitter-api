import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, rm, readdir, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createBatchStateStore,readBatchProfile,writeBatchProfile} from '../src/services/batchStateStore.js';

test('batch state survives a store restart, expires, and never uses supplied keys as paths',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'batch-state-'));
  let clock=Date.now();
  try{
    const first=createBatchStateStore(directory,{now:()=>clock});
    await first.set('../../private-cursor',{customerId:'alice',buffer:['10','11']},1);
    const second=createBatchStateStore(directory,{now:()=>clock});
    assert.deepEqual(await second.get('../../private-cursor'),{customerId:'alice',buffer:['10','11']});
    assert.ok((await readdir(directory)).every(name=>/^[a-f0-9]{64}\.json$/.test(name)));
    clock+=1001;
    assert.equal(await second.get('../../private-cursor'),null);
  }finally{await rm(directory,{recursive:true,force:true});}
});

test('parallel state writes remain independently readable; storage failure is a clear non-200 error',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'batch-state-'));
  try{
    const store=createBatchStateStore(directory);
    await Promise.all(Array.from({length:20},(_,i)=>store.set(`cursor-${i}`,{i},3600)));
    for(let i=0;i<20;i++)assert.deepEqual(await store.get(`cursor-${i}`),{i});
    const bad=join(directory,'not-a-directory');await writeFile(bad,'fixture');
    await assert.rejects(createBatchStateStore(bad).set('cursor',{},3600),e=>e.statusCode===503&&e.code==='batch_state_unavailable');
  }finally{await rm(directory,{recursive:true,force:true});}
});

test('profile reuse is bounded and does not call the shared remote cache',async()=>{
  for(let i=0;i<2001;i++)await writeBatchProfile(`fixture-${i}`,{user:{id:String(i)}});
  assert.equal(await readBatchProfile('fixture-0'),null);
  assert.deepEqual(await readBatchProfile('fixture-2000'),{user:{id:'2000'}});
});

test('expired-file maintenance never removes a cooldown whose upstream deadline is still in the future',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'batch-state-'));
  let clock=Date.now();
  try{
    const store=createBatchStateStore(directory,{now:()=>clock});
    await store.set('long-cooldown',{until:clock+7200000},7200);
    clock+=3601000;
    await store.set('trigger-maintenance',{},1);
    assert.ok(await store.get('long-cooldown'));
  }finally{await rm(directory,{recursive:true,force:true});}
});
