import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';

import { buildServer } from '../src/api/server.js';
import { metricsSnapshot } from '../src/services/metrics.js';
import { createWebBatchService, webBatchService } from '../src/services/batchWebX.js';

async function mockX(handler) {
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const result = await handler(req, body);
    res.writeHead(result.status || 200, { 'content-type': 'application/json', ...(result.headers || {}) });
    res.end(JSON.stringify(result.body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

async function withBatchApp(handler, run) {
  const upstream = await mockX((req, body) => req.url === '/2/users/me'
    ? { body: { data: { id: '123' } } }
    : handler(req, body));
  const previous = Object.fromEntries([
    'RAPIDAPI_MODE', 'API_AUTH_ENABLED', 'API_KEYS',
    'X_API_READ_BEARER_TOKEN', 'X_CUSTOMER_ACCOUNTS_JSON', 'BATCH_X_API_BASE_URL', 'BATCH_X_READ_PROVIDER', 'BATCH_X_MAX_CONCURRENT', 'BATCH_X_TIMEOUT_MS', 'NODE_ENV', 'LOG_ENABLED'
  ].map((name) => [name, process.env[name]]));
  Object.assign(process.env, {
    RAPIDAPI_MODE: 'false',
    API_AUTH_ENABLED: 'true',
    API_KEYS: 'connected:test-secret:internal,ordinary:test-other:internal',
    X_API_READ_BEARER_TOKEN: 'test-read-token',
    X_CUSTOMER_ACCOUNTS_JSON: JSON.stringify({
      connected: { user_id: '123', access_token: 'test-x-token' }
    }),
    BATCH_X_API_BASE_URL: upstream.origin,
    BATCH_X_READ_PROVIDER: 'official',
    BATCH_X_MAX_CONCURRENT: '4',
    BATCH_X_TIMEOUT_MS: '20000',
    LOG_ENABLED: 'false',
    NODE_ENV: 'test'
  });
  const app = buildServer();
  try {
    await run(app);
  } finally {
    await app.close();
    await new Promise((resolve) => upstream.server.close(resolve));
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

function post(app, path, body, key = 'test-secret') {
  return app.inject({
    method: 'POST', url: path,
    headers: { 'x-api-key': key },
    payload: body
  });
}

test('public batch reads work for an ordinary customer; writes require their X connection', async () => {
  await withBatchApp((req) => ({ body: { data: [{ id: '456' }], errors: [] } }), async (app) => {
    const read = await post(app, '/batch/users-by-ids', { user_ids: ['456'] }, 'test-other');
    assert.equal(read.statusCode, 200);
    const denied = await post(app, '/account/follow-action', { action: 'follow', target_user_id: '456' }, 'test-other');
    assert.equal(denied.statusCode, 409);
    assert.equal(denied.json().error.code, 'x_account_not_connected');
    assert.ok(!denied.body.includes('test-x-token'));
  });
});

test('an unresolved account returns a clear HTTP 404 without a successful empty batch',async()=>{
  const original=webBatchService.collectIds;
  const provider=createWebBatchService({graphql:async()=>({data:{user:{}}}),rest:async()=>[],readCursor:async()=>null,writeCursor:async()=>{}});
  webBatchService.collectIds=provider.collectIds;
  try{
    await withBatchApp(()=>{throw new Error('Official provider must not run');},async app=>{
      process.env.BATCH_X_READ_PROVIDER='web';
      const response=await post(app,'/batch/follow-ids',{user_id:'987654321',kind:'followers',limit:5000});
      const body=response.json();
      assert.equal(response.statusCode,404);assert.equal(body.error.code,'x_user_unavailable');
      assert.match(body.error.message,/accessible account/);assert.ok(body.error.request_id);
      assert.equal(body.ids,undefined);assert.equal(body.upstream_requests,2);
      assert.equal(body.billing_units,1);assert.equal(response.headers['x-billing-units'],'1');
    });
  }finally{webBatchService.collectIds=original;}
});

test('web batch HTTP routes select the web provider and pass its real request cost to billing', async () => {
  const originals = { ...webBatchService };
  const seen = [];
  try {
    Object.assign(webBatchService, {
      collectIds: async (input) => { seen.push(input); return { ids: ['456'], count: 1, upstream_requests: 104, billing_units: 104 }; },
      lookupProfiles: async (ids, options) => { seen.push({ ids, options }); return { results: [], returned: 0, failed: 0, upstream_requests: 2, billing_units: 2 }; },
      lookupRelationships: async (source, ids) => { seen.push({ source, ids }); return { relationships: [], count: 0, upstream_requests: 100, billing_units: 100 }; }
    });
    await withBatchApp(() => { throw new Error('Official provider must not be used'); }, async (app) => {
      process.env.BATCH_X_READ_PROVIDER = 'web';
      process.env.RAPIDAPI_MODE = 'true';
      const oldSecret = process.env.RAPIDAPI_PROXY_SECRET;
      process.env.RAPIDAPI_PROXY_SECRET = 'synthetic-proxy-secret';
      try {
        for (const [url, payload, cost] of [
          ['/batch/follow-ids', { user_id: '123', kind: 'followers', limit: 5000 }, 104],
          ['/batch/users-by-ids', { user_ids: ['456'] }, 2],
          ['/batch/relationships', { source_user_id: '123', target_user_ids: ['456'] }, 100]
        ]) {
          const response = await app.inject({ method: 'POST', url, payload,
            headers: { 'x-rapidapi-proxy-secret': 'synthetic-proxy-secret', 'x-rapidapi-user': 'web-test' } });
          assert.equal(response.statusCode, 200);
          assert.equal(response.headers['x-rapidapi-billing'], `Requests=${cost}`);
        }
        assert.equal(seen[0].customerId, 'rapidapi:web-test');
        assert.equal(seen[1].options.detail, 'full');
        assert.equal(seen[2].source, '123');
      } finally {
        if (oldSecret === undefined) delete process.env.RAPIDAPI_PROXY_SECRET;
        else process.env.RAPIDAPI_PROXY_SECRET = oldSecret;
      }
    });
  } finally { Object.assign(webBatchService, originals); }
});

test('official action billing includes a fresh identity check but does not charge its reuse twice', async () => {
  await withBatchApp(() => ({ body: { data: { following: true } } }), async (app) => {
    process.env.X_CUSTOMER_ACCOUNTS_JSON = JSON.stringify({
      connected: { user_id: '123', access_token: 'synthetic-meter-specific-token' }
    });
    const first = await post(app, '/account/follow-action', { action: 'follow', target_user_id: '456' });
    assert.equal(first.statusCode, 200);
    assert.equal(first.json().upstream_requests, 2);
    assert.equal(first.json().billing_units, 2);
    assert.equal(first.headers['x-billing-units'], '2');
    const second = await post(app, '/account/follow-action', { action: 'follow', target_user_id: '457' });
    assert.equal(second.json().upstream_requests, 1);
    assert.equal(second.headers['x-billing-units'], '1');
  });
});

test('batch HTTP errors expose retry timing and caller-bound resume metadata without fake success', async () => {
  const original=webBatchService.collectIds;
  try {
    webBatchService.collectIds=async()=>{throw Object.assign(new Error('Collection paused by X'),{
      statusCode:429,code:'x_rate_limited',publicMessage:true,upstreamStatus:429,
      retryAt:'2026-10-28T15:00:00.000Z',retryAfterSeconds:60,progressSaved:true,
      resumeCursor:'a'.repeat(32),collectedCount:2500,requestedCount:5000,upstreamRequests:51
    });};
    await withBatchApp(()=>{throw new Error('Unexpected official call');},async app=>{
      process.env.BATCH_X_READ_PROVIDER='web';
      const result=await post(app,'/batch/follow-ids',{user_id:'123',kind:'followers',limit:5000});
      assert.equal(result.statusCode,429);
      assert.equal(result.headers['retry-after'],'60');
      assert.equal(result.headers['x-billing-units'],'1');
      assert.equal(result.json().error.resume_cursor,'a'.repeat(32));
      assert.equal(result.json().error.collected_count,2500);
      assert.equal(result.json().upstream_requests,51);
      assert.equal(result.json().billing_units,1);
      assert.equal(result.json().ids,undefined);
    });
  }finally{webBatchService.collectIds=original;}
});

test('only one ID collection is admitted while other batch reads can still proceed', async () => {
  const original=webBatchService.collectIds;
  let started,release;
  const running=new Promise(resolve=>{started=resolve;});
  const hold=new Promise(resolve=>{release=resolve;});
  try {
    webBatchService.collectIds=async()=>{started();await hold;return{ids:['456'],count:1,upstream_requests:1,billing_units:1};};
    await withBatchApp(()=>({body:{data:[{id:'456'}]}}),async app=>{
      process.env.BATCH_X_READ_PROVIDER='web';
      await app.ready();
      const first=post(app,'/batch/follow-ids',{user_id:'123',kind:'followers',limit:1}).then(r=>r);
      await running;
      try{
        const second=await post(app,'/batch/follow-ids',{user_id:'123',kind:'followers',limit:1});
        assert.equal(second.statusCode,429);
        assert.equal(second.json().error.code,'batch_collection_busy');
        assert.equal(second.headers['retry-after'],'5');
        process.env.BATCH_X_READ_PROVIDER='official';
        const profiles=await post(app,'/batch/users-by-ids',{user_ids:['456']});
        assert.equal(profiles.statusCode,200);
      }finally{release();await first;}
    });
  }finally{release();webBatchService.collectIds=original;}
});

test('HTTP resume completes 5000 IDs after an actual collector interruption without losing or duplicating IDs', async () => {
  const original=webBatchService.collectIds;
  const cursors=new Map();let calls=0;
  const provider=createWebBatchService({readCursor:async key=>cursors.get(key),
    writeCursor:async(key,value)=>cursors.set(key,value),graphql:async(_operation,variables)=>{
      calls++;
      if(calls===3)throw Object.assign(new Error('X throttled the page'),{
        statusCode:429,code:'x_rate_limited',publicMessage:true,retryAfterSeconds:60,upstreamRequests:1});
      const start=Number(variables.cursor||0);
      return {data:{user:{result:{__typename:'User',rest_id:'123',timeline:{timeline:{instructions:[{
        entries:[...Array.from({length:1000},(_,i)=>({entryId:`user-${start+i+1}`,content:{itemContent:{
          user_results:{result:{__typename:'User',rest_id:String(start+i+1)}}}}})),
        ...(start<4000?[{entryId:'cursor-bottom',content:{cursorType:'Bottom',value:String(start+1000)}}]:[])]
      }]}}}}}};
    }});
  try{
    webBatchService.collectIds=provider.collectIds;
    await withBatchApp(()=>{throw new Error('Unexpected official provider');},async app=>{
      process.env.BATCH_X_READ_PROVIDER='web';
      const payload={user_id:'123',kind:'followers',limit:5000};
      const first=await post(app,'/batch/follow-ids',payload);
      assert.equal(first.statusCode,429);
      assert.equal(first.json().error.collected_count,2000);
      const cursor=first.json().error.resume_cursor;
      assert.equal(first.json().upstream_requests,3);
      const denied=await post(app,'/batch/follow-ids',{...payload,cursor},'test-other');
      assert.equal(denied.statusCode,400);
      const resumed=await post(app,'/batch/follow-ids',{...payload,cursor});
      assert.equal(resumed.statusCode,200);
      assert.equal(resumed.json().count,5000);
      assert.equal(new Set(resumed.json().ids).size,5000);
      assert.equal(resumed.json().ids[0],'1');assert.equal(resumed.json().ids[4999],'5000');
      assert.equal(resumed.json().upstream_requests,3);
      assert.equal(resumed.headers['x-billing-units'],'3');
      assert.equal(calls,6);
    });
  }finally{webBatchService.collectIds=original;}
});

test('batch ID collection aggregates pages up to 5000 and returns exact IDs', async () => {
  let calls = 0;
  await withBatchApp((req) => {
    assert.equal(req.headers.authorization, 'Bearer test-read-token');
    const url = new URL(req.url, 'http://localhost');
    assert.equal(url.pathname, '/2/users/456/followers');
    const page = Number(url.searchParams.get('pagination_token') || 0);
    calls += 1;
    return { body: {
      data: Array.from({ length: 1000 }, (_, offset) => ({ id: String(page * 1000 + offset + 1) })),
      meta: { result_count: 1000, ...(page < 4 ? { next_token: String(page + 1) } : {}) }
    } };
  }, async (app) => {
    const result = await post(app, '/batch/follow-ids', {
      user_id: '456', kind: 'followers', limit: 5000
    });
    assert.equal(result.statusCode, 200);
    assert.equal(result.json().ids.length, 5000);
    assert.equal(result.json().ids[0], '1');
    assert.equal(result.json().ids[4999], '5000');
    assert.equal(result.json().complete, true);
    assert.equal(calls, 5);
    const counters = metricsSnapshot().counters;
    assert.equal(counters['batch_x_upstream_requests_total{operation=followers,status=200}'], 5);
    assert.ok(Object.keys(counters).filter((key) => key.startsWith('batch_x_'))
      .every((key) => !key.includes('456') && !key.includes('test-read-token')));
  });
});

test('batch profile and relationship lookups preserve 100-item shapes', async () => {
  await withBatchApp((req) => {
    const url = new URL(req.url, 'http://localhost');
    const ids = url.searchParams.get('ids').split(',');
    const relationship = url.searchParams.get('user.fields') === 'id,connection_status';
    return { body: {
      data: ids.map((id, index) => relationship
        ? { id, connection_status: index === 0 ? ['following', 'followed_by'] : [] }
        : { id, name: `User ${id}` }),
      errors: []
    } };
  }, async (app) => {
    const ids = Array.from({ length: 100 }, (_, index) => String(index + 500));
    const profiles = await post(app, '/batch/users-by-ids', { user_ids: ids });
    assert.equal(profiles.statusCode, 200);
    assert.equal(profiles.json().results.length, 100);
    const relationships = await post(app, '/batch/relationships', {
      source_user_id: '123', target_user_ids: ids
    });
    assert.equal(relationships.statusCode, 200);
    assert.equal(relationships.json().relationships.length, 100);
    assert.equal(relationships.json().relationships[0].relationship, 'mutual');
    assert.equal(relationships.json().relationships[1].relationship, 'none');
  });
});

test('follow actions are bound to the authorized X account and validate upstream confirmation', async () => {
  const actions = [];
  await withBatchApp((req, body) => {
    actions.push({ method: req.method, path: req.url, body });
    return { body: { data: { following: req.method === 'POST' } } };
  }, async (app) => {
    const follow = await post(app, '/account/follow-action', { action: 'follow', target_user_id: '456' });
    const unfollow = await post(app, '/account/follow-action', { action: 'unfollow', target_user_id: '456' });
    assert.equal(follow.statusCode, 200);
    assert.equal(follow.json().following, true);
    assert.equal(unfollow.statusCode, 200);
    assert.equal(unfollow.json().following, false);
    assert.deepEqual(actions.map(({ method, path }) => [method, path]), [
      ['POST', '/2/users/123/following'],
      ['DELETE', '/2/users/123/following/456']
    ]);
    assert.deepEqual(JSON.parse(actions[0].body), { target_user_id: '456' });
  });
});

test('upstream rate limit is not returned as a successful empty response', async () => {
  await withBatchApp(() => ({ status: 429, body: { errors: [{ title: 'Rate limit' }] } }), async (app) => {
    const response = await post(app, '/batch/follow-ids', { user_id: '456', kind: 'following' });
    assert.equal(response.statusCode, 429);
    assert.equal(response.json().error.code, 'x_rate_limited');
  });
});

test('unverified relationship data fails rather than claiming no relationship', async () => {
  await withBatchApp(() => ({ body: { data: [{ id: '456' }], errors: [] } }), async (app) => {
    const response = await post(app, '/batch/relationships', {
      source_user_id: '123', target_user_ids: ['456']
    });
    assert.equal(response.statusCode, 502);
    assert.equal(response.json().error.code, 'x_relationship_unverified');
  });
});

test('RapidAPI write access is tied to the proxied customer ID', async () => {
  const previous = Object.fromEntries([
    'RAPIDAPI_MODE', 'RAPIDAPI_PROXY_SECRET', 'X_CUSTOMER_ACCOUNTS_JSON'
  ].map((name) => [name, process.env[name]]));
  process.env.RAPIDAPI_MODE = 'true';
  process.env.RAPIDAPI_PROXY_SECRET = 'test-proxy-secret';
  process.env.X_CUSTOMER_ACCOUNTS_JSON = JSON.stringify({
    'rapidapi:allowed-user': { user_id: '123', access_token: 'test-x-token' }
  });
  const app = buildServer();
  try {
    const blocked = await app.inject({
      method: 'POST', url: '/account/follow-action',
      headers: {
        'x-rapidapi-proxy-secret': 'test-proxy-secret',
        'x-rapidapi-user': 'different-user'
      },
      payload: { action: 'follow', target_user_id: '456' }
    });
    assert.equal(blocked.statusCode, 409);
    const missingProxy = await app.inject({
      method: 'POST', url: '/account/follow-action',
      headers: { 'x-rapidapi-user': 'allowed-user' },
      payload: { action: 'follow', target_user_id: '456' }
    });
    assert.equal(missingProxy.statusCode, 403);
    assert.equal(missingProxy.json().error.code, 'invalid_rapidapi_proxy_secret');
  } finally {
    await app.close();
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test('invalid batch sizes are rejected before any upstream call', async () => {
  let calls = 0;
  await withBatchApp(() => { calls += 1; return { body: {} }; }, async (app) => {
    const tooMany = Array.from({ length: 101 }, (_, index) => String(index + 100));
    for (const [path, payload] of [
      ['/batch/follow-ids', { user_id: '456', kind: 'followers', limit: 5001 }],
      ['/batch/users-by-ids', { user_ids: tooMany }],
      ['/batch/relationships', { source_user_id: '123', target_user_ids: tooMany }],
      ['/account/follow-action', { action: 'follow', target_user_id: '123' }]
    ]) {
      const result = await post(app, path, payload);
      assert.equal(result.statusCode, 400, path);
    }
    assert.equal(calls, 0);
  });
});

test('a missing read credential fails closed instead of using shared upstream accounts', async () => {
  await withBatchApp(() => ({ body: {} }), async (app) => {
    delete process.env.X_API_READ_BEARER_TOKEN;
    const response = await post(app, '/batch/follow-ids', { user_id: '456', kind: 'followers' });
    assert.equal(response.statusCode, 503);
    assert.equal(response.json().error.code, 'x_read_access_unconfigured');
  });
});

test('batch admission cap rejects excess concurrent work', async () => {
  await withBatchApp(async (req) => {
    await new Promise((resolve) => setTimeout(resolve, 80));
    const ids = new URL(req.url, 'http://localhost').searchParams.get('ids').split(',');
    return { body: { data: ids.map((id) => ({ id })), errors: [] } };
  }, async (app) => {
    process.env.BATCH_X_MAX_CONCURRENT = '1';
    const replies = await Promise.all(Array.from({ length: 5 }, () =>
      post(app, '/batch/users-by-ids', { user_ids: ['456'] })));
    assert.equal(replies.filter((reply) => reply.statusCode === 200).length, 1);
    assert.equal(replies.filter((reply) => reply.statusCode === 429).length, 4);
    delete process.env.BATCH_X_MAX_CONCURRENT;
  });
});

test('upstream timeout is a non-200 error and never an empty success', async () => {
  await withBatchApp(async () => {
    await new Promise((resolve) => setTimeout(resolve, 80));
    return { body: { data: [], meta: { result_count: 0 } } };
  }, async (app) => {
    process.env.BATCH_X_TIMEOUT_MS = '10';
    const response = await post(app, '/batch/follow-ids', { user_id: '456', kind: 'followers' });
    assert.equal(response.statusCode, 504);
    assert.equal(response.json().error.code, 'x_upstream_timeout');
  });
});

test('X authentication failure is reported without exposing bearer tokens', async () => {
  await withBatchApp(() => ({ status: 401, body: { errors: [{ title: 'Unauthorized' }] } }), async (app) => {
    const response = await post(app, '/batch/users-by-ids', { user_ids: ['456'] });
    assert.equal(response.statusCode, 502);
    assert.equal(response.json().error.code, 'x_authentication_failed');
    assert.ok(!response.body.includes('test-read-token'));
  });
});

test('RapidAPI billing counts pages and reports the observed 4xx minimum honestly', async () => {
  const upstream = await mockX((req) => {
    const page = Number(new URL(req.url, 'http://localhost').searchParams.get('pagination_token') || 0);
    const shortList = req.url.startsWith('/2/users/777/');
    return { body: {
      data: Array.from({ length: 1000 }, (_, index) => ({ id: String(page * 1000 + index + 1) })),
      meta: { result_count: 1000, ...(!shortList && page < 4 ? { next_token: String(page + 1) } : {}) }
    } };
  });
  const names = ['RAPIDAPI_MODE', 'RAPIDAPI_PROXY_SECRET', 'X_API_READ_BEARER_TOKEN',
    'BATCH_X_API_BASE_URL', 'NODE_ENV', 'LOG_ENABLED'];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  Object.assign(process.env, {
    RAPIDAPI_MODE: 'true', RAPIDAPI_PROXY_SECRET: 'test-proxy',
    X_API_READ_BEARER_TOKEN: 'test-read-token', BATCH_X_API_BASE_URL: upstream.origin,
    NODE_ENV: 'test', LOG_ENABLED: 'false'
  });
  const app = buildServer();
  const headers = { 'x-rapidapi-proxy-secret': 'test-proxy', 'x-rapidapi-user': 'test-customer' };
  try {
    const success = await app.inject({ method: 'POST', url: '/batch/follow-ids', headers,
      payload: { user_id: '456', kind: 'followers', limit: 5000 } });
    assert.equal(success.statusCode, 200);
    assert.equal(success.headers['x-rapidapi-billing'], 'Requests=5');
    assert.equal(success.json().upstream_requests, 5);
    const short = await app.inject({ method: 'POST', url: '/batch/follow-ids', headers,
      payload: { user_id: '777', kind: 'followers', limit: 5000 } });
    assert.equal(short.statusCode, 200);
    assert.equal(short.headers['x-rapidapi-billing'], 'Requests=1');
    assert.equal(short.json().count, 1000);
    const bad = await app.inject({ method: 'POST', url: '/batch/follow-ids', headers,
      payload: { user_id: '456', kind: 'followers', limit: 5001 } });
    assert.equal(bad.statusCode, 400);
    assert.equal(bad.headers['x-rapidapi-billing'], 'Requests=1');
  } finally {
    await app.close();
    await new Promise((resolve) => upstream.server.close(resolve));
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
