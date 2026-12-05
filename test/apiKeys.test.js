import assert from 'node:assert/strict';
import test from 'node:test';

import { buildServer } from '../src/api/server.js';
import { generateApiKey, hashApiKey } from '../src/services/apiKeys.js';
import { getPlan } from '../src/services/plans.js';

test('API auth rejects missing key when enabled', async () => {
  process.env.API_AUTH_ENABLED = 'true';
  process.env.API_KEYS = 'customer1:test-key:basic:10:60';

  const app = buildServer();
  const res = await app.inject({ method: 'GET', url: '/user/timeline?user_id=1' });

  assert.equal(res.statusCode, 401);
  await app.close();
  delete process.env.API_AUTH_ENABLED;
  delete process.env.API_KEYS;
});

test('API auth accepts key and enforces quota', async () => {
  process.env.API_AUTH_ENABLED = 'true';
  process.env.API_KEYS = 'customer2:test-key:basic:1:60';

  const app = buildServer();
  const first = await app.inject({
    method: 'GET',
    url: '/user/timeline?user_id=quota-test',
    headers: { 'x-api-key': 'test-key' }
  });
  const second = await app.inject({
    method: 'GET',
    url: '/user/timeline?user_id=quota-test',
    headers: { 'x-api-key': 'test-key' }
  });

  assert.equal(first.statusCode, 200);
  assert.equal(second.statusCode, 429);
  await app.close();
  delete process.env.API_AUTH_ENABLED;
  delete process.env.API_KEYS;
});

test('API auth uses plan defaults and returns usage headers', async () => {
  process.env.API_AUTH_ENABLED = 'true';
  process.env.API_KEYS = 'customer-plan:test-key:ultra';

  const app = buildServer();
  const res = await app.inject({
    method: 'GET',
    url: '/usage/me',
    headers: { 'x-api-key': 'test-key' }
  });

  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['x-plan'], 'ultra');
  assert.equal(Number(res.headers['x-ratelimit-limit']), getPlan('ultra').monthlyQuota);
  assert.equal(res.json().quota.limit, getPlan('ultra').monthlyQuota);
  await app.close();
  delete process.env.API_AUTH_ENABLED;
  delete process.env.API_KEYS;
});

test('API auth enforces per-second burst limits', async () => {
  process.env.API_AUTH_ENABLED = 'true';
  process.env.API_KEYS = 'customer-burst:test-key:pro:100:60:1';

  const app = buildServer();
  const first = await app.inject({
    method: 'GET',
    url: '/usage/me',
    headers: { 'x-api-key': 'test-key' }
  });
  const second = await app.inject({
    method: 'GET',
    url: '/usage/me',
    headers: { 'x-api-key': 'test-key' }
  });

  assert.equal(first.statusCode, 200);
  assert.equal(second.statusCode, 429);
  assert.equal(second.json().error.code, 'rate_limited');
  await app.close();
  delete process.env.API_AUTH_ENABLED;
  delete process.env.API_KEYS;
});

test('plans endpoint is public', async () => {
  process.env.API_AUTH_ENABLED = 'true';
  process.env.API_KEYS = 'customer-plans:test-key:basic';

  const app = buildServer();
  const res = await app.inject({ method: 'GET', url: '/plans' });

  assert.equal(res.statusCode, 200);
  assert.ok(res.json().plans.find((plan) => plan.id === 'mega'));
  assert.ok(res.json().plans.find((plan) => plan.id === 'rapidapi_500k'));
  await app.close();
  delete process.env.API_AUTH_ENABLED;
  delete process.env.API_KEYS;
});

test('RapidAPI mode requires proxy secret and accepts proxied customers', async () => {
  process.env.RAPIDAPI_MODE = 'true';
  process.env.RAPIDAPI_PROXY_SECRET = 'rapidapi-test-secret';
  process.env.API_AUTH_ENABLED = 'true';

  const app = buildServer();
  const denied = await app.inject({ method: 'GET', url: '/search?q=demo' });
  const allowed = await app.inject({
    method: 'GET',
    url: '/search?q=demo',
    headers: {
      'x-rapidapi-proxy-secret': 'rapidapi-test-secret',
      'x-rapidapi-user': 'buyer-123',
      'x-rapidapi-subscription': 'CUSTOM'
    }
  });

  assert.equal(denied.statusCode, 403);
  assert.equal(denied.json().error.code, 'invalid_rapidapi_proxy_secret');
  assert.equal(allowed.statusCode, 200);
  assert.equal(allowed.headers['x-customer-id'], 'rapidapi:buyer-123');
  assert.equal(allowed.headers['x-plan'], 'rapidapi_500k');
  await app.close();
  delete process.env.RAPIDAPI_MODE;
  delete process.env.RAPIDAPI_PROXY_SECRET;
  delete process.env.API_AUTH_ENABLED;
});

