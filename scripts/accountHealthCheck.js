import { buildServer } from '../src/api/server.js';

const endpoint = process.env.ACCOUNT_HEALTH_ENDPOINT || '/user/timeline?user_id=1276267176790499328';
const requests = Number(process.env.ACCOUNT_HEALTH_REQUESTS || 3);
const app = buildServer();
const results = [];

try {
  for (let index = 0; index < requests; index += 1) {
    const startedAt = Date.now();
    const separator = endpoint.includes('?') ? '&' : '?';
    const response = await app.inject({
      method: 'GET',
      url: `${endpoint}${separator}_health=${Date.now()}_${index}`
    });
    const payload = safeJson(response);
    results.push({
      index: index + 1,
      statusCode: response.statusCode,
      latencyMs: Date.now() - startedAt,
      cache: payload?.meta?.cache,
      errorCode: payload?.error?.code,
      itemCount: countItems(payload?.data)
    });
  }
} finally {
  await app.close();
}

console.log(JSON.stringify({
  ok: results.every((result) => result.statusCode >= 200 && result.statusCode < 300),
  endpoint,
  results
}, null, 2));

function safeJson(response) {
  try {
    return response.json();
  } catch {
    return null;
  }
}

function countItems(data) {
  if (!data) return 0;
  if (Array.isArray(data.items)) return data.items.length;
  if (Array.isArray(data.thread)) return data.thread.length;
  if (Array.isArray(data.users)) return data.users.length;
  if (data.tweet || data.user) return 1;
  return 0;
}
