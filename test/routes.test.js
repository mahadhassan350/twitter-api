import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import test from 'node:test';

import { buildServer } from '../src/api/server.js';
import { resetAccountPoolForTests } from '../src/services/accountPool.js';
import { resetDashboardCustomerKeyForTests } from '../src/services/dashboardCustomer.js';
import { resetXGraphQLProviderForTests } from '../src/services/xGraphqlProvider.js';
import { publishMaterializedView } from '../src/services/liveData.js';
import { setCache } from '../src/services/cache.js';
import { stableHash } from '../src/utils/hash.js';

test('routes validate required query parameters', async () => {
  const app = buildServer();
  const res = await app.inject({ method: 'GET', url: '/search' });

  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error.code, 'bad_request');
  await app.close();
});

test('search routes fetch live data instead of cache hits', async () => {
  const app = buildServer();
  for (const path of ['/search', '/explore/search-twitter', '/explore/search-twitter-v2',
    '/explore/search-twitter-v3', '/explore/autocomplete']) {
    for (let run = 0; run < 2; run += 1) {
      const res = await app.inject({ method: 'GET', url: `${path}?q=demo` });
      assert.equal(res.statusCode, 200);
      assert.equal(res.json().meta.cache, 'bypass');
      assert.equal(res.headers['cache-control'], 'no-store, max-age=0');
    }
  }
  await app.close();
});

test('identity-mismatched cache and materialized entries never substitute another profile',async()=>{
 const previous=process.env.LIVE_DATA_PLANE_ENABLED;
 process.env.LIVE_DATA_PLANE_ENABLED='true';
 const username='cache-identity-'+Date.now(),params={username};
 const poison={user:{id:'999',username:'unrequested-profile'}};
 await setCache(`public:user:info:${stableHash(params)}:reliability-v3`,poison,300);
 await publishMaterializedView({domain:'user',endpoint:'info',params,data:poison,validationRevision:3});
 const app=buildServer();
 try{
  const response=await app.inject({method:'GET',url:'/user/info?username='+username});
  assert.equal(response.statusCode,200);
  assert.equal(response.json().data.user.username,username);
  assert.equal(response.json().meta.cache,'miss');
 }finally{await app.close();if(previous===undefined)delete process.env.LIVE_DATA_PLANE_ENABLED;else process.env.LIVE_DATA_PLANE_ENABLED=previous;}
});

test('user media bypasses old cached, stale and materialized responses on repeated calls',async()=>{
 const old={provider:process.env.UPSTREAM_PROVIDER,live:process.env.LIVE_DATA_PLANE_ENABLED};
 process.env.UPSTREAM_PROVIDER='demo';process.env.LIVE_DATA_PLANE_ENABLED='true';
 const params={user_id:String(Date.now()),count:'40'};
 const poison={items:[],source:'old-media-cache'};
 const key=`public:user:media:${stableHash(params)}:normalized-v2`;
 await setCache(key,poison,300);await setCache('stale:'+key,poison,300);
 await publishMaterializedView({domain:'user',endpoint:'media',params,data:poison});
 const app=buildServer();
 try{for(let attempt=0;attempt<2;attempt++){
  const r=await app.inject({method:'GET',url:`/user/media?user_id=${params.user_id}&count=40`});
  assert.equal(r.statusCode,200);assert.equal(r.json().meta.cache,'bypass');
  assert.equal(r.headers['cache-control'],'no-store, max-age=0');assert.notEqual(r.json().data.source,'old-media-cache');
 }}finally{
  await app.close();
  for(const[name,value]of [['UPSTREAM_PROVIDER',old.provider],['LIVE_DATA_PLANE_ENABLED',old.live]]){if(value===undefined)delete process.env[name];else process.env[name]=value;}
 }
});

