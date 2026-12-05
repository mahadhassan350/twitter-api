import { Agent, request } from 'undici';
import { writeFile } from 'node:fs/promises';

const baseUrl = process.env.LOAD_BASE_URL || 'http://127.0.0.1:3100';
const users = positiveInteger(process.env.LOAD_USERS, 100);
const durationSeconds = positiveNumber(process.env.LOAD_DURATION_SECONDS, 15);
const requestTimeoutMs = positiveInteger(process.env.LOAD_REQUEST_TIMEOUT_MS, 15000);
const uniqueRequests = process.env.LOAD_UNIQUE_REQUESTS === 'true';
const uniqueRequestRate = boundedFraction(process.env.LOAD_UNIQUE_REQUEST_RATE, uniqueRequests ? 1 : 0);
const warmupRequests = nonNegativeInteger(process.env.LOAD_WARMUP_REQUESTS, 1);
const thinkMinMs = nonNegativeInteger(process.env.LOAD_THINK_MIN_MS, 0);
const thinkMaxMs = Math.max(thinkMinMs, nonNegativeInteger(process.env.LOAD_THINK_MAX_MS, thinkMinMs));
const startupJitterMs = nonNegativeInteger(process.env.LOAD_STARTUP_JITTER_MS, 0);
const ratePerSecond = nonNegativeNumber(process.env.LOAD_RATE_PER_SECOND, 0);
const maxInFlight = positiveInteger(process.env.LOAD_MAX_IN_FLIGHT, Math.max(users, Math.ceil(ratePerSecond * 2)));
const apiKey = process.env.LOAD_API_KEY || '';
const outputPath = process.env.LOAD_OUTPUT || '';
const endpoints = (process.env.LOAD_ENDPOINTS || '/search?q=openai')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);

if (endpoints.length === 0) {
  throw new Error('LOAD_ENDPOINTS must contain at least one endpoint.');
}

const agent = new Agent({
  connections: Math.min(users, positiveInteger(process.env.LOAD_CONNECTIONS, users)),
  pipelining: positiveInteger(process.env.LOAD_PIPELINING, 1),
  keepAliveTimeout: 30_000,
  keepAliveMaxTimeout: 60_000
});

const results = [];
let sequence = 0;
let scheduled = 0;
let dropped = 0;
let peakInFlight = 0;

try {
  for (let index = 0; index < warmupRequests; index += 1) {
    await callEndpoint(index, true);
  }

  const startedAt = performance.now();
  const deadline = startedAt + durationSeconds * 1000;
  if (ratePerSecond > 0) {
    await fixedRateRun(startedAt, deadline);
  } else {
    await Promise.all(Array.from({ length: users }, (_, workerId) => worker(workerId + 1, deadline)));
  }
  const elapsedMs = performance.now() - startedAt;
  await printSummary(elapsedMs);
} finally {
  await agent.close();
}

async function fixedRateRun(startedAt, deadline) {
  const intervalMs = 1000 / ratePerSecond;
  const maxLatenessMs = nonNegativeInteger(process.env.LOAD_MAX_SCHEDULE_LATENESS_MS, 1000);
  const totalArrivals = Math.floor(((deadline - startedAt) / 1000) * ratePerSecond);
  const inFlight = new Set();

  for (let slot = 0; slot < totalArrivals; slot += 1) {
    const targetAt = startedAt + slot * intervalMs;
    const delay = targetAt - performance.now();
    if (delay > 0) await sleep(delay);
    scheduled += 1;

    const latenessMs = performance.now() - targetAt;
    if (latenessMs > maxLatenessMs || inFlight.size >= maxInFlight) {
      dropped += 1;
    } else {
      const index = sequence;
      sequence += 1;
      const promise = callEndpoint(index, false, (index % Math.max(1, users)) + 1)
        .then((result) => results.push(result))
        .finally(() => inFlight.delete(promise));
      inFlight.add(promise);
      peakInFlight = Math.max(peakInFlight, inFlight.size);
    }
  }

  await Promise.allSettled(inFlight);
}

async function worker(workerId, deadline) {
  if (startupJitterMs > 0) await sleep(randomBetween(0, startupJitterMs));
  while (performance.now() < deadline) {
    const index = sequence;
    sequence += 1;
    const result = await callEndpoint(index, false, workerId);
    results.push(result);
    if (thinkMaxMs > 0) await sleep(randomBetween(thinkMinMs, thinkMaxMs));
  }
}

