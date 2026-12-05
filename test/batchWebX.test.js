import assert from 'node:assert/strict';
import test from 'node:test';
import { createWebBatchService, parseWebFollowPage, retryBatchGraphql } from '../src/services/batchWebX.js';

function page(ids, cursor = null, extra = []) {
  return { data: { user: { result: { __typename: 'User', rest_id: '123', timeline: { timeline: { instructions: [{
    type: 'TimelineAddEntries', entries: [
      ...ids.map((id) => ({ entryId: `user-${id}`, content: { itemContent: { user_results: {
        result: { __typename: 'User', rest_id: id }
      } } } })), ...extra,
      ...(cursor ? [{ entryId: 'cursor-bottom', content: { cursorType: 'Bottom', value: cursor } }] : [])
    ]
  }] } } } } } };
}

function service(overrides = {}) {
  const cursors = new Map();
  return createWebBatchService({
    graphql: async () => { throw new Error('Unexpected GraphQL call'); },
    rest: async () => { throw new Error('Unexpected REST call'); },
    readCursor: async (id) => cursors.get(id),
    writeCursor: async (id, state) => { cursors.set(id, state); },
    ...overrides
  });
}

test('an upstream 404 refreshes definitions before the bounded retry and counts both data attempts',async()=>{
  const refreshes=[];let sends=0;
  const provider=service({graphql:(op,variables)=>retryBatchGraphql(op,variables,{
    attempts:2,schedule:async(_op,work)=>work(),send:async(_op,_variables,onRequest,forceRefresh)=>{
      onRequest();refreshes.push(forceRefresh);sends++;
      if(sends===1)throw Object.assign(new Error('Old query not found'),{statusCode:503,upstreamStatus:404});
      return page(['10']);
    }
  })});
  const result=await provider.collectIds({userId:'123',kind:'followers',limit:1,customerId:'alice'});
  assert.deepEqual(refreshes,[false,true]);assert.equal(result.upstream_requests,2);assert.equal(result.billing_units,2);
});

test('rate limiting never triggers a definition-refresh retry; persistent 404s remain a real failure',async()=>{
  let sends=0;
  await assert.rejects(retryBatchGraphql('Followers',{}, {attempts:2,schedule:async(_op,work)=>work(),send:async(_op,_v,onRequest)=>{
    onRequest();sends++;throw Object.assign(new Error('Limited'),{statusCode:429,upstreamStatus:429});
  }}),e=>e.statusCode===429&&e.upstreamRequests===1);
  assert.equal(sends,1);
  sends=0;
  await assert.rejects(retryBatchGraphql('Followers',{}, {attempts:2,schedule:async(_op,work)=>work(),send:async(_op,_v,onRequest)=>{
    onRequest();sends++;throw Object.assign(new Error('Not found'),{statusCode:503,upstreamStatus:404});
  }}),e=>e.statusCode===503&&e.upstreamStatus===404&&e.upstreamRequests===2);
  assert.equal(sends,2);
});

test('membership parser excludes recommendations and verifies the requested account', () => {
  const recommendation = { entryId: 'who-to-follow-module', content: { items: [{
    user_results: { result: { __typename: 'User', rest_id: '999' } }
  }] } };
  assert.deepEqual(parseWebFollowPage(page(['10', '11'], 'next', [recommendation]), '123'),
    { ids: ['10', '11'], nextCursor: 'next' });
  assert.throws(() => parseWebFollowPage(page(['10']), '456'), { code: 'x_collection_unverified' });
});

test('unavailable user classification needs a recognized envelope and independent empty identity lookup',async()=>{
  let lookups=0;
  const provider=service({graphql:async()=>({data:{user:{}}}),rest:async(op,params)=>{
    lookups++;assert.equal(op,'friendships/lookup.json');assert.equal(params.user_id,'123');return [];
  }});
  await assert.rejects(provider.collectIds({userId:'123',kind:'followers',limit:5000,customerId:'alice'}),
    error=>error.statusCode===404&&error.code==='x_user_unavailable'&&error.upstreamRequests===2);
  assert.equal(lookups,1);
});

