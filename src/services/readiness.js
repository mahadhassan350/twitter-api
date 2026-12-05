import { accountHealthSummary, accountStats, loadPersistedAccounts } from './accountPool.js';
import { tokenStats } from './tokenPool.js';
import {
  operationStats,
  warmupXGraphQLProvider,
  xGraphQLReadiness
} from './xGraphqlProvider.js';
import { transactionHeaderStats } from '../browser/transactionHeaderPool.js';

let warmupStarted = false;
let warmupFinished = false;
let warmupError = null;
let warmupPromise = null;

export function startWarmup() {
  if (warmupPromise) return warmupPromise;

  warmupStarted = true;
  warmupPromise = runWarmup()
    .then(() => {
      warmupFinished = true;
      warmupError = null;
    })
    .catch((error) => {
      warmupFinished = true;
      warmupError = {
        code: error.code || error.name || 'warmup_failed',
        message: error.message
      };
    });
  return warmupPromise;
}

export async function readinessSnapshot() {
  const provider = process.env.UPSTREAM_PROVIDER || 'demo';
  const checks = [];

  if (provider === 'demo') {
    checks.push({ name: 'provider', ready: true, detail: 'demo' });
  } else if (provider === 'x_graphql') {
    const x = xGraphQLReadiness();
    const headers = await transactionHeaderStats();
    checks.push({ name: 'warmup', ready: warmupStarted && warmupFinished && !warmupError, error: warmupError });
    // `ready` stays keyed to the pool being non-empty on purpose: a fleet that
    // is merely resting on its budget must not fail the container healthcheck
    // and trigger a restart. The breakdown is what makes a decline visible.
    const health = accountHealthSummary();
    checks.push({
      name: 'accounts',
      ready: x.accounts > 0,
      count: x.accounts,
      usable: health.usable,
      resting: health.resting,
      cooling: health.cooling,
      suspected_dead: health.suspected_dead,
      // Capacity split: already-restricted accounts spend freely, healthy ones
      // are held inside X's ceilings.
      standard: health.standard,
      protected: health.protected
    });
    checks.push({
      name: 'operations',
      ready: x.loaded_mapped_operations > 0,
      loaded: x.loaded_mapped_operations,
      total_mapped: x.mapped_operations,
      missing: x.missing_mapped_operations
    });
    if (process.env.X_TRANSACTION_HEADER_REFRESH_ENABLED === 'true') {
      checks.push({
        name: 'transaction_headers',
        ready: headers.every((item) => item.localGenerator?.enabled || item.queued > 0 || item.refillInFlight),
        queues: headers
      });
    }
  } else {
    const tokens = tokenStats();
    checks.push({ name: 'provider', ready: true, detail: provider });
    checks.push({ name: 'tokens', ready: tokens.length > 0, count: tokens.length });
  }

  const ready = checks.every((check) => check.ready);
  return {
    status: ready ? 'ready' : 'not_ready',
    provider,
    checks,
    accounts: accountStats().length,
    operations: operationStats().length
  };
}

async function runWarmup() {
  if ((process.env.UPSTREAM_PROVIDER || 'demo') === 'x_graphql') {
    await warmupXGraphQLProvider();
    return;
  }

  await loadPersistedAccounts();
}
