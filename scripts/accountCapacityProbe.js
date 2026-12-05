import { buildServer } from '../src/api/server.js';

const stages = parseStages(process.env.ACCOUNT_CAPACITY_PROBE_STAGES || '1x15,2x15,4x15');
const endpoint = process.env.ACCOUNT_CAPACITY_PROBE_ENDPOINT
  || '/user/timeline?user_id=1276267176790499328&count=20';
const accountOffset = nonNegativeInteger(process.env.ACCOUNT_CAPACITY_PROBE_ACCOUNT_OFFSET, 0);
const pauseMs = nonNegativeInteger(process.env.ACCOUNT_CAPACITY_PROBE_STAGE_PAUSE_MS, 5_000);
const stopStatuses = new Set([401, 403, 429]);

if ((process.env.UPSTREAM_PROVIDER || 'demo') !== 'x_graphql') {
  throw new Error('Set UPSTREAM_PROVIDER=x_graphql before running an account capacity probe.');
}

// Scope the existing stored-account pool to exactly one account for this process.
process.env.X_ACCOUNT_POOL_OFFSET = String(accountOffset);
process.env.X_ACCOUNT_POOL_LIMIT = '1';
process.env.READ_THROUGH_CACHE_ENABLED = 'false';
process.env.RATE_LIMIT_MAX = '100000';
process.env.LOG_ENABLED = 'false';

const app = buildServer();
const report = {
  generatedAt: new Date().toISOString(),
  accountOffset,
  endpoint,
  stages: [],
  conclusion: 'inconclusive'
};

try {
  for (const stage of stages) {
    process.env.X_ACCOUNT_MIN_INTERVAL_MS = String(Math.ceil(1000 / stage.rps));
    const result = await runStage(stage);
    report.stages.push(result);

    console.log(JSON.stringify(result, null, 2));
    if (result.stopReason) {
      report.conclusion = `stopped at ${stage.rps} RPS: ${result.stopReason}`;
      break;
    }

    if (pauseMs > 0 && report.stages.length < stages.length) await sleep(pauseMs);
  }

  if (report.conclusion === 'inconclusive') {
    const highest = report.stages.at(-1)?.rps || 0;
    report.conclusion = `No stop status observed through ${highest} RPS in this short-duration probe.`;
  }
} finally {
  await app.close();
}

console.log(JSON.stringify(report, null, 2));

async function runStage(stage) {
  const intervalMs = 1000 / stage.rps;
  const requests = Math.ceil(stage.rps * stage.seconds);
  const startedAt = Date.now();
  const results = [];
  let stopReason = null;

  const pending = [];
  for (let index = 0; index < requests && !stopReason; index += 1) {
    const scheduledAt = startedAt + Math.round(index * intervalMs);
    const waitMs = scheduledAt - Date.now();
    if (waitMs > 0) await sleep(waitMs);
    if (stopReason) break;

    pending.push(callScheduledRequest());
  }
  await Promise.all(pending);

  async function callScheduledRequest() {
    const requestStartedAt = Date.now();
    const response = await app.inject({ method: 'GET', url: endpoint });
    const payload = safeJson(response);
    const result = {
      statusCode: response.statusCode,
      latencyMs: Date.now() - requestStartedAt,
      errorCode: payload?.error?.code || null
    };
    results.push(result);

    if (stopStatuses.has(response.statusCode)) {
      stopReason = `HTTP ${response.statusCode}`;
    }
  }

  const elapsedSeconds = (Date.now() - startedAt) / 1000;
  const successful = results.filter((result) => result.statusCode >= 200 && result.statusCode < 300);
  const latencies = results.map((result) => result.latencyMs).sort((a, b) => a - b);

  return {
    rps: stage.rps,
    durationSeconds: stage.seconds,
    requested: requests,
    completed: results.length,
    achievedRps: round(results.length / elapsedSeconds),
    successful: successful.length,
    failed: results.length - successful.length,
    statusCounts: countBy(results, (result) => result.statusCode),
    errorCounts: countBy(results.filter((result) => result.errorCode), (result) => result.errorCode),
    latencyMs: {
      average: average(latencies),
      p95: percentile(latencies, 0.95),
      max: latencies.at(-1) || 0
    },
    stopReason
  };
}

function parseStages(value) {
  return value.split(',').map((part) => {
    const [rps, seconds] = part.trim().split('x').map(Number);
    if (!Number.isFinite(rps) || rps <= 0 || !Number.isFinite(seconds) || seconds <= 0) {
      throw new Error(`Invalid stage: ${part}. Use rpsxseconds, for example 4x30.`);
    }
    return { rps, seconds };
  });
}

function safeJson(response) {
  try {
    return response.json();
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
  return values[index];
}

function nonNegativeInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

function round(value) {
  return Math.round(value * 100) / 100;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
