import { buildServer } from '../src/api/server.js';

const requests = Number(process.env.LIVE_PROBE_REQUESTS || 10);
const concurrency = Number(process.env.LIVE_PROBE_CONCURRENCY || 1);
const delayMs = Number(process.env.LIVE_PROBE_DELAY_MS || 1000);
const stopStatuses = new Set(
  (process.env.LIVE_PROBE_STOP_STATUSES || '401,403,429')
    .split(',')
    .map((status) => Number(status.trim()))
    .filter(Boolean)
);

const configuredEndpoints = (process.env.LIVE_PROBE_ENDPOINTS || '')
  .split(',')
  .map((endpoint) => endpoint.trim())
  .filter(Boolean);
const bypassCache = process.env.LIVE_PROBE_BYPASS_CACHE === 'true';

const endpoints = configuredEndpoints.length > 0 ? configuredEndpoints : [
  '/search?q=cbs',
  '/search?q=psg',
  '/user/timeline?user_id=1276267176790499328',
  '/user/replies?user_id=1276267176790499328',
  '/tweet/info?tweet_id=2049244695218340159'
];

const app = buildServer();
const results = [];
let stopped = false;

try {
  await runProbe();
  printSummary();
} finally {
  await app.close();
}

async function runProbe() {
  let next = 0;

  async function worker(workerId) {
    while (!stopped && next < requests) {
      const index = next;
      next += 1;
      const url = withProbeParam(endpoints[index % endpoints.length], index);
      const result = await callEndpoint(index, workerId, url);
      results.push(result);
      printResult(result);

      if (stopStatuses.has(result.statusCode)) {
        stopped = true;
        break;
      }

      if (delayMs > 0) {
        await sleep(delayMs);
      }
    }
  }

  await Promise.all(
    Array.from({ length: concurrency }, (_, index) => worker(index + 1))
  );
}

async function callEndpoint(index, workerId, url) {
  const startedAt = Date.now();
  try {
    const response = await app.inject({ method: 'GET', url });
    const latencyMs = Date.now() - startedAt;
    const payload = safeJson(response);
    return {
      index: index + 1,
      workerId,
      url,
      statusCode: response.statusCode,
      latencyMs,
      cache: payload?.meta?.cache,
      itemCount: countItems(payload?.data),
      errorCode: payload?.error?.code,
      errorMessage: payload?.error?.message
    };
  } catch (error) {
    return {
      index: index + 1,
      workerId,
      url,
      statusCode: 0,
      latencyMs: Date.now() - startedAt,
      errorCode: error.code || error.name,
      errorMessage: error.message
    };
  }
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
  if (data.tweet) return 1;
  if (data.user) return 1;
  return 0;
}

function printResult(result) {
  console.log(JSON.stringify(result));
}

function printSummary() {
  const ok = results.filter((result) => result.statusCode >= 200 && result.statusCode < 300);
  const failures = results.filter((result) => result.statusCode < 200 || result.statusCode >= 300);
  const latencies = results.map((result) => result.latencyMs).sort((a, b) => a - b);
  const statusCounts = countBy(results, (result) => result.statusCode);
  const cacheCounts = countBy(results, (result) => result.cache || 'none');

  console.log(JSON.stringify({
    summary: {
      requested: requests,
      completed: results.length,
      concurrency,
      delayMs,
      stopped,
      ok: ok.length,
      failures: failures.length,
      statusCounts,
      cacheCounts,
      avgLatencyMs: average(latencies),
      p95LatencyMs: percentile(latencies, 0.95),
      maxLatencyMs: latencies.at(-1) || 0
    }
  }, null, 2));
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withProbeParam(url, index) {
  if (!bypassCache) return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}_probe=${Date.now()}_${index}`;
}
