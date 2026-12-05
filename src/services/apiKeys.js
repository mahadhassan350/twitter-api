import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { getCache, incrementCache } from './cache.js';
import {
  consumeMonthlyQuota,
  findApiKeyRecord,
  usageSnapshot
} from './customerStore.js';
import { incrementMetric } from './metrics.js';
import { getPlan } from './plans.js';

export function hashApiKey(apiKey, salt = process.env.API_KEY_HASH_SALT || '') {
  return createHash('sha256').update(`${salt}:${apiKey}`).digest('hex');
}

export function generateApiKey(prefix = 'sda') {
  return `${prefix}_${randomBytes(24).toString('base64url')}`;
}

export function loadApiKeyRecords() {
  const raw = process.env.API_KEYS || '';
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map(parseApiKeyRecord);
}

export async function authenticateRequest(req, reply) {
  if (process.env.API_AUTH_ENABLED !== 'true') {
    req.customer = { id: 'anonymous', plan: 'internal' };
    return;
  }

  const provided = req.headers['x-api-key'] || bearerFromAuthHeader(req.headers.authorization);
  const matched = await matchApiKey(provided);

  if (!matched) {
    incrementMetric('auth_failure_total');
    return reply.code(401).send({
      error: {
        code: 'unauthorized',
        message: 'Missing or invalid API key.'
      }
    });
  }

  const burst = await consumeBurst(matched);
  if (!burst.allowed) {
    incrementMetric('burst_rejected_total', { customer: matched.id });
    return reply.code(429).send({
      error: {
        code: 'rate_limited',
        message: 'API key burst rate exceeded.',
        limit: burst.limit,
        remaining: 0,
        reset_at: burst.resetAt
      }
    });
  }

  const quota = await consumeQuota(matched);
  if (!quota.allowed) {
    incrementMetric('quota_rejected_total', { customer: matched.id });
    return reply.code(429).send({
      error: {
        code: 'quota_exceeded',
        message: 'API key quota exceeded.',
        limit: quota.limit,
        remaining: 0,
        reset_at: quota.resetAt
      }
    });
  }

  req.customer = {
    id: matched.id,
    api_key_id: matched.apiKeyId,
    plan: matched.plan,
    quota: {
      used: quota.used,
      limit: quota.limit,
      remaining: quota.remaining,
      reset_at: quota.resetAt
    },
    burst: {
      limit: burst.limit,
      remaining: burst.remaining,
      reset_at: burst.resetAt
    }
  };

  reply.header('x-customer-id', matched.id);
  reply.header('x-plan', matched.plan);
  reply.header('x-ratelimit-limit', quota.limit);
  reply.header('x-ratelimit-remaining', quota.remaining);
  reply.header('x-ratelimit-reset', quota.resetAt);
}

export function apiKeyStats() {
  return loadApiKeyRecords().map(({ secret, hash, ...safe }) => ({
    ...safe,
    key_hash_preview: (hash || hashApiKey(secret)).slice(0, 10)
  }));
}

export async function customerUsage(customerId) {
  const storedUsage = await usageSnapshot(customerId);
  if (storedUsage) return storedUsage;

  const record = loadApiKeyRecords().find((item) => item.id === customerId);
  if (!record) return null;

  const window = quotaWindow(record);
  const used = await getCache(window.cacheKey) || 0;
  return {
    customer: record.id,
    plan: record.plan,
    quota: {
      used,
      limit: record.limit,
      remaining: Math.max(0, record.limit - used),
      reset_at: window.resetAt
    },
    burst_per_second: record.burstPerSecond
  };
}

function parseApiKeyRecord(record) {
  const parts = record.split(':');
  const plan = parts[2] || 'basic';
  const planConfig = getPlan(plan);
  return {
    id: parts[0],
    secret: parts[1]?.startsWith('sha256=') ? undefined : parts[1],
    hash: parts[1]?.startsWith('sha256=') ? parts[1].slice('sha256='.length) : undefined,
    plan,
    limit: Number(parts[3] || planConfig.monthlyQuota || process.env.DEFAULT_API_KEY_MONTHLY_QUOTA || 10000),
    windowSeconds: Number(parts[4] || process.env.DEFAULT_API_KEY_QUOTA_WINDOW_SECONDS || 30 * 24 * 60 * 60),
    burstPerSecond: Number(parts[5] || planConfig.burstPerSecond || process.env.DEFAULT_API_KEY_BURST_PER_SECOND || 2)
  };
}

async function matchApiKey(provided) {
  if (!provided) return null;
  const stored = await findApiKeyRecord(provided);
  if (stored) return stored;

  const providedHash = hashApiKey(provided);

  return loadApiKeyRecords().find((record) => {
    const expected = record.hash || hashApiKey(record.secret);
    return safeEqual(providedHash, expected);
  }) || null;
}

async function consumeQuota(record) {
  const storedQuota = await consumeMonthlyQuota(record);
  if (storedQuota) return storedQuota;

  const window = quotaWindow(record);
  const next = await incrementCache(window.cacheKey, record.windowSeconds + 60);

  if (next > record.limit) {
    return { allowed: false, used: next, limit: record.limit, remaining: 0, resetAt: window.resetAt };
  }

  return {
    allowed: true,
    used: next,
    limit: record.limit,
    remaining: Math.max(0, record.limit - next),
    resetAt: window.resetAt
  };
}

async function consumeBurst(record) {
  const now = Date.now();
  const secondStart = Math.floor(now / 1000) * 1000;
  const resetAt = new Date(secondStart + 1000).toISOString();
  const limit = record.burstPerSecond;
  const next = await incrementCache(`burst:${record.id}:${secondStart}`, 3);

  if (next > limit) {
    return { allowed: false, limit, remaining: 0, resetAt };
  }

  return {
    allowed: true,
    limit,
    remaining: Math.max(0, limit - next),
    resetAt
  };
}

function quotaWindow(record) {
  const now = Date.now();
  const windowMs = record.windowSeconds * 1000;
  const windowStart = Math.floor(now / windowMs) * windowMs;
  return {
    cacheKey: `quota:${record.id}:${windowStart}`,
    resetAt: new Date(windowStart + windowMs).toISOString()
  };
}

function bearerFromAuthHeader(header) {
  if (!header) return null;
  const match = String(header).match(/^Bearer\s+(.+)$/i);
  return match?.[1] || null;
}

function safeEqual(left, right) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  if (leftBuffer.length !== rightBuffer.length) return false;
  return timingSafeEqual(leftBuffer, rightBuffer);
}