test('a resolved profile with no timeline remains an upstream failure, not a missing user',async()=>{
  const provider=service({graphql:async()=>({data:{user:{}}}),rest:async()=>[{id_str:'123',screen_name:'present'}]});
  await assert.rejects(provider.collectIds({userId:'123',kind:'followers',limit:1,customerId:'alice'}),
    error=>error.statusCode===502&&error.code==='x_collection_unverified'&&error.upstreamRequests===2);
});

test('malformed or mismatched timelines never become unavailable-user errors',async()=>{
  for(const payload of [{},{data:{user:null}},page(['10'])]){
    let lookups=0;const provider=service({graphql:async()=>payload,rest:async()=>{lookups++;return [];}});
    await assert.rejects(provider.collectIds({userId:'456',kind:'followers',limit:1,customerId:'alice'}),{statusCode:502,code:'x_collection_unverified'});
    assert.equal(lookups,0);
  }
});

test('identity lookup errors remain errors and are never relabeled as missing accounts',async()=>{
  const provider=service({graphql:async()=>({data:{user:{}}}),rest:async()=>{throw Object.assign(new Error('Rate limited'),{statusCode:429,code:'x_rate_limited',upstreamStatus:429,upstreamRequests:1});}});
  await assert.rejects(provider.collectIds({userId:'123',kind:'followers',limit:1,customerId:'alice'}),
    error=>error.statusCode===429&&error.code==='x_rate_limited'&&error.upstreamRequests===2);
  const malformed=service({graphql:async()=>({data:{user:{}}}),rest:async()=>({errors:[{code:88}]})});
  await assert.rejects(malformed.collectIds({userId:'123',kind:'followers',limit:1,customerId:'alice'}),{statusCode:502,code:'x_identity_unverified'});
});

test('explicit unavailable users are reported accurately without inventing a successful empty list',()=>{
  assert.throws(()=>parseWebFollowPage({data:{user:{result:{__typename:'UserUnavailable',reason:'Suspended'}}}},'123'),{statusCode:404,code:'x_user_unavailable'});
  assert.throws(()=>parseWebFollowPage({data:{user:{result:{__typename:'UserUnavailable',rest_id:'456'}}}},'123'),{statusCode:502,code:'x_collection_unverified'});
});

test('an explicit timeline member ID remains valid when X withholds its profile', () => {
  const unavailable = { entryId: 'user-12', content: { itemContent: { itemType: 'TimelineUser', user_results: {} } } };
  assert.deepEqual(parseWebFollowPage(page(['10'], null, [unavailable]), '123').ids, ['10', '12']);
  const mismatched = page(['10']);
  mismatched.data.user.result.timeline.timeline.instructions[0].entries[0].content.itemContent.user_results.result.rest_id = '11';
  assert.throws(() => parseWebFollowPage(mismatched, '123'), { code: 'x_member_unverified' });
});

test('collector preserves the unused tail of a page and binds cursors to the caller', async () => {
  let calls = 0;
  const provider = service({ graphql: async () => { calls += 1; return page(['10', '11', '12', '13']); } });
  const first = await provider.collectIds({ userId: '123', kind: 'followers', limit: 2, customerId: 'alice' });
  assert.deepEqual(first.ids, ['10', '11']);
  assert.equal(first.complete, false);
  assert.equal(first.upstream_requests, 1);
  await assert.rejects(provider.collectIds({ userId: '123', kind: 'followers', limit: 2,
    customerId: 'bob', cursor: first.next_cursor }), { code: 'invalid_batch_cursor' });
  const second = await provider.collectIds({ userId: '123', kind: 'followers', limit: 2,
    customerId: 'alice', cursor: first.next_cursor });
  assert.deepEqual(second.ids, ['12', '13']);
  assert.equal(second.complete, true);
  assert.equal(second.upstream_requests, 0);
  assert.equal(second.billing_units, 1);
  assert.equal(calls, 1);
});

