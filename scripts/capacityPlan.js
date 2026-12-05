import { readFile } from 'node:fs/promises';

const targetUsers = positiveInteger(process.env.CAPACITY_TARGET_USERS, 300);
const accountCount = await configuredAccountCount();
const minIntervalMs = positiveInteger(process.env.X_ACCOUNT_MIN_INTERVAL_MS, 1000);
const acquireTimeoutMs = positiveInteger(process.env.X_ACCOUNT_ACQUIRE_TIMEOUT_MS, 10000);
const maxPendingAcquires = positiveInteger(process.env.X_ACCOUNT_MAX_PENDING_ACQUIRES, 100);
const rapidApiBurstPerSecond = positiveNumber(process.env.RAPIDAPI_PLAN_RPS || process.env.DEFAULT_API_KEY_BURST_PER_SECOND, 2);
const cacheHitRate = boundedFraction(process.env.CAPACITY_CACHE_HIT_RATE, 0.8);
const avgRequestsPerUserPerMinute = positiveNumber(process.env.CAPACITY_REQUESTS_PER_USER_PER_MINUTE, 1);

const upstreamRps = accountCount * (1000 / minIntervalMs);
const upstreamRequestsPerMonth = Math.floor(upstreamRps * 60 * 60 * 24 * 30);
const targetTotalRps = (targetUsers * avgRequestsPerUserPerMinute) / 60;
const targetMissRps = targetTotalRps * (1 - cacheHitRate);
const queuedColdMissesWithinTimeout = Math.floor(upstreamRps * (acquireTimeoutMs / 1000));
const coldMissBurstCapacity = Math.min(maxPendingAcquires, queuedColdMissesWithinTimeout) + accountCount;

const summary = {
  targetUsers,
  accounts: accountCount,
  xAccountMinIntervalMs: minIntervalMs,
  upstreamRps: round(upstreamRps),
  upstreamRequestsPerMonth,
  rapidApiPlanRps: rapidApiBurstPerSecond,
  assumedCacheHitRate: cacheHitRate,
  assumedRequestsPerUserPerMinute: avgRequestsPerUserPerMinute,
  estimatedTotalRpsAtTarget: round(targetTotalRps),
  estimatedCacheMissRpsAtTarget: round(targetMissRps),
  accountAcquireTimeoutMs: acquireTimeoutMs,
  accountMaxPendingAcquires: maxPendingAcquires,
  estimatedColdMissBurstCapacity: coldMissBurstCapacity,
  comfortable: targetMissRps <= upstreamRps && rapidApiBurstPerSecond <= upstreamRps
};

console.log(JSON.stringify({
  ...summary,
  notes: recommendations(summary)
}, null, 2));

async function configuredAccountCount() {
  const explicit = Number(process.env.CAPACITY_ACCOUNT_COUNT);
  if (Number.isInteger(explicit) && explicit > 0) return explicit;

  for (const path of [
    process.env.ACCOUNT_STORE_PATH || 'sessions/accounts.json',
    process.env.X_CREDENTIALS_PATH || 'X_ACCOUNTS.local.json'
  ]) {
    const count = await countAccountsInFile(path);
    if (count > 0) return count;
  }

  return 0;
}

async function countAccountsInFile(path) {
  try {
    const raw = (await readFile(path, 'utf8')).replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.length;
    if (Array.isArray(parsed.accounts)) return parsed.accounts.length;
  } catch {
    return 0;
  }
  return 0;
}

function recommendations(summary) {
  const notes = [];
  if (summary.accounts === 0) {
    notes.push('No usable account source was found. Bootstrap accounts before accepting production traffic.');
  }
  if (summary.rapidApiPlanRps > summary.upstreamRps) {
    notes.push('RapidAPI plan RPS is higher than the account pool can source on cache misses.');
  }
  if (summary.estimatedCacheMissRpsAtTarget > summary.upstreamRps) {
    notes.push('The target workload needs a higher cache hit rate, more accounts, or a longer per-account interval risk tolerance.');
  }
  if (summary.estimatedColdMissBurstCapacity < summary.targetUsers) {
    notes.push('A simultaneous cold burst from every target user will exceed the current account acquire queue before all requests can be served.');
  }
  if (notes.length === 0) {
    notes.push('The target is comfortable under the stated cache and request-rate assumptions.');
  }
  return notes;
}

function positiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function positiveNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function boundedFraction(value, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(1, Math.max(0, parsed));
}

function round(value) {
  return Math.round(value * 100) / 100;
}