test('search ignores stored materialized results even when the live data plane is enabled', async () => {
  process.env.LIVE_DATA_PLANE_ENABLED = 'true';
  const q = `search-no-materialized-${Date.now()}`;
  await publishMaterializedView({
    domain: 'search', endpoint: 'search', params: { q },
    data: { items: [{ id: 'old-materialized-search' }] }
  });
  const app = buildServer();
  try {
    const res = await app.inject({ method: 'GET', url: `/search?q=${q}` });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().meta.cache, 'bypass');
    assert.notEqual(res.json().data.items[0].id, 'old-materialized-search');
  } finally {
    await app.close();
    delete process.env.LIVE_DATA_PLANE_ENABLED;
  }
});

test('routes bypass stored and stale caching when live-only mode is enabled', async () => {
  process.env.READ_THROUGH_CACHE_ENABLED = 'false';
  const app = buildServer();

  try {
    const query = `live-${Date.now()}`;
    const first = await app.inject({ method: 'GET', url: `/search?q=${query}` });
    const second = await app.inject({ method: 'GET', url: `/search?q=${query}` });

    assert.equal(first.statusCode, 200);
    assert.equal(second.statusCode, 200);
    assert.equal(first.json().meta.cache, 'bypass');
    assert.equal(second.json().meta.cache, 'bypass');
  } finally {
    await app.close();
    delete process.env.READ_THROUGH_CACHE_ENABLED;
  }
});

test('stream-backed routes serve a shared materialized view when the data plane is enabled', async () => {
  process.env.LIVE_DATA_PLANE_ENABLED = 'true';
  const userId = `materialized-${Date.now()}`;
  await publishMaterializedView({
    domain: 'user',
    endpoint: 'timeline',
    params: { user_id: userId },
    data: { items: [{ id: 'live-post', text: 'from stream' }] },
    sourceEventAt: '2026-07-18T06:00:00.000Z'
  });

  const app = buildServer();
  try {
    const res = await app.inject({ method: 'GET', url: `/user/timeline?user_id=${userId}` });

    assert.equal(res.statusCode, 200);
    assert.equal(res.json().meta.cache, 'materialized');
    assert.equal(res.json().meta.mode, 'stream');
    assert.equal(res.json().data.items[0].id, 'live-post');
  } finally {
    await app.close();
    delete process.env.LIVE_DATA_PLANE_ENABLED;
  }
});

test('new product routes validate required parameters', async () => {
  const app = buildServer();

  const community = await app.inject({ method: 'GET', url: '/community/posts' });
  const list = await app.inject({ method: 'GET', url: '/list/timeline' });
  const timeline = await app.inject({ method: 'GET', url: '/timeline/generic' });

  assert.equal(community.statusCode, 400);
  assert.equal(list.statusCode, 400);
  assert.equal(timeline.statusCode, 400);
  await app.close();
});

test('expanded route aliases are registered', async () => {
  const app = buildServer();

  const user = await app.inject({ method: 'GET', url: '/user/by-username' });
  const post = await app.inject({ method: 'GET', url: '/post/details-v2' });
  const byIds = await app.inject({ method: 'GET', url: '/users/by-ids?user_ids=1,2' });

  assert.equal(user.statusCode, 400);
  assert.equal(post.statusCode, 400);
  assert.equal(byIds.statusCode, 200);
  assert.equal(byIds.json().meta.endpoint, 'by_ids');
  await app.close();
});

test('previously planned routes are wired into the read-through pipeline', async () => {
  const app = buildServer();

  const routes = [
    '/post/quotes?tweet_id=1',
    '/posts/details-by-ids?tweet_ids=1,2',
    '/explore/autocomplete?q=demo',
    '/trends/locations',
    '/list/search?q=demo',
    '/list/details?list_id=1',
    '/community/members?community_id=1',
    '/community/moderators?community_id=1',
    '/community/about?community_id=1',
    '/spaces/info?space_id=1',
    '/spaces/live-video-status?video_id=28_1',
    '/live-video/status?video_id=28_1',
    '/jobs/locations?q=remote',
    '/jobs/search?q=engineer',
    '/jobs/details?job_id=1'
  ];

  for (const url of routes) {
    const res = await app.inject({ method: 'GET', url });
    assert.equal(res.statusCode, 200, url);
    assert.notEqual(res.json().error?.code, 'endpoint_not_implemented', url);
  }

  await app.close();
});