test('collector supports 5,000 real membership IDs across smaller pages and transient empty pages', async () => {
  let calls = 0;
  let nextId = 1;
  const provider = service({ graphql: async () => {
    calls += 1;
    if (calls === 10) return page([], `page-${calls}`);
    const ids = Array.from({ length: 50 }, () => String(nextId++));
    return page(ids, `page-${calls}`);
  } });
  const result = await provider.collectIds({ userId: '123', kind: 'followers', limit: 5000, customerId: 'alice' });
  assert.equal(result.count, 5000);
  assert.equal(new Set(result.ids).size, 5000);
  assert.equal(result.ids.at(-1), '5000');
  assert.equal(result.billing_units, 101);
  assert.equal(result.upstream_requests, 101);
});

test('repeated cursors and unexplained empty pages fail instead of reporting completed collection', async () => {
  const provider = service({ graphql: async () => page(['10'], 'same-cursor') });
  await assert.rejects(provider.collectIds({ userId: '123', kind: 'followers', limit: 5000,
    customerId: 'alice' }), { code: 'x_pagination_stalled' });
});

test('a zero-boundary empty page ends a smaller real list without fabricating the requested count',async()=>{
  let calls=0;
  const provider=service({graphql:async(_op,variables)=>{
    calls++;
    if(calls===1)return page(['10','11'],'0|verified-boundary');
    assert.equal(variables.cursor,'0|verified-boundary');return page([],'0|confirmed-end');
  }});
  const result=await provider.collectIds({userId:'123',kind:'followers',limit:5000,customerId:'alice'});
  assert.equal(calls,2);assert.deepEqual(result.ids,['10','11']);assert.equal(result.count,2);
  assert.equal(result.complete,true);assert.equal(result.next_cursor,null);assert.equal(result.upstream_requests,2);
});

test('termination instructions do not override a populated page continuation',()=>{
  const bottom=page(['10'],'next');bottom.data.user.result.timeline.timeline.instructions.push({type:'TimelineTerminateTimeline',direction:'Bottom'});
  assert.equal(parseWebFollowPage(bottom,'123').nextCursor,'next');
  const top=page(['10'],'next');top.data.user.result.timeline.timeline.instructions.push({type:'TimelineTerminateTimeline',direction:'Top'});
  assert.equal(parseWebFollowPage(top,'123').nextCursor,'next');
  assert.equal(parseWebFollowPage(page(['10'],'0|not-yet-confirmed'),'123').nextCursor,'0|not-yet-confirmed');
  assert.equal(parseWebFollowPage(page([],'ordinary-next'),'123').nextCursor,'ordinary-next');
});

test('advancing unexplained empty pages still fail instead of claiming a completed list',async()=>{
  let calls=0;
  const provider=service({graphql:async()=>{calls++;return page(calls===1?['10']:[],`ordinary-${calls}`);}});
  await assert.rejects(provider.collectIds({userId:'123',kind:'followers',limit:5000,customerId:'alice'}),{code:'x_pagination_stalled'});
});

test('throttled collection preserves verified progress and resumes the full request without repeating pages', async () => {
  let calls=0;
  const provider=service({graphql:async(_operation,variables)=>{
    calls++;
    if(calls===1){assert.equal(variables.cursor,undefined);return page(['10','11'],'next-page');}
    if(calls===2)throw Object.assign(new Error('X throttled this operation'),{statusCode:429,code:'x_rate_limited',upstreamRequests:1,retryAfterSeconds:60});
    assert.equal(variables.cursor,'next-page');return page(['11','12','13']);
  }});
  let failure;
  await assert.rejects(provider.collectIds({userId:'123',kind:'followers',limit:4,customerId:'alice'}),error=>{
    failure=error;return error.statusCode===429&&error.progressSaved&&error.collectedCount===2&&error.upstreamRequests===2;
  });
  assert.match(failure.resumeCursor,/^[A-Za-z0-9_-]{32}$/);
  await assert.rejects(provider.collectIds({userId:'123',kind:'followers',limit:4,customerId:'bob',cursor:failure.resumeCursor}),{code:'invalid_batch_cursor'});
  await assert.rejects(provider.collectIds({userId:'123',kind:'following',limit:4,customerId:'alice',cursor:failure.resumeCursor}),{code:'invalid_batch_cursor'});
  const result=await provider.collectIds({userId:'123',kind:'followers',limit:4,customerId:'alice',cursor:failure.resumeCursor});
  assert.deepEqual(result.ids,['10','11','12','13']);
  assert.equal(result.upstream_requests,1);
  assert.equal(result.billing_units,1);
  assert.equal(calls,3);
});

