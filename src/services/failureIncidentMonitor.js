import { randomUUID } from 'node:crypto';

import { getCache, setCache } from './cache.js';
import { incrementMetric } from './metrics.js';

const STATE_KEY = 'monitor:customer-consecutive-5xx:v1';
const STATE_TTL_SECONDS = 7 * 24 * 60 * 60;
const DEFAULT_THRESHOLD = 10;

let updateQueue = Promise.resolve();

export function observeCustomerResponse({ route, status, code }) {
  const operation = updateQueue.then(() => updateState({ route, status, code }));
  updateQueue = operation.catch(() => undefined);
  return operation;
}

export async function failureIncidentSnapshot() {
  await updateQueue;
  const state = normaliseState(await getCache(STATE_KEY));
  return publicSnapshot(state);
}

export async function resetFailureIncidentMonitorForTests() {
  updateQueue = Promise.resolve();
  await setCache(STATE_KEY, emptyState(), 1);
}

async function updateState({ route, status, code }) {
  const numericStatus = Number(status);
  const state = normaliseState(await getCache(STATE_KEY));
  if (!Number.isInteger(numericStatus)) return publicSnapshot(state);

  const safeRoute = sanitiseRoute(route);
  const now = new Date().toISOString();

  if (numericStatus >= 500 && numericStatus <= 599) {
    recordFailure(state.global, { now, status: numericStatus, code, route: null, scope: 'global' });
    if (!state.routes[safeRoute]) state.routes[safeRoute] = emptyScope();
    recordFailure(state.routes[safeRoute], { now, status: numericStatus, code, route: safeRoute, scope: 'route' });
  } else if (numericStatus >= 200 && numericStatus <= 399) {
    recordRecovery(state.global, now, 'global', null);
    if (state.routes[safeRoute]) recordRecovery(state.routes[safeRoute], now, 'route', safeRoute);
  } else {
    return publicSnapshot(state);
  }

  state.updated_at = now;
  await setCache(STATE_KEY, state, STATE_TTL_SECONDS);
  return publicSnapshot(state);
}

function recordFailure(target, { now, status, code, route, scope }) {
  if (target.count === 0) target.started_at = now;
  target.count += 1;
  target.last_failure_at = now;
  target.last_status = status;
  target.last_code = sanitiseCode(code);

  const threshold = configuredThreshold();
  if (target.count >= threshold && !target.incident) {
    target.incident = {
      id: randomUUID(), scope, route, count: target.count, threshold,
      started_at: target.started_at, triggered_at: now, last_failure_at: now,
      last_status: status, last_code: target.last_code
    };
    incrementMetric('consecutive_5xx_incidents_total', { scope, route: route || 'all' });
  } else if (target.incident) {
    Object.assign(target.incident, {
      count: target.count, last_failure_at: now, last_status: status, last_code: target.last_code
    });
  }
}

function recordRecovery(target, now, scope, route) {
  if (target.count === 0 && !target.incident) return;
  if (target.incident) {
    target.last_recovery = {
      incident_id: target.incident.id, scope, route, recovered_at: now, final_count: target.count
    };
    incrementMetric('consecutive_5xx_recoveries_total', { scope, route: route || 'all' });
  }
  Object.assign(target, {
    count: 0, started_at: null, last_failure_at: null,
    last_status: null, last_code: null, incident: null
  });
}

function publicSnapshot(state) {
  const active = [];
  if (state.global.incident) active.push({ ...state.global.incident });
  for (const value of Object.values(state.routes)) {
    if (value.incident) active.push({ ...value.incident });
  }
  return {
    threshold: configuredThreshold(),
    updated_at: state.updated_at,
    global_consecutive_5xx: state.global.count,
    active_incidents: active,
    recent_recoveries: [state.global.last_recovery, ...Object.values(state.routes).map((value) => value.last_recovery)]
      .filter(Boolean).sort((a, b) => b.recovered_at.localeCompare(a.recovered_at)).slice(0, 20)
  };
}

function normaliseState(value) {
  if (!value || typeof value !== 'object') return emptyState();
  return {
    version: 1,
    updated_at: value.updated_at || null,
    global: normaliseScope(value.global),
    routes: Object.fromEntries(Object.entries(value.routes || {}).map(([key, scope]) => [key, normaliseScope(scope)]))
  };
}

function normaliseScope(value) {
  return { ...emptyScope(), ...(value && typeof value === 'object' ? value : {}) };
}

function emptyState() {
  return { version: 1, updated_at: null, global: emptyScope(), routes: {} };
}

function emptyScope() {
  return { count: 0, started_at: null, last_failure_at: null, last_status: null, last_code: null, incident: null, last_recovery: null };
}

function configuredThreshold() {
  const parsed = Number.parseInt(process.env.FAILURE_ALERT_THRESHOLD || '', 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_THRESHOLD;
}

function sanitiseRoute(value) {
  const route = String(value || '/unknown').split('?')[0];
  return route.startsWith('/') && route.length <= 160 ? route : '/unknown';
}

function sanitiseCode(value) {
  const code = String(value || 'server_error');
  return /^[a-zA-Z0-9_.-]{1,80}$/.test(code) ? code : 'server_error';
}