test('expanded search aliases are live', async () => {
  const app = buildServer();

  const search = await app.inject({ method: 'GET', url: '/explore/search-twitter?q=demo' });
  const trends = await app.inject({ method: 'GET', url: '/trends/by-location?woeid=1' });

  assert.equal(search.statusCode, 200);
  assert.equal(trends.statusCode, 200);
  await app.close();
});

test('ID-list routes reuse the working user collection operations', async () => {
  const app = buildServer();
  const followers = await app.inject({ method: 'GET', url: '/user/followers?user_id=44196397' });
  const followerIds = await app.inject({ method: 'GET', url: '/user/followers-ids?user_id=44196397&count=1' });

  assert.equal(followers.statusCode, 200);
  assert.equal(followerIds.statusCode, 200);
  const followerUsers = followers.json().data.users || [followers.json().data.user].filter(Boolean);
  assert.deepEqual(
    followerIds.json().data.ids,
    followerUsers.map((user) => user.id).filter(Boolean)
  );
  assert.equal(followerIds.json().meta.endpoint, 'followers_ids');
  await app.close();
});

test('readiness endpoint is public and reports demo provider ready', async () => {
  process.env.UPSTREAM_PROVIDER = 'demo';
  process.env.API_AUTH_ENABLED = 'true';
  process.env.API_KEYS = 'customer-readiness:test-key:basic';

  const app = buildServer();
  const res = await app.inject({ method: 'GET', url: '/readiness' });

  assert.equal(res.statusCode, 200);
  assert.equal(res.json().status, 'ready');
  await app.close();
  delete process.env.UPSTREAM_PROVIDER;
  delete process.env.API_AUTH_ENABLED;
  delete process.env.API_KEYS;
});

test('capabilities endpoint is public', async () => {
  const app = buildServer();
  const res = await app.inject({ method: 'GET', url: '/capabilities' });

  assert.equal(res.statusCode, 200);
  assert.ok(res.json().endpoints.find((item) => item.route === '/search'));
  await app.close();
});

test('endpoint readiness reports observed states and retired routes', async () => {
  const app = buildServer();
  const res = await app.inject({ method: 'GET', url: '/endpoint-readiness' });

  assert.equal(res.statusCode, 200);
  assert.ok(res.json().endpoints.find((item) => item.route === '/posts/media'));
  assert.equal(
    res.json().endpoints.find((item) => item.route === '/community/topics').status,
    'retired'
  );
  await app.close();
});

test('x_graphql unavailable endpoints return a clear 501', async () => {
  resetAccountPoolForTests();
  resetXGraphQLProviderForTests();
  process.env.UPSTREAM_PROVIDER = 'x_graphql';
  process.env.REQUIRE_X_CURL_CAPTURE = 'false';
  process.env.ACCOUNT_STORE_PATH = `sessions/test-empty-accounts-${Date.now()}.json`;
  process.env.OPERATION_STORE_PATH = `sessions/test-operations-${Date.now()}.json`;
  await writeFile(process.env.OPERATION_STORE_PATH, JSON.stringify({
    operations: [{
      queryId: 'query-user-tweets',
      operationName: 'UserTweets',
      variables: {},
      features: {},
      fieldToggles: {},
      headers: {},
      source: 'test'
    }]
  }));

  const app = buildServer();
  const res = await app.inject({ method: 'GET', url: '/timeline/generic?timeline_id=test' });

  assert.equal(res.statusCode, 501);
  assert.equal(res.json().error.code, 'endpoint_unavailable');
  assert.equal(res.json().error.operation, 'GenericTimelineById');
  await app.close();
  resetAccountPoolForTests();
  resetXGraphQLProviderForTests();
  delete process.env.UPSTREAM_PROVIDER;
  delete process.env.REQUIRE_X_CURL_CAPTURE;
  delete process.env.ACCOUNT_STORE_PATH;
  delete process.env.OPERATION_STORE_PATH;
});

