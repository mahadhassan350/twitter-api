import fp from 'fastify-plugin';
import { createHash, timingSafeEqual } from 'node:crypto';

import { authenticateRequest } from '../../services/apiKeys.js';
import { incrementCache } from '../../services/cache.js';
import { recordUsageEvent } from '../../services/customerStore.js';
import { incrementMetric, observeLatency } from '../../services/metrics.js';
import { getPlan } from '../../services/plans.js';
import { searchRoutePaths } from '../../services/searchDiagnostics.js';
import { eligibleAccountCount, operationLimitPerAccount, operationWindowMs } from '../../services/accountPool.js';
import { observeCustomerResponse } from '../../services/failureIncidentMonitor.js';

async function businessControls(fastify) {
  fastify.addHook('onRequest', async (req, reply) => {
    req.startedAt = Date.now();
    if (searchRoutePaths.has(req.url.split('?')[0])) req.searchStartedAt = performance.now();
    if (isPublicPath(req.url)) return;

    if (rapidApiModeEnabled()) {
      const denied = authenticateRapidApiRequest(req, reply);
      if (denied) return denied;
      return enforceRapidApiAdmission(req, reply);
    }

    return authenticateRequest(req, reply);
  });

  fastify.addHook('onResponse', async (req, reply) => {
    const route = req.routeOptions?.url || req.url.split('?')[0];
    const labels = {
      route,
      status: reply.statusCode,
      customer: req.customer?.id || 'anonymous'
    };

    incrementMetric('http_requests_total', labels);
    observeLatency('http_request_duration_ms', labels, Date.now() - (req.startedAt || Date.now()));
    if (req.searchStartedAt !== undefined) {
      incrementMetric('search_requests_total', { route, status: reply.statusCode });
      observeLatency('search_request_duration_ms', { route, status: reply.statusCode },
        performance.now() - req.searchStartedAt);
    }
    if (req.customer?.source !== 'rapidapi' || process.env.RAPIDAPI_RECORD_USAGE_EVENTS === 'true') {
      await recordUsageEvent({
        customerId: req.customer?.id,
        apiKeyId: req.customer?.api_key_id,
        route,
        status: reply.statusCode,
        bytes: Number(reply.getHeader('content-length') || 0),
        cache: req.cacheState
      });
    }
    if (req.customer?.source === 'rapidapi' && !isPublicPath(req.url)) {
      await observeCustomerResponse({
        route,
        status: reply.statusCode,
        code: req.failureCode
      });
    }
  });

  fastify.addHook('onError', async (req, reply, error) => {
    req.failureCode = error.code || error.name || 'server_error';
    incrementMetric('http_errors_total', {
      route: req.routeOptions?.url || req.url.split('?')[0],
      status: error.statusCode >= 400 ? error.statusCode : 500,
      code: error.code || error.name
    });
  });
}

function isPublicPath(url) {
  const path = url.split('?')[0];
  if (path.startsWith('/admin/')) return true;
  if (path === '/dashboard' || path.startsWith('/dashboard/')) return true;
  return ['/health', '/readiness', '/endpoint-readiness', '/metrics', '/plans', '/capabilities'].includes(path);
}

function rapidApiModeEnabled() {
  return process.env.RAPIDAPI_MODE === 'true';
}

