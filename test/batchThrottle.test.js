import assert from 'node:assert/strict';
import test from 'node:test';
import {createBatchThrottle, rateLimitTiming} from '../src/services/batchThrottle.js';

test('rate timing honors both Retry-After formats and later reset without shortening either', () => {
  const now=Date.parse('2026-10-28T14:00:00Z');
  assert.equal(rateLimitTiming({'retry-after':'15','x-rate-limit-reset':String((now+30000)/1000)},now).retryAfterSeconds,30);
  assert.equal(rateLimitTiming({'retry-after':'Wed, 28 Oct 2026 14:00:45 GMT'},now).retryAfterSeconds,45);
  assert.equal(rateLimitTiming({},now).retryAfterSeconds,60);
});

test('concurrent page requests are serialized and paced; cooldown prevents actual work across schedulers', async () => {
  let clock=1000;
  const cache=new Map(), starts=[];
  const options={readState:async k=>cache.get(k),writeState:async(k,v)=>cache.set(k,v),
    now:()=>clock,wait:async ms=>{clock+=ms;},intervalMs:1000};
  const a=createBatchThrottle(options),b=createBatchThrottle(options);
  await Promise.all([a.run('Followers',async()=>starts.push(clock)),a.run('Followers',async()=>starts.push(clock))]);
  assert.deepEqual(starts,[1000,2000]);
  await a.block('Followers',{until:62000});
  let called=false;
  await assert.rejects(b.run('Followers',async()=>{called=true;}),e=>e.statusCode===429&&e.retryAfterSeconds===60);
  assert.equal(called,false);
  await b.run('Following',async()=>{called=true;});
  assert.equal(called,true);
  clock=62001;
  await b.run('Followers',async()=>starts.push(clock));
  assert.equal(starts.at(-1),62001);
});

test('an upstream throttle blocks the next queued page without swallowing the initial error', async () => {
  let clock=1000;
  const cache=new Map();
  const throttle=createBatchThrottle({readState:async k=>cache.get(k),writeState:async(k,v)=>cache.set(k,v),
    now:()=>clock,wait:async ms=>{clock+=ms;}});
  let sends=0;
  const first=throttle.run('Followers',async()=>{sends++;await throttle.block('Followers',{until:61000});throw Object.assign(new Error('limited'),{statusCode:429});});
  const queued=throttle.run('Followers',async()=>{sends++;});
  const result=await Promise.allSettled([first,queued]);
  assert.ok(result.every(r=>r.status==='rejected'&&r.reason.statusCode===429));
  assert.equal(sends,1);
});