test('dashboard assets are served publicly', async () => {
  process.env.API_AUTH_ENABLED = 'true';
  process.env.API_KEYS = 'customer-dashboard:test-key:basic';

  const app = buildServer();
  const page = await app.inject({ method: 'GET', url: '/dashboard' });
  const js = await app.inject({ method: 'GET', url: '/dashboard/app.js' });
  const css = await app.inject({ method: 'GET', url: '/dashboard/app.css' });

  assert.equal(page.statusCode, 200);
  assert.match(page.body, /Data Plane Console/);
  assert.equal(js.statusCode, 200);
  assert.equal(css.statusCode, 200);
  await app.close();
  delete process.env.API_AUTH_ENABLED;
  delete process.env.API_KEYS;
});

test('dashboard proxy refreshes cached API key after unauthorized response', async () => {
  process.env.API_AUTH_ENABLED = 'true';
  process.env.API_KEYS = 'customer-dashboard:old-dashboard-key:ultra';
  resetDashboardCustomerKeyForTests();

  const app = buildServer();
  try {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const baseUrl = app.server.address();
    const origin = `http://${baseUrl.address}:${baseUrl.port}`;
    const proxyPath = `/dashboard/proxy?target=${encodeURIComponent('/usage/me')}`;

    const first = await fetch(`${origin}${proxyPath}`);
    assert.equal(first.status, 200);

    process.env.API_KEYS = 'customer-dashboard:new-dashboard-key:ultra';
    const refreshed = await fetch(`${origin}${proxyPath}`);

    assert.equal(refreshed.status, 200);
    assert.equal((await refreshed.json()).customer, 'customer-dashboard');
  } finally {
    await app.close();
    resetDashboardCustomerKeyForTests();
    delete process.env.API_AUTH_ENABLED;
    delete process.env.API_KEYS;
  }
});

test('dashboard proxy is disabled by default in production', async () => {
  process.env.NODE_ENV = 'production';
  process.env.API_AUTH_ENABLED = 'true';
  process.env.API_KEYS = 'customer-dashboard:test-key:basic';
  process.env.ADMIN_API_TOKEN = 'admin-test-token';

  const app = buildServer();
  const res = await app.inject({ method: 'GET', url: '/dashboard/proxy?target=%2Fusage%2Fme' });

  assert.equal(res.statusCode, 404);
  await app.close();
  delete process.env.NODE_ENV;
  delete process.env.API_AUTH_ENABLED;
  delete process.env.API_KEYS;
  delete process.env.ADMIN_API_TOKEN;
});

test('dashboard proxy requires admin token when enabled in production', async () => {
  process.env.NODE_ENV = 'production';
  process.env.DASHBOARD_PROXY_ENABLED = 'true';
  process.env.API_AUTH_ENABLED = 'true';
  process.env.DASHBOARD_CUSTOMER_ID = 'customer-dashboard-prod';
  process.env.API_KEYS = 'customer-dashboard-prod:test-key:basic:100:60:100';
  process.env.ADMIN_API_TOKEN = 'admin-test-token';
  resetDashboardCustomerKeyForTests();

  const app = buildServer();
  try {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    const origin = `http://${address.address}:${address.port}`;
    const proxyPath = '/dashboard/proxy?target=%2Fusage%2Fme';

    const denied = await fetch(`${origin}${proxyPath}`);
    const allowed = await fetch(`${origin}${proxyPath}`, {
      headers: { 'x-admin-token': 'admin-test-token' }
    });

    assert.equal(denied.status, 401);
    assert.equal(allowed.status, 200);
  } finally {
    await app.close();
    resetDashboardCustomerKeyForTests();
    delete process.env.NODE_ENV;
    delete process.env.DASHBOARD_PROXY_ENABLED;
    delete process.env.DASHBOARD_CUSTOMER_ID;
    delete process.env.API_AUTH_ENABLED;
    delete process.env.API_KEYS;
    delete process.env.ADMIN_API_TOKEN;
  }
});