function authenticateRapidApiRequest(req, reply) {
  const expected = process.env.RAPIDAPI_PROXY_SECRET;
  if (!expected) {
    return reply.code(500).send({
      error: {
        code: 'rapidapi_proxy_secret_unconfigured',
        message: 'RAPIDAPI_PROXY_SECRET is required when RAPIDAPI_MODE=true.'
      }
    });
  }

  const provided = req.headers['x-rapidapi-proxy-secret'];
  if (!provided || !safeSecretEqual(String(provided), expected)) {
    return reply.code(403).send({
      error: {
        code: 'invalid_rapidapi_proxy_secret',
        message: 'Request did not come through the configured RapidAPI proxy.'
      }
    });
  }

  const rapidApiUser = String(req.headers['x-rapidapi-user'] || '').trim();
  if (!rapidApiUser) {
    return reply.code(403).send({
      error: {
        code: 'rapidapi_user_missing',
        message: 'RapidAPI did not provide the customer identity header.'
      }
    });
  }

  const subscription = String(req.headers['x-rapidapi-subscription'] || 'BASIC').toUpperCase();
  const plan = rapidApiPlan(subscription);
  req.customer = {
    id: `rapidapi:${rapidApiUser}`,
    plan,
    source: 'rapidapi',
    rapidapi_user: rapidApiUser,
    rapidapi_subscription: subscription,
    quota: null,
    burst: null
  };

  reply.header('x-customer-id', req.customer.id);
  reply.header('x-plan', req.customer.plan);
}

function rapidApiPlan(subscription) {
  const configured = parsePlanMap(process.env.RAPIDAPI_PLAN_MAP_JSON);
  const defaults = {
    BASIC: 'basic',
    PRO: 'rapidapi_pro_500k',
    ULTRA: 'rapidapi_ultra_1500k',
    MEGA: 'rapidapi_mega_3800k',
    CUSTOM: process.env.RAPIDAPI_CUSTOM_PLAN_ID || 'rapidapi_500k'
  };
  return configured[subscription] || defaults[subscription] || 'basic';
}

async function enforceRapidApiAdmission(req, reply) {
  const plan = getPlan(req.customer.plan);
  const customLimits = req.customer.rapidapi_subscription === 'CUSTOM'
    ? parsePlanMap(process.env.RAPIDAPI_CUSTOM_RATE_LIMITS_JSON)
    : {};
  const username = req.customer.rapidapi_user.toLowerCase();
  // A named override also covers private subscribers whose gateway label maps to Basic.
  const userLimits = parsePlanMap(process.env.RAPIDAPI_USER_RATE_LIMITS_JSON);
  const customLimit = Object.hasOwn(userLimits, username) ? userLimits[username]
    : Object.hasOwn(customLimits, username) ? customLimits[username] : undefined;
  const hasCustomLimit = Number.isSafeInteger(customLimit) && customLimit > 0;
  const planLimit = hasCustomLimit ? customLimit : positiveInteger(plan.providerRateLimitRequests, plan.burstPerSecond || 1);
  const planWindowMs = hasCustomLimit ? 1000 : positiveInteger(plan.providerRateLimitWindowMs, 1000);
  const customerHash = createHash('sha256').update(req.customer.id).digest('hex').slice(0, 24);
  const planResult = await consumeFixedWindow(
    `admission:rapidapi:${customerHash}:${req.customer.plan}`,
    planLimit,
    planWindowMs
  );

  req.customer.burst = {
    limit: planLimit,
    remaining: planResult.remaining,
    window_ms: planWindowMs,
    reset_at: new Date(planResult.resetAt).toISOString()
  };
  reply.header('x-provider-ratelimit-limit', planLimit);
  reply.header('x-provider-ratelimit-remaining', planResult.remaining);
  reply.header('x-provider-ratelimit-reset', Math.ceil(planResult.resetAt / 1000));

  if (!planResult.allowed) {
    incrementMetric('rapidapi_plan_rate_rejected_total', { plan: req.customer.plan });
    return sendRateLimit(reply, {
      code: 'plan_rate_limited',
      message: `This plan allows ${formatRate(planLimit, planWindowMs)}. Retry after the indicated delay.`,
      limit: planLimit,
      windowMs: planWindowMs,
      resetAt: planResult.resetAt
    });
  }

  const route = req.url.split('?')[0];
  const capacity = capacityRule(route);
  if (!capacity) return;

  // Search can be reserved for named subscribers. While one of them has
  // searched within the active window, every other subscriber's search is
  // turned away before it touches the shared capacity, so the priority user
  // gets all of it. Other endpoints are unaffected.
  if (capacity.group === 'search') {
    const reserved = searchReservation(req.customer.rapidapi_user);
    if (reserved) {
      incrementMetric('search_priority_reserved_total', {});
      return sendRateLimit(reply, {
        code: 'search_reserved',
        message: 'Search is temporarily reserved for another subscriber. Retry after the indicated delay.',
        limit: capacity.limit,
        windowMs: capacity.windowMs,
        resetAt: reserved
      });
    }
  }

  const capacityResult = await consumeFixedWindow(
    `admission:capacity:${capacity.group}`,
    capacity.limit,
    capacity.windowMs
  );
  if (!capacityResult.allowed) {
    incrementMetric('upstream_capacity_rate_rejected_total', { group: capacity.group });
    return sendRateLimit(reply, {
      code: 'upstream_capacity_rate_limited',
      message: 'This operation is temporarily at its safe upstream capacity. Retry after the indicated delay.',
      limit: capacity.limit,
      windowMs: capacity.windowMs,
      resetAt: capacityResult.resetAt
    });
  }
}

