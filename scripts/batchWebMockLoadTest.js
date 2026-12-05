import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { buildServer } from '../src/api/server.js';
import { createWebBatchService, webBatchService } from '../src/services/batchWebX.js';

// Entirely synthetic: no credentials, external requests, account pool or X writes.
Object.assign(process.env, {
  NODE_ENV: 'test', LOG_ENABLED: 'false', UPSTREAM_PROVIDER: 'demo',
  BATCH_X_READ_PROVIDER: 'web', RAPIDAPI_MODE: 'true',
  RAPIDAPI_PROXY_SECRET: 'synthetic-proxy-secret',
  BATCH_X_MAX_CONCURRENT: '4', RATE_LIMIT_MAX: '10000'
});
let active = 0;
let peak = 0;
let calls = 0;
async function synthetic(run) {
  active += 1;
  peak = Math.max(peak, active);
  calls += 1;
  try {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return run();
  } finally { active -= 1; }
}
const cursors = new Map();
const service = createWebBatchService({
  readCursor: async (id) => cursors.get(id),
  writeCursor: async (id, state) => { cursors.set(id, state); },
  graphql: async (operation, variables) => synthetic(() => {
    if (operation === 'UsersByScreenNames') return { data: { users: variables.screen_names.map((name) => ({
      __typename: 'User', rest_id: name.slice(4), core: { screen_name: name, name: `Synthetic ${name}` },
      relationship_counts: { followers: 0, following: 1 }
    })) } };
    assert.ok(['Followers', 'Following'].includes(operation));
    const offset = Number(variables.cursor || 0);
    return { data: { user: { result: { rest_id: variables.userId, timeline: { timeline: { instructions: [{
      entries: [
        ...Array.from({ length: 50 }, (_, index) => {
          const id = String(offset + index + 1);
          return { entryId: `user-${id}`, content: { itemContent: { user_results: { result: { rest_id: id } } } } };
        }),
        ...(offset < 4950 ? [{ entryId: 'cursor-bottom', content: { cursorType: 'Bottom', value: String(offset + 50) } }] : [])
      ]
    }] } } } } } };
  }),
  rest: async (path, params) => synthetic(() => {
    if (path === 'friendships/lookup.json') return params.user_id.split(',').map((id) => ({ id_str: id, screen_name: `user${id}` }));
    assert.equal(path, 'friendships/show.json');
    return { relationship: { source: { id_str: params.source_id, following: true, followed_by: false },
      target: { id_str: params.target_id } } };
  })
});
const originals = { ...webBatchService };
Object.assign(webBatchService, service);
const app = buildServer();
const headers = { 'x-rapidapi-proxy-secret': 'synthetic-proxy-secret', 'x-rapidapi-user': 'synthetic-load' };
const ids = Array.from({ length: 100 }, (_, index) => String(index + 100));
const cases = [
  { name: 'followers_5000', url: '/batch/follow-ids', payload: { user_id: '123', kind: 'followers', limit: 5000 }, cost: 100,
    check: (body) => { assert.equal(body.count, 5000); assert.equal(new Set(body.ids).size, 5000); } },
  { name: 'following_5000', url: '/batch/follow-ids', payload: { user_id: '123', kind: 'following', limit: 5000 }, cost: 100,
    check: (body) => { assert.equal(body.count, 5000); assert.equal(new Set(body.ids).size, 5000); } },
  { name: 'profiles_100_cold', url: '/batch/users-by-ids', payload: { user_ids: ids }, cost: 2,
    check: (body) => assert.deepEqual(body.results.map((item) => item.user.id), ids) },
  { name: 'relationships_100', url: '/batch/relationships', payload: { source_user_id: '123', target_user_ids: ids }, cost: 100,
    check: (body) => assert.deepEqual(body.relationships.map((item) => item.target_user_id), ids) }
];
const results = [];
try {
  for (const scenario of cases) {
    let next = 0;
    const durations = [];
    const startCalls = calls;
    peak = 0;
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (next < 25) {
        next += 1;
        const began = performance.now();
        const response = await app.inject({ method: 'POST', url: scenario.url, headers, payload: scenario.payload });
        assert.equal(response.statusCode, 200);
        const body = response.json();
        scenario.check(body);
        assert.equal(body.upstream_requests, scenario.cost);
        assert.equal(body.billing_units, scenario.cost);
        assert.equal(response.headers['x-rapidapi-billing'], `Requests=${scenario.cost}`);
        durations.push(performance.now() - began);
      }
    }));
    assert.equal(calls - startCalls, 25 * scenario.cost);
    durations.sort((a, b) => a - b);
    results.push({ scenario: scenario.name, verified_responses: durations.length,
      synthetic_p50_ms: Math.round(durations[Math.ceil(durations.length * 0.5) - 1]),
      synthetic_p95_ms: Math.round(durations[Math.ceil(durations.length * 0.95) - 1]),
      upstream_calls: calls - startCalls, synthetic_upstream_peak: peak });
  }
  process.stdout.write(`${JSON.stringify({
    disclaimer: 'Local HTTP injection and synthetic 5 ms upstream calls only. Does not measure X, fleet scheduling, gateway, production capacity or real latency.',
    clients: 4, results, all_response_shapes_and_billing_verified: true
  }, null, 2)}\n`);
} finally {
  Object.assign(webBatchService, originals);
  await app.close();
}
