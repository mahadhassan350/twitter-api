import { createServer } from 'node:http';
import { performance } from 'node:perf_hooks';

import { buildServer } from '../src/api/server.js';

// Synthetic upstream only. This must never be pointed at production X.
const upstreamCalls = { identity: 0, ids: 0, profiles: 0, relationships: 0, actions: 0 };
let upstreamActive = 0;
let upstreamPeak = 0;
const upstream = createServer(async (req, res) => {
  upstreamActive += 1;
  upstreamPeak = Math.max(upstreamPeak, upstreamActive);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const url = new URL(req.url, 'http://localhost');
  let body;
  if (url.pathname === '/2/users/me') {
    upstreamCalls.identity += 1;
    body = { data: { id: '123' } };
  } else if (url.pathname === '/2/users/456/followers') {
    upstreamCalls.ids += 1;
    const page = Number(url.searchParams.get('pagination_token') || 0);
    body = {
      data: Array.from({ length: 1000 }, (_, index) => ({ id: String(page * 1000 + index + 1) })),
      meta: { result_count: 1000, ...(page < 4 ? { next_token: String(page + 1) } : {}) }
    };
  } else if (url.pathname === '/2/users') {
    const relationship = url.searchParams.get('user.fields') === 'id,connection_status';
    upstreamCalls[relationship ? 'relationships' : 'profiles'] += 1;
    body = {
      data: url.searchParams.get('ids').split(',').map((id) => relationship
        ? { id, connection_status: [] } : { id, name: `Mock ${id}` }),
      errors: []
    };
  } else if (url.pathname === '/2/users/123/following') {
    upstreamCalls.actions += 1;
    body = { data: { following: true } };
  } else {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{}');
    upstreamActive -= 1;
    return;
  }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
  upstreamActive -= 1;
});
await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));

Object.assign(process.env, {
  NODE_ENV: 'test', LOG_ENABLED: 'false', RAPIDAPI_MODE: 'true',
  RAPIDAPI_PROXY_SECRET: 'synthetic-proxy-secret',
  X_API_READ_BEARER_TOKEN: 'synthetic-read-token',
  BATCH_X_READ_PROVIDER: 'official',
  X_CUSTOMER_ACCOUNTS_JSON: JSON.stringify({
    'rapidapi:bench': { user_id: '123', access_token: 'synthetic-user-token' }
  }),
  BATCH_X_API_BASE_URL: `http://127.0.0.1:${upstream.address().port}`,
  BATCH_X_MAX_CONCURRENT: '4', RATE_LIMIT_MAX: '10000'
});
const app = buildServer();
const ids = Array.from({ length: 100 }, (_, index) => String(index + 500));
const cases = [
  ['/batch/follow-ids', { user_id: '456', kind: 'followers', limit: 5000 }],
  ['/batch/users-by-ids', { user_ids: ids }],
  ['/batch/relationships', { source_user_id: '123', target_user_ids: ids }],
  ['/account/follow-action', { action: 'follow', target_user_id: '456' }]
];
const headers = {
  'x-rapidapi-proxy-secret': 'synthetic-proxy-secret',
  'x-rapidapi-user': 'bench'
};
const results = {};
try {
  for (const [path, payload] of cases) {
    let next = 0;
    const latencies = [];
    const statuses = {};
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (next < 100) {
        next += 1;
        const start = performance.now();
        const reply = await app.inject({ method: 'POST', url: path, headers, payload });
        latencies.push(performance.now() - start);
        statuses[reply.statusCode] = (statuses[reply.statusCode] || 0) + 1;
      }
    }));
    latencies.sort((a, b) => a - b);
    results[path] = {
      requests: latencies.length,
      statuses,
      mock_p50_ms: Math.round(latencies[Math.floor(latencies.length * 0.5)]),
      mock_p95_ms: Math.round(latencies[Math.floor(latencies.length * 0.95)])
    };
  }
  process.stdout.write(`${JSON.stringify({
    disclaimer: 'Local Fastify injection with a 5 ms synthetic X server; not production or real X latency.',
    results, upstreamCalls, upstreamPeak
  }, null, 2)}\n`);
} finally {
  await app.close();
  await new Promise((resolve) => upstream.close(resolve));
}