test('request budget interruption saves progress with a retryable non-success status', async () => {
  let clock=0,calls=0;
  const provider=service({now:()=>clock,graphql:async()=>{calls++;clock=160000;return page(['10'],'next-page');}});
  await assert.rejects(provider.collectIds({userId:'123',kind:'followers',limit:5000,customerId:'alice'}),
    e=>e.statusCode===429&&e.code==='x_collection_budget_exceeded'&&e.progressSaved&&e.collectedCount===1);
  assert.equal(calls,1);
});

test('basic profile batch resolves IDs to handles, verifies all identities, and ignores extra profiles', async () => {
  const ids = Array.from({ length: 100 }, (_, index) => String(index + 100));
  let restCalls = 0;
  let graphqlCalls = 0;
  const provider = service({
    rest: async (path, params) => {
      restCalls += 1;
      assert.equal(path, 'friendships/lookup.json');
      assert.equal(params.user_id.split(',').length, 100);
      return ids.map((id) => ({ id_str: id, screen_name: `user${id}` }));
    },
    graphql: async (operation, variables) => {
      graphqlCalls += 1;
      assert.equal(operation, 'UsersByScreenNames');
      assert.equal(variables.screen_names.length, 100);
      return { data: { users: [...ids, '999'].map((id) => ({ __typename: 'User', rest_id: id,
        core: { screen_name: `user${id}`, name: `User ${id}` },
        legacy: { description: '', followers_count: 12, friends_count: 3, following: true, followed_by: false }
      })) } };
    }
  });
  const result = await provider.lookupProfiles(ids, { detail: 'basic' });
  assert.equal(result.returned, 100);
  assert.deepEqual(result.results.map((item) => item.id), ids);
  assert.equal(result.results[0].user.followers_count, 12);
  assert.ok(!Object.hasOwn(result.results[0].user, 'following'));
  assert.equal(result.billing_units, 2);
  assert.equal(restCalls, 1);
  assert.equal(graphqlCalls, 1);
});

test('ID collection does not warm or depend on a profile cache', async () => {
  const profiles = new Map();
  const payload = page(['10', '11']);
  for (const entry of payload.data.user.result.timeline.timeline.instructions[0].entries) {
    const user = entry.content.itemContent.user_results.result;
    user.core = { name: `User ${user.rest_id}`, screen_name: `user${user.rest_id}` };
    user.legacy = { followers_count: 12, friends_count: 3, description: 'Real upstream fixture' };
  }
  const provider = service({ graphql: async () => payload,
    writeProfile: async (id, record) => { profiles.set(id, record); },
    readProfile: async (id) => profiles.get(id) });
  await provider.collectIds({ userId: '123', kind: 'followers', limit: 2, customerId: 'alice' });
  assert.equal(profiles.size,0);
});

