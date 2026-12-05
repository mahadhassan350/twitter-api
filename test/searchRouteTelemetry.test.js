import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';

import businessControls from '../src/api/plugins/businessControls.js';
import { metricsSnapshot, resetMetricsForTests } from '../src/services/metrics.js';

test('the five search HTTP routes record bounded total request latency', async () => {
  const previousMode = process.env.RAPIDAPI_MODE;
  const previousSecret = process.env.RAPIDAPI_PROXY_SECRET;
  process.env.RAPIDAPI_MODE = 'true';
  process.env.RAPIDAPI_PROXY_SECRET = 'test-proxy-secret';
  resetMetricsForTests();

  const app = Fastify({ logger: false });
  try {
    await app.register(businessControls);
    const routes = ['/search', '/explore/search-twitter', '/explore/search-twitter-v2',
      '/explore/search-twitter-v3', '/explore/autocomplete'];
    for (const route of routes) app.get(route, async () => ({ ok: true }));
    for (const route of routes) {
      const response = await app.inject({
        method: 'GET',
        url: `${route}?q=private-query`,
        headers: {
          'x-rapidapi-proxy-secret': 'test-proxy-secret',
          'x-rapidapi-user': 'private-customer'
        }
      });
      assert.equal(response.statusCode, 200);
    }

    const snapshot = metricsSnapshot();
    const latencies = snapshot.latencies;
    for (const route of routes) {
      assert.equal(latencies[`search_request_duration_ms{route=${route},status=200}`].count, 1);
      assert.equal(snapshot.counters[`search_requests_total{route=${route},status=200}`], 1);
    }
    assert.equal(Object.keys(latencies).some((key) => key.includes('private-query')), false);
    assert.equal(Object.keys(latencies).some((key) => key.includes('private-customer')
      && key.startsWith('search_request_duration_ms')), false);
  } finally {
    await app.close();
    if (previousMode === undefined) delete process.env.RAPIDAPI_MODE;
    else process.env.RAPIDAPI_MODE = previousMode;
    if (previousSecret === undefined) delete process.env.RAPIDAPI_PROXY_SECRET;
    else process.env.RAPIDAPI_PROXY_SECRET = previousSecret;
  }
});