test('a custom rate override applies only to the authenticated private subscriber', async (t) => {
  process.env.RAPIDAPI_MODE = 'true';
  process.env.RAPIDAPI_PROXY_SECRET = 'rapidapi-test-secret';
  process.env.RAPIDAPI_CUSTOM_RATE_LIMITS_JSON = JSON.stringify({ 'private-rate-test': 10 });
  process.env.RAPIDAPI_USER_RATE_LIMITS_JSON = JSON.stringify({ 'private-label-fallback-test': 10 });
  const app = buildServer();
  t.after(async () => {
    await app.close();
    delete process.env.RAPIDAPI_MODE;
    delete process.env.RAPIDAPI_PROXY_SECRET;
    delete process.env.RAPIDAPI_CUSTOM_RATE_LIMITS_JSON;
    delete process.env.RAPIDAPI_USER_RATE_LIMITS_JSON;
  });
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const call = (username, subscription, secret = 'rapidapi-test-secret') => app.inject({
    method: 'GET', url: '/search?q=demo', headers: {
      'x-rapidapi-proxy-secret': secret,
      'x-rapidapi-user': username,
      'x-rapidapi-subscription': subscription
    }
  });

  for (let i = 0; i < 10; i++) {
    const response = await call('private-rate-test', 'CUSTOM');
    assert.equal(response.statusCode, 200);
    assert.equal(Number(response.headers['x-provider-ratelimit-limit']), 10);
  }
  const rejected = await call('private-rate-test', 'CUSTOM');
  assert.equal(rejected.statusCode, 429);
  assert.equal(rejected.json().error.code, 'plan_rate_limited');
  assert.equal(rejected.json().error.window_ms, 1000);
  now += 1000;
  assert.equal((await call('private-rate-test', 'CUSTOM')).statusCode, 200);
  assert.equal(Number((await call('another-private-rate-test', 'CUSTOM')).headers['x-provider-ratelimit-limit']), 1);
  assert.equal(Number((await call('private-rate-test', 'BASIC')).headers['x-provider-ratelimit-limit']), 15);
  assert.equal(Number((await call('private-label-fallback-test', 'BASIC')).headers['x-provider-ratelimit-limit']), 10);
  assert.equal(Number((await call('private-label-fallback-test', 'UNKNOWN')).headers['x-provider-ratelimit-limit']), 10);
  assert.equal(Number((await call('another-private-rate-test', 'BASIC')).headers['x-provider-ratelimit-limit']), 15);
  assert.equal((await call('private-rate-test', 'CUSTOM', 'wrong-secret')).statusCode, 403);
});

test('RapidAPI mode rejects a request without RapidAPI customer identity', async () => {
  process.env.RAPIDAPI_MODE = 'true';
  process.env.RAPIDAPI_PROXY_SECRET = 'rapidapi-test-secret';

  const app = buildServer();
  const response = await app.inject({
    method: 'GET',
    url: '/search?q=demo',
    headers: { 'x-rapidapi-proxy-secret': 'rapidapi-test-secret' }
  });

  assert.equal(response.statusCode, 403);
  assert.equal(response.json().error.code, 'rapidapi_user_missing');
  await app.close();
  delete process.env.RAPIDAPI_MODE;
  delete process.env.RAPIDAPI_PROXY_SECRET;
});

test('RapidAPI marketplace tiers map to their purchased request plans', async () => {
  process.env.RAPIDAPI_MODE = 'true';
  process.env.RAPIDAPI_PROXY_SECRET = 'rapidapi-test-secret';

  const app = buildServer();
  const cases = [
    ['PRO', 'rapidapi_pro_500k'],
    ['ULTRA', 'rapidapi_ultra_1500k'],
    ['MEGA', 'rapidapi_mega_3800k']
  ];

  for (const [subscription, plan] of cases) {
    const response = await app.inject({
      method: 'GET',
      url: '/search?q=demo',
      headers: {
        'x-rapidapi-proxy-secret': 'rapidapi-test-secret',
        'x-rapidapi-user': `buyer-${subscription}`,
        'x-rapidapi-subscription': subscription
      }
    });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['x-plan'], plan);
  }

  await app.close();
  delete process.env.RAPIDAPI_MODE;
  delete process.env.RAPIDAPI_PROXY_SECRET;
});