async function callEndpoint(index, warmup, workerId = 0) {
  const endpoint = endpointFor(index);
  const startedAt = performance.now();

  try {
    const response = await request(new URL(endpoint, baseUrl), {
      method: 'GET',
      dispatcher: agent,
      headersTimeout: requestTimeoutMs,
      bodyTimeout: requestTimeoutMs,
      headers: apiKey ? { 'x-api-key': apiKey } : undefined
    });
    const body = await response.body.text();
    const payload = safeJson(body);
    return {
      warmup,
      workerId,
      statusCode: response.statusCode,
      latencyMs: performance.now() - startedAt,
      cache: payload?.meta?.cache || 'none',
      errorCode: payload?.error?.code || null,
      endpoint: canonicalEndpoint(endpoint),
      bytes: Buffer.byteLength(body)
    };
  } catch (error) {
    return {
      warmup,
      workerId,
      statusCode: 0,
      latencyMs: performance.now() - startedAt,
      cache: 'none',
      errorCode: error.code || error.name,
      endpoint: canonicalEndpoint(endpoint),
      bytes: 0
    };
  }
}

function endpointFor(index) {
  const endpoint = endpoints[index % endpoints.length];
  if (Math.random() >= uniqueRequestRate) return endpoint;

  const separator = endpoint.includes('?') ? '&' : '?';
  return `${endpoint}${separator}_load_test=${Date.now()}_${index}`;
}

function canonicalEndpoint(endpoint) {
  const url = new URL(endpoint, baseUrl);
  url.searchParams.delete('_load_test');
  return `${url.pathname}${url.search}`;
}

async function printSummary(elapsedMs) {
  const latencies = results.map((result) => result.latencyMs).sort((a, b) => a - b);
  const successful = results.filter((result) => result.statusCode >= 200 && result.statusCode < 300);
  const failed = results.length - successful.length;
  const totalBytes = results.reduce((sum, result) => sum + result.bytes, 0);

  const summary = {
    baseUrl,
    users,
    durationSeconds,
    elapsedSeconds: round(elapsedMs / 1000),
    uniqueRequests,
    uniqueRequestRate,
    thinkTimeMs: { min: thinkMinMs, max: thinkMaxMs },
    startupJitterMs,
    loadMode: ratePerSecond > 0 ? 'fixed_rate' : 'virtual_users',
    targetRequestsPerSecond: ratePerSecond || null,
    scheduled: ratePerSecond > 0 ? scheduled : results.length,
    dropped,
    peakInFlight,
    maxInFlight,
    endpoints,
    completed: results.length,
    successful: successful.length,
    failed,
    successRate: percentage(successful.length, results.length),
    requestsPerSecond: round(results.length / (elapsedMs / 1000)),
    responseMegabytesPerSecond: round(totalBytes / 1024 / 1024 / (elapsedMs / 1000)),
    latencyMs: {
      average: average(latencies),
      p50: percentile(latencies, 0.50),
      p90: percentile(latencies, 0.90),
      p95: percentile(latencies, 0.95),
      p99: percentile(latencies, 0.99),
      max: round(latencies.at(-1) || 0)
    },
    statusCounts: countBy(results, (result) => result.statusCode),
    cacheCounts: countBy(results, (result) => result.cache),
    errors: countBy(results.filter((result) => result.errorCode), (result) => result.errorCode),
    endpointCounts: countBy(results, (result) => result.endpoint)
  };
  console.log(JSON.stringify(summary, null, 2));
  if (outputPath) await writeFile(outputPath, `${JSON.stringify({ summary, results }, null, 2)}\n`, 'utf8');
}

function safeJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function countBy(items, keyFn) {
  return items.reduce((counts, item) => {
    const key = String(keyFn(item));
    counts[key] = (counts[key] || 0) + 1;
    return counts;
  }, {});
}

function average(values) {
  if (values.length === 0) return 0;
  return round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

function percentile(values, fraction) {
  if (values.length === 0) return 0;
  const index = Math.min(values.length - 1, Math.ceil(values.length * fraction) - 1);
  return round(values[index]);
}

function percentage(value, total) {
  return total === 0 ? 0 : round((value / total) * 100);
}

function positiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function nonNegativeInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

function positiveNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function nonNegativeNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function boundedFraction(value, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(1, Math.max(0, parsed));
}

function round(value) {
  return Math.round(value * 100) / 100;
}

function randomBetween(min, max) {
  return Math.floor(min + Math.random() * (max - min + 1));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