async function consumeFixedWindow(prefix, limit, windowMs) {
  const now = Date.now();
  const bucket = Math.floor(now / windowMs);
  const resetAt = (bucket + 1) * windowMs;
  const ttlSeconds = Math.max(1, Math.ceil((resetAt - now) / 1000) + 1);
  const count = await incrementCache(`${prefix}:${bucket}`, ttlSeconds);
  return {
    allowed: count <= limit,
    remaining: Math.max(0, limit - count),
    resetAt
  };
}

// The search cap is never allowed to promise more than the accounts able to
// serve search can deliver within their per-account limit. It used to be a
// fixed number: with 240 set for six accounts, losing four would have left two
// accounts expected to carry 120 each, more than twice what X allows, and
// nothing would have changed it. Now an account dropping out of search lowers
// the cap with it.
export function capacityRule(route) {
  const rule = baseCapacityRule(route);
  if (!rule || rule.group !== 'search') return rule;
  const perAccount = operationLimitPerAccount('SearchTimeline');
  const healthy = eligibleAccountCount('SearchTimeline');
  if (perAccount <= 0 || healthy <= 0) return rule;
  const deliverable = Math.floor(perAccount * healthy * (rule.windowMs / operationWindowMs()));
  return { ...rule, limit: Math.max(1, Math.min(rule.limit, deliverable)) };
}

function baseCapacityRule(route) {
  const configured = parseCapacityRules(process.env.RAPIDAPI_ROUTE_CAPACITY_JSON);
  if (configured[route]) return configured[route];
  if (searchRoutePaths.has(route)) {
    // Sized from X's measured ceiling rather than guessed: SearchTimeline allows
    // 50 per 15 minutes per account, and only the search-capable accounts can
    // serve it (11 on this fleet), so the upstream ceiling is ~550 per window.
    // 500 is the owner's chosen setting: ~91% of that ceiling, trading
    // behavioural headroom for throughput. At this level accounts will meet X's
    // own 429s during bursts, so the pool's cooldowns become the real limiter.
    return {
      group: 'search',
      limit: positiveInteger(process.env.RAPIDAPI_SEARCH_SAFE_LIMIT, 500),
      windowMs: positiveInteger(process.env.RAPIDAPI_SEARCH_SAFE_WINDOW_MS, 15 * 60 * 1000)
    };
  }
  if (route === '/user/timeline' || route === '/user/tweets') {
    return { group: 'user-timeline', limit: 60, windowMs: 60000 };
  }
  // Every other upstream route had no ceiling of its own: only the per-customer
  // limit applied, so several customers together could drive far more traffic
  // through the account fleet than any one of them was allowed. This backstop
  // is deliberately well above normal use — it exists to stop a runaway, not to
  // shape ordinary traffic. Set RAPIDAPI_DEFAULT_ROUTE_CAPACITY to 0 to remove
  // it, or give the route an explicit rule in RAPIDAPI_ROUTE_CAPACITY_JSON.
  const fallbackLimit = Number(process.env.RAPIDAPI_DEFAULT_ROUTE_CAPACITY ?? 600);
  if (!Number.isFinite(fallbackLimit) || fallbackLimit <= 0) return null;
  return {
    group: `route:${route}`,
    limit: fallbackLimit,
    windowMs: positiveInteger(process.env.RAPIDAPI_DEFAULT_ROUTE_CAPACITY_WINDOW_MS, 60000)
  };
}

