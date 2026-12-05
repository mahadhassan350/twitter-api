import { buildServer } from '../src/api/server.js';

const rps = Number(process.env.RATE_PROBE_RPS || 2);
const durationSeconds = Number(process.env.RATE_PROBE_DURATION_SECONDS || 30);
const bypassCache = process.env.RATE_PROBE_BYPASS_CACHE === 'true';
const endpoints = (process.env.RATE_PROBE_ENDPOINTS || '/user/timeline?user_id=1276267176790499328')
  .split(',')
  .map((endpoint) => endpoint.trim())
  .filter(Boolean);

const intervalMs = Math.max(1, Math.round(1000 / rps));
const totalRequests = Math.max(1, Math.round(rps * durationSeconds));
const app = buildServer();
const results = [];
const startedAt = Date.now();

try {
  await Promise.all(
    Array.from({ length: totalRequests }, (_, index) => sleep(index * intervalMs).then(() => call(index)))
  );
  printSummary();
} finally {
  await app.close();
}

async function call(index) {
  const scheduledAt = startedAt + index * intervalMs;
  const endpoint = endpoints[index % endpoints.length];
  const url = withProbeParam(endpoint, index);
  const requestStartedAt = Date.now();

  try {
    const response = await app.inject({ method: 'GET', url });
    const payload = safeJson(response);
    results.push({
      index: index + 1,
      statusCode: response.statusCode,
      latencyMs: Date.now() - requestStartedAt,
      scheduleLagMs: Math.max(0, requestStartedAt - scheduledAt),
      cache: payload?.meta?.cache,
      itemCount: countItems(payload?.data),
      errorCode: payload?.error?.code
    });
  } catch (error) {
    results.push({
      index: index + 1,
      statusCode: 0,
      latencyMs: Date.now() - requestStartedAt,
      scheduleLagMs: Math.max(0, requestStartedAt - scheduledAt),
      errorCode: error.code || error.name
    });
  }
}

function printSummary() {
  const elapsedSeconds = (Date.now() - startedAt) / 1000;
  const ok = results.filter((result) => result.statusCode >= 200 && result.statusCode < 300);
  const failures = results.filter((result) => result.statusCode < 200 || result.statusCode >= 300);
  const latencies = results.map((result) => result.latencyMs).sort((a, b) => a - b);
  const scheduleLags = results.map((result) => result.scheduleLagMs).sort((a, b) => a - b);

  console.log(JSON.stringify({
    requestedRps: rps,
    achievedRps: round(results.length / elapsedSeconds),
    durationSeconds: round(elapsedSeconds),
    requested: totalRequests,
    completed: results.length,
    ok: ok.length,
    failures: failures.length,
    statusCounts: countBy(results, (result) => result.statusCode),
    cacheCounts: countBy(results, (result) => result.cache || 'none'),
    avgLatencyMs: average(latencies),
    p50LatencyMs: percentile(latencies, 0.50),
    p95LatencyMs: percentile(latencies, 0.95),
    maxLatencyMs: latencies.at(-1) || 0,
    p95ScheduleLagMs: percentile(scheduleLags, 0.95),
    failuresByCode: countBy(failures, (result) => result.errorCode || 'unknown')
  }, null, 2));
}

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
  if (Array.isArray(data.trends)) return data.trends.length;
  if (Array.isArray(data.users)) return data.users.length;
  if (data.tweet || data.user) return 1;
  return 0;
}

function countBy(items, keyFn) {
  return items.reduce((acc, item) => {
    const key = keyFn(item);
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
}

function average(values) {
  if (values.length === 0) return 0;
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const index = Math.min(values.length - 1, Math.ceil(values.length * p) - 1);
  return Math.round(values[index]);
}

function round(value) {
  return Math.round(value * 100) / 100;
}

function withProbeParam(url, index) {
  if (!bypassCache) return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}_rate_probe=${Date.now()}_${index}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