test('RapidAPI plans enforce their advertised request rates before upstream work', async () => {
  process.env.RAPIDAPI_MODE = 'true';
  process.env.RAPIDAPI_PROXY_SECRET = 'rapidapi-test-secret';
  process.env.API_PLAN_CATALOG_JSON = JSON.stringify({
    rapidapi_pro_500k: { providerRateLimitRequests: 2, providerRateLimitWindowMs: 60000 },
    rapidapi_ultra_1500k: { providerRateLimitRequests: 5, providerRateLimitWindowMs: 60000 },
    rapidapi_mega_3800k: { providerRateLimitRequests: 10, providerRateLimitWindowMs: 60000 }
  });

  const app = buildServer();
  const cases = [
    ['PRO', 2],
    ['ULTRA', 5],
    ['MEGA', 10]
  ];

  for (const [subscription, allowedCount] of cases) {
    const user = `rate-${subscription}-${Date.now()}-${Math.random()}`;
    const responses = [];
    for (let index = 0; index <= allowedCount; index += 1) {
      responses.push(await app.inject({
        method: 'GET',
        url: '/search?q=demo',
        headers: {
          'x-rapidapi-proxy-secret': 'rapidapi-test-secret',
          'x-rapidapi-user': user,
          'x-rapidapi-subscription': subscription
        }
      }));
    }
    assert.ok(responses.slice(0, allowedCount).every((response) => response.statusCode === 200));
    assert.equal(responses.at(-1).statusCode, 429);
    assert.equal(responses.at(-1).json().error.code, 'plan_rate_limited');
    assert.ok(Number(responses.at(-1).headers['retry-after']) >= 1);
  }

  await app.close();
  delete process.env.RAPIDAPI_MODE;
  delete process.env.RAPIDAPI_PROXY_SECRET;
  delete process.env.API_PLAN_CATALOG_JSON;
});

test('shared operation capacity rejects excess work before the route handler', async () => {
  process.env.RAPIDAPI_MODE = 'true';
  process.env.RAPIDAPI_PROXY_SECRET = 'rapidapi-test-secret';
  process.env.API_PLAN_CATALOG_JSON = JSON.stringify({
    rapidapi_mega_3800k: { providerRateLimitRequests: 10, providerRateLimitWindowMs: 60000 }
  });
  process.env.RAPIDAPI_ROUTE_CAPACITY_JSON = JSON.stringify({
    '/search': { group: `test-search-${Date.now()}`, limit: 2, windowMs: 60000 }
  });

  const app = buildServer();
  const headers = {
    'x-rapidapi-proxy-secret': 'rapidapi-test-secret',
    'x-rapidapi-user': `capacity-${Date.now()}-${Math.random()}`,
    'x-rapidapi-subscription': 'MEGA'
  };
  const first = await app.inject({ method: 'GET', url: '/search?q=demo', headers });
  const second = await app.inject({ method: 'GET', url: '/search?q=demo', headers });
  const third = await app.inject({ method: 'GET', url: '/search?q=demo', headers });

  assert.equal(first.statusCode, 200);
  assert.equal(second.statusCode, 200);
  assert.equal(third.statusCode, 429);
  assert.equal(third.json().error.code, 'upstream_capacity_rate_limited');

  await app.close();
  delete process.env.RAPIDAPI_MODE;
  delete process.env.RAPIDAPI_PROXY_SECRET;
  delete process.env.RAPIDAPI_ROUTE_CAPACITY_JSON;
  delete process.env.API_PLAN_CATALOG_JSON;
});

test('search routes have a conservative shared capacity default', async () => {
  process.env.RAPIDAPI_MODE = 'true';
  process.env.RAPIDAPI_PROXY_SECRET = 'rapidapi-test-secret';
  process.env.RAPIDAPI_SEARCH_SAFE_LIMIT = '2';
  process.env.RAPIDAPI_SEARCH_SAFE_WINDOW_MS = '60000';
  process.env.API_PLAN_CATALOG_JSON = JSON.stringify({
    rapidapi_mega_3800k: { providerRateLimitRequests: 10, providerRateLimitWindowMs: 60000 }
  });
  const app = buildServer();
  const headers = {
    'x-rapidapi-proxy-secret': 'rapidapi-test-secret',
    'x-rapidapi-user': `default-search-capacity-${Date.now()}-${Math.random()}`,
    'x-rapidapi-subscription': 'MEGA'
  };
  const first = await app.inject({ method: 'GET', url: '/explore/search-twitter-v3?q=demo', headers });
  const second = await app.inject({ method: 'GET', url: '/search?q=demo', headers });
  const third = await app.inject({ method: 'GET', url: '/explore/search-twitter-v2?q=demo', headers });
  assert.equal(first.statusCode, 200);
  assert.equal(second.statusCode, 200);
  assert.equal(third.statusCode, 429);
  assert.equal(third.json().error.code, 'upstream_capacity_rate_limited');
  await app.close();
  delete process.env.RAPIDAPI_MODE;
  delete process.env.RAPIDAPI_PROXY_SECRET;
  delete process.env.RAPIDAPI_SEARCH_SAFE_LIMIT;
  delete process.env.RAPIDAPI_SEARCH_SAFE_WINDOW_MS;
  delete process.env.API_PLAN_CATALOG_JSON;
});

test('hashApiKey supports hashed config records', () => {
  const key = generateApiKey();
  assert.match(key, /^sda_/);
  assert.equal(hashApiKey(key).length, 64);
});