// RapidAPI sends the username as UTF-8 but header values arrive as latin1, so
// "AndrejRybár" is read as "AndrejRybÃ¡r". Undo that, then compare without
// accents or case, so the setting matches however the name is written.
export function normalizeRapidApiUser(value) {
  let text = String(value || '').trim();
  const decoded = Buffer.from(text, 'latin1').toString('utf8');
  if (!decoded.includes('\uFFFD')) text = decoded;
  return text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

let prioritySearchActiveUntil = 0;

function prioritySearchUsers() {
  return new Set(String(process.env.RAPIDAPI_PRIORITY_SEARCH_USERS || '')
    .split(',').map(normalizeRapidApiUser).filter(Boolean));
}

// Returns the time other subscribers may search again, or 0 if this request
// may go ahead. A priority subscriber's own search keeps the reservation open.
export function searchReservation(rapidApiUser, now = Date.now()) {
  const priority = prioritySearchUsers();
  if (!priority.size) return 0;
  if (priority.has(normalizeRapidApiUser(rapidApiUser))) {
    const activeMs = positiveInteger(process.env.RAPIDAPI_PRIORITY_ACTIVE_MS, 5 * 60 * 1000);
    prioritySearchActiveUntil = now + activeMs;
    return 0;
  }
  // Exclusive: search belongs to the priority subscribers outright, whether or
  // not one of them is searching at this moment, and a restart cannot reopen it.
  // Meant for while the fleet can only serve one heavy subscriber; turn off with
  // RAPIDAPI_PRIORITY_SEARCH_EXCLUSIVE=false once more accounts can search.
  // Turned-away callers are told to come back in an hour, so clients back off.
  if (process.env.RAPIDAPI_PRIORITY_SEARCH_EXCLUSIVE === 'true') {
    return now + positiveInteger(process.env.RAPIDAPI_PRIORITY_EXCLUSIVE_RETRY_MS, 60 * 60 * 1000);
  }
  return prioritySearchActiveUntil > now ? prioritySearchActiveUntil : 0;
}

export function resetSearchReservationForTests() {
  prioritySearchActiveUntil = 0;
}

function parseCapacityRules(value) {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    const rules = {};
    for (const [route, rule] of Object.entries(parsed || {})) {
      const limit = positiveInteger(rule?.limit, 0);
      const windowMs = positiveInteger(rule?.windowMs, 0);
      if (limit > 0 && windowMs > 0) {
        rules[route] = { group: String(rule.group || route), limit, windowMs };
      }
    }
    return rules;
  } catch {
    return {};
  }
}

function sendRateLimit(reply, { code, message, limit, windowMs, resetAt }) {
  const retryAfterMs = Math.max(1, resetAt - Date.now());
  reply.header('retry-after', Math.max(1, Math.ceil(retryAfterMs / 1000)));
  return reply.code(429).send({
    error: {
      code,
      message,
      retry_after_ms: retryAfterMs,
      limit,
      window_ms: windowMs,
      reset_at: new Date(resetAt).toISOString()
    }
  });
}

function formatRate(limit, windowMs) {
  if (windowMs === 1000) return `${limit} request${limit === 1 ? '' : 's'} per second`;
  if (windowMs === 60000) return `${limit} requests per minute`;
  return `${limit} requests per ${windowMs} ms`;
}

function positiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parsePlanMap(value) {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function safeSecretEqual(provided, expected) {
  const left = Buffer.from(provided);
  const right = Buffer.from(String(expected));
  return left.length === right.length && timingSafeEqual(left, right);
}

export default fp(businessControls, { name: 'business-controls' });