test('cold full-profile batches preserve modern X metrics and verify all IDs in two calls', async () => {
  const ids = Array.from({ length: 100 }, (_, index) => String(index + 100));
  const provider = service({
    rest: async () => ids.map((id) => ({ id_str: id, screen_name: `user${id}` })),
    graphql: async (operation, variables) => {
      assert.equal(operation, 'UsersByScreenNames');
      assert.equal(variables.screen_names.length, 100);
      return { data: { users: ids.map((id) => ({ __typename: 'User', rest_id: id,
        core: { screen_name: `user${id}`, name: `User ${id}` },
        relationship_counts: { followers: 0, following: 3 },
        profile_bio: { description: 'Actual description fixture' }
      })) } };
    }
  });
  const result = await provider.lookupProfiles(ids);
  assert.equal(result.returned, 100);
  assert.equal(result.upstream_requests, 2);
  assert.equal(result.billing_units, 2);
  assert.equal(result.results[99].user.id, ids[99]);
  assert.equal(result.results[0].user.followers_count, 0);
  assert.equal(result.results[0].user.description, 'Actual description fixture');
});

test('only profiles with genuinely missing full fields need individual enrichment', async () => {
  const provider = service({
    rest: async () => [{ id_str: '10', screen_name: 'user10' }],
    graphql: async (operation) => ({ data: { users: [{ __typename: 'User', rest_id: '10',
      core: { screen_name: 'user10', name: 'User 10' },
      ...(operation === 'UserByScreenName' ? { relationship_counts: { followers: 4, following: 3 } } : {})
    }] } })
  });
  const result = await provider.lookupProfiles(['10']);
  assert.equal(result.upstream_requests, 3);
  assert.equal(result.results[0].user.followers_count, 4);
});

test('a renamed or missing profile cannot be passed off as the requested account', async () => {
  const provider = service({
    rest: async () => [{ id_str: '10', screen_name: 'before' }],
    graphql: async () => ({ data: { users: [{ __typename: 'User', rest_id: '10', core: { screen_name: 'after' }, legacy: {} }] } })
  });
  await assert.rejects(provider.lookupProfiles(['10']), { code: 'x_profile_identity_unverified' });
});

test('public pair batches preserve source, order and both directions with bounded concurrency', async () => {
  let active = 0;
  let peak = 0;
  const provider = service({ rest: async (path, params) => {
    assert.equal(path, 'friendships/show.json');
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    return { relationship: {
      source: { id_str: params.source_id, following: true, followed_by: false },
      target: { id_str: params.target_id }
    } };
  } });
  const ids = Array.from({ length: 100 }, (_, index) => String(index + 100));
  const result = await provider.lookupRelationships('123', ids);
  assert.equal(result.count, 100);
  assert.deepEqual(result.relationships.map((item) => item.target_user_id), ids);
  assert.equal(result.relationships[0].relationship, 'following');
  assert.equal(result.billing_units, 100);
  assert.equal(peak, 4);
});

test('missing relationship direction fails rather than being converted to no relationship', async () => {
  const provider = service({ rest: async () => ({ relationship: {
    source: { id_str: '123', following: false }, target: { id_str: '456' }
  } }) });
  await assert.rejects(provider.lookupRelationships('123', ['456']), { code: 'x_relationship_unverified' });
});

// X began refusing UsersByScreenNames from every restricted account on
// 2 Dec 2026 (an empty 404), while one profile lookup per user still works.
const refusal = () => Object.assign(new Error('X rejected the batch operation (HTTP 404).'),
  { code: 'x_operation_rejected', statusCode: 503, upstreamStatus: 404, upstreamRequests: 2 });
const profileFor = (id, name = `user${id}`) => ({ data: { user: { result: { __typename: 'User', rest_id: id,
  core: { screen_name: name, name: `User ${id}` }, legacy: { followers_count: 5, friends_count: 2 } } } } });

test('a refused profile batch falls back to one lookup per user, billed as the batch would be', async () => {
  const ids = Array.from({ length: 100 }, (_, index) => String(index + 100));
  const operations = [];
  const provider = service({
    rest: async () => ids.map((id) => ({ id_str: id, screen_name: `user${id}` })),
    graphql: async (operation, variables) => {
      operations.push(operation);
      if (operation === 'UsersByScreenNames') throw refusal();
      return profileFor(variables.screen_name.slice(4));
    }
  });
  const result = await provider.lookupProfiles(ids);
  assert.equal(result.returned, 100);
  assert.equal(result.failed, 0);
  assert.deepEqual(result.results.map((item) => item.id), ids, 'order is preserved');
  assert.equal(result.results[42].user.username, 'user142');
  assert.equal(result.mode, 'per_user');
  assert.equal(result.upstream_requests, 1 + 2 + 100, 'the real cost is reported');
  assert.equal(result.billing_units, 2, 'the customer is billed what the batch would have cost');
  assert.equal(operations.filter((op) => op === 'UserByScreenName').length, 100);
});

test('once refused, the batch call is skipped instead of retried on every request', async () => {
  const operations = [];
  let clock = 1_000_000;
  const provider = createWebBatchService({
    rest: async () => [{ id_str: '10', screen_name: 'user10' }],
    graphql: async (operation, variables) => {
      operations.push(operation);
      if (operation === 'UsersByScreenNames') throw refusal();
      return profileFor(variables.screen_name.slice(4));
    },
    readCursor: async () => null, writeCursor: async () => {}, now: () => clock
  });
  await provider.lookupProfiles(['10']);
  await provider.lookupProfiles(['10']);
  assert.deepEqual(operations, ['UsersByScreenNames', 'UserByScreenName', 'UserByScreenName']);
  clock += 31 * 60 * 1000;
  await provider.lookupProfiles(['10']);
  assert.equal(operations.at(-2), 'UsersByScreenNames', 'it is tried again after the refusal window');
});

test('one missing or renamed user is reported alone, not as a failed batch', async () => {
  const provider = service({
    rest: async () => ['10', '11', '12'].map((id) => ({ id_str: id, screen_name: `user${id}` })),
    graphql: async (operation, variables) => {
      if (operation === 'UsersByScreenNames') throw refusal();
      if (variables.screen_name === 'user11') return { data: { user: {} } };
      if (variables.screen_name === 'user12') return profileFor('12', 'someoneelse');
      return profileFor('10');
    }
  });
  const result = await provider.lookupProfiles(['10', '11', '12']);
  assert.equal(result.returned, 1);
  assert.equal(result.failed, 2);
  assert.deepEqual(result.results.map((item) => item.status), ['ok', 'unavailable', 'unavailable']);
  assert.match(result.results[2].reason, /different username/);
});

test('when every per-user lookup fails, the error itself is returned', async () => {
  const limited = Object.assign(new Error('throttled'), { code: 'x_rate_limited', statusCode: 429 });
  const provider = service({
    rest: async () => [{ id_str: '10', screen_name: 'user10' }],
    graphql: async (operation) => { throw operation === 'UsersByScreenNames' ? refusal() : limited; }
  });
  await assert.rejects(provider.lookupProfiles(['10']), { code: 'x_rate_limited' });
});

test('a throttled batch is not mistaken for a refusal', async () => {
  const limited = Object.assign(new Error('throttled'), { code: 'x_rate_limited', statusCode: 429, upstreamStatus: 429 });
  let perUser = 0;
  const provider = service({
    rest: async () => [{ id_str: '10', screen_name: 'user10' }],
    graphql: async (operation) => { if (operation === 'UserByScreenName') perUser += 1; throw limited; }
  });
  await assert.rejects(provider.lookupProfiles(['10']), { code: 'x_rate_limited' });
  assert.equal(perUser, 0, 'no per-user fallback for a throttle');
});

test('per-user lookups run several at a time, within the configured bound', async () => {
  const ids = Array.from({ length: 40 }, (_, index) => String(index + 100));
  let active = 0;
  let peak = 0;
  const provider = service({
    rest: async () => ids.map((id) => ({ id_str: id, screen_name: `user${id}` })),
    graphql: async (operation, variables) => {
      if (operation === 'UsersByScreenNames') throw refusal();
      active += 1; peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return profileFor(variables.screen_name.slice(4));
    }
  });
  await provider.lookupProfiles(ids);
  assert.equal(peak, 8);
});
