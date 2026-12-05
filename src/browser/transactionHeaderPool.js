import puppeteer from 'puppeteer';
import { readFileSync } from 'node:fs';
import { ClientTransaction, fetchXDocument } from '@lami/x-client-transaction-id';

import {
  invalidatePage, pageFor, resetBrowserSessionsForTests, transactionIdFor
} from '../services/accountBrowserSession.js';
import { cacheListLength, popCacheList, pushCacheList } from '../services/cache.js';
import { acquireAccount, loadPersistedAccounts } from '../services/accountPool.js';

const targetHints = new Map();
const refillInFlight = new Map();
const browserCaptureStats = new Map();
const browserPagePools = new Map();
const operationConsumptionStats = new Map();
const captureWaiters = [];
let activeCaptures = 0;
let browserCursor = 0;
let prefetchTimer = null;
let localGeneratorPromise = null;
let localGeneratorCreatedAt = 0;
const localGeneratorStats = { successes: 0, failures: 0, lastGeneratedAt: null, lastError: null };

export function needsFreshTransactionHeaders(operationName) {
  return process.env.X_TRANSACTION_HEADER_REFRESH_ENABLED === 'true'
    && protectedOperations().has(operationName);
}

// With an account, the next transaction ID comes from a reload of that
// account's own page, as a person reloads a page that stopped working.
export function invalidateLocalTransactionGenerator(account) {
  if (account) {
    invalidatePage(account);
    return;
  }
  localGeneratorPromise = null;
  localGeneratorCreatedAt = 0;
}

// Each account's transaction IDs come from the page that account loaded, as in
// its own browser. Without an account (callers that have not chosen one yet)
// the shared generator is used.
export async function freshTransactionHeaders(operationName, targetUrl, requestPath, account, method = 'GET') {
  rememberTarget(operationName, targetUrl);

  if (localGeneratorEnabled() && requestPath) {
    try {
      const transactionId = account
        ? await transactionIdFor(account, method, requestPath)
        : await (await localTransactionGenerator()).generateTransactionId(method, requestPath);
      localGeneratorStats.successes += 1;
      localGeneratorStats.lastGeneratedAt = new Date().toISOString();
      localGeneratorStats.lastError = null;
      return { 'x-client-transaction-id': transactionId, _source: 'local_generator' };
    } catch (error) {
      localGeneratorStats.failures += 1;
      localGeneratorStats.lastError = error.message;
      invalidateLocalTransactionGenerator(account);
    }
  }

  const queued = await takeQueuedTransactionHeaders(operationName);
  if (queued) {
    recordHeaderConsumed(operationName);
    refillOperationQueue(operationName).catch(() => {});
    return queued;
  }

  if (process.env.X_TRANSACTION_HEADER_REQUIRE_PREFETCH === 'true') {
    refillOperationQueue(operationName).catch(() => {});
    const error = new Error(`Fresh transaction headers are temporarily unavailable for ${operationName}.`);
    error.code = 'transaction_header_unavailable';
    error.statusCode = 503;
    throw error;
  }

  try {
    const headers = await captureWithLimit(operationName, targetUrl);
    refillOperationQueue(operationName).catch(() => {});
    return headers;
  } catch (cause) {
    const error = new Error(`Fresh transaction headers are temporarily unavailable for ${operationName}.`, { cause });
    error.code = 'transaction_header_unavailable';
    error.statusCode = 503;
    throw error;
  }
}

export function registerTransactionHeaderPrefetch() {
  if (prefetchTimer || process.env.X_TRANSACTION_HEADER_REFRESH_ENABLED !== 'true') return;
  if (process.env.X_TRANSACTION_HEADER_PREFETCH_ENABLED === 'false') return;

  const intervalMs = Number(process.env.X_TRANSACTION_HEADER_PREFETCH_INTERVAL_MS || 10000);
  prefetchTimer = setInterval(() => {
    refillAllOperationQueues().catch(() => {});
  }, intervalMs);
  prefetchTimer.unref?.();
  refillAllOperationQueues().catch(() => {});
}

export async function transactionHeaderStats() {
  const stats = [];
  for (const operationName of protectedOperations()) {
    stats.push({
      operationName,
      queued: await cacheListLength(queueKey(operationName)),
      target: targetForOperation(operationName),
      refillInFlight: refillInFlight.has(operationName),
      lowWatermark: queueLowWatermark(),
      highWatermark: queueHighWatermark(operationName),
      consumptionRatePerSecond: roundRate(consumptionRate(operationName)),
      localGenerator: { enabled: localGeneratorEnabled(), ...localGeneratorStats },
      browserFleet: Array.from(browserCaptureStats.entries()).map(([browserURL, value]) => ({
        browserURL,
        ...value
      }))
    });
  }
  return stats;
}

export async function enqueueTransactionHeaders(operationName, headers, ttlSeconds = headerTtlSeconds()) {
  if (!headers?.['x-client-transaction-id']) return false;
  await pushCacheList(queueKey(operationName), headers, ttlSeconds, queueMaxSize());
  return true;
}

export async function takeQueuedTransactionHeaders(operationName) {
  return popCacheList(queueKey(operationName));
}

export function resetTransactionHeaderPoolForTests() {
  targetHints.clear();
  refillInFlight.clear();
  browserCaptureStats.clear();
  operationConsumptionStats.clear();
  for (const pool of browserPagePools.values()) {
    pool.browser?.disconnect().catch(() => {});
  }
  browserPagePools.clear();
  captureWaiters.splice(0, captureWaiters.length);
  activeCaptures = 0;
  if (prefetchTimer) clearInterval(prefetchTimer);
  prefetchTimer = null;
  browserCursor = 0;
  invalidateLocalTransactionGenerator();
  resetBrowserSessionsForTests();
  Object.assign(localGeneratorStats, { successes: 0, failures: 0, lastGeneratedAt: null, lastError: null });
}

async function localTransactionGenerator() {
  const maxAgeMs = Number(process.env.X_TRANSACTION_HEADER_GENERATOR_REFRESH_MS || 600_000);
  if (localGeneratorPromise && Date.now() - localGeneratorCreatedAt < maxAgeMs) {
    return localGeneratorPromise;
  }
  localGeneratorCreatedAt = Date.now();
  localGeneratorPromise = sharedTransactionGenerator();
  return localGeneratorPromise;
}

async function sharedTransactionGenerator() {
  // X's logged-out shell no longer contains the ondemand script required by
  // the transaction generator, so an account's signed-in page is used.
  if ((await loadPersistedAccounts()) === 0) return ClientTransaction.create(await fetchXDocument());

  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const account = await acquireAccount({ operationName: 'XDocument' });
    try {
      return (await pageFor(account)).generator;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

function localGeneratorEnabled() {
  return process.env.X_TRANSACTION_HEADER_GENERATOR_ENABLED !== 'false';
}

async function refillAllOperationQueues() {
  // The local generator supplies these headers on demand. Browser prefetch
  // becomes a fallback only after generation fails.
  if (localGeneratorEnabled() && localGeneratorStats.lastError === null) return;
  await Promise.all(Array.from(protectedOperations()).map((operationName) => refillOperationQueue(operationName)));
}

async function refillOperationQueue(operationName) {
  if (refillInFlight.has(operationName)) return refillInFlight.get(operationName);

  const promise = doRefillOperationQueue(operationName).finally(() => {
    refillInFlight.delete(operationName);
  });
  refillInFlight.set(operationName, promise);
  return promise;
}

async function doRefillOperationQueue(operationName) {
  const current = await cacheListLength(queueKey(operationName));
  const targetSize = queueHighWatermark(operationName);
  const missing = Math.max(0, targetSize - current);
  if (missing === 0) return;

  const targetUrl = targetForOperation(operationName);
  if (!targetUrl) return;

  const concurrency = Math.max(1, Number(
    process.env.X_TRANSACTION_HEADER_PREFETCH_CONCURRENCY
      || configuredBrowserURLs().length * pagesPerBrowser()
  ));
  let next = 0;
  let attempts = 0;
  const maxAttempts = Math.max(missing, Math.ceil(missing * Number(process.env.X_TRANSACTION_HEADER_REFILL_ATTEMPT_FACTOR || 1.5)));
  const workers = Array.from({ length: Math.min(concurrency, missing) }, async () => {
    while (next < missing && attempts < maxAttempts) {
      next += 1;
      attempts += 1;
      try {
        const headers = await captureWithLimit(operationName, targetUrl);
        await enqueueTransactionHeaders(operationName, headers);
      } catch {
        await sleep(Number(process.env.X_TRANSACTION_HEADER_RETRY_DELAY_MS || 100));
      }
    }
  });
  await Promise.all(workers);
}

async function captureWithLimit(operationName, targetUrl) {
  await acquireCaptureSlot();
  try {
    return await captureTransactionHeaders(operationName, targetUrl);
  } finally {
    releaseCaptureSlot();
  }
}

async function acquireCaptureSlot() {
  const limit = Math.max(1, Number(process.env.X_TRANSACTION_HEADER_CAPTURE_CONCURRENCY || 2));
  if (activeCaptures < limit) {
    activeCaptures += 1;
    return;
  }

  const maxPending = Math.max(0, Number(process.env.X_TRANSACTION_HEADER_MAX_PENDING_CAPTURES || 50));
  if (captureWaiters.length >= maxPending) {
    const error = new Error('Transaction header capture queue is full.');
    error.code = 'transaction_header_pool_exhausted';
    error.statusCode = 503;
    throw error;
  }

  await new Promise((resolve) => captureWaiters.push(resolve));
}

function releaseCaptureSlot() {
  const next = captureWaiters.shift();
  if (next) {
    next();
    return;
  }
  activeCaptures = Math.max(0, activeCaptures - 1);
}

async function captureTransactionHeaders(operationName, targetUrl) {
  const browserURL = nextBrowserURL();
  let pageRecord;
  const timeoutMs = Number(process.env.X_TRANSACTION_HEADER_TIMEOUT_MS || 15000);

  try {
    pageRecord = await acquireWarmPage(browserURL);
    pageRecord.capture = { operationName, headers: null };

    await pageRecord.page.goto(withCaptureNonce(targetUrl), {
      waitUntil: 'domcontentloaded',
      timeout: Number(process.env.BROWSER_NAVIGATION_TIMEOUT_MS || 30000)
    }).catch(() => {});

    const deadline = Date.now() + timeoutMs;
    while (!pageRecord.capture.headers && Date.now() < deadline) {
      await sleep(25);
    }

    const capturedHeaders = pageRecord.capture.headers;
    if (!capturedHeaders?.['x-client-transaction-id']) {
      throw new Error(`No fresh transaction headers captured for ${operationName}`);
    }

    recordBrowserCapture(browserURL, true);
    return capturedHeaders;
  } catch (error) {
    recordBrowserCapture(browserURL, false);
    throw error;
  } finally {
    if (pageRecord) {
      pageRecord.capture = null;
      releaseWarmPage(browserURL, pageRecord);
    }
  }
}

async function acquireWarmPage(browserURL) {
  let pool = browserPagePools.get(browserURL);
  if (!pool) {
    pool = { browser: null, browserPromise: null, idle: [], total: 0, waiters: [] };
    browserPagePools.set(browserURL, pool);
  }

  if (pool.idle.length > 0) return pool.idle.pop();
  if (pool.total < pagesPerBrowser()) {
    pool.total += 1;
    try {
      pool.browser ||= await (pool.browserPromise ||= puppeteer.connect({ browserURL }));
      const page = await pool.browser.newPage();
      const record = { page, capture: null };
      await page.setRequestInterception(true);
      page.on('request', (request) => {
        const capture = record.capture;
        const url = request.url();
        if (capture && url.includes('/i/api/graphql/') && url.includes(`/${capture.operationName}`)) {
          capture.headers ||= {
            ...pickTransactionHeaders(request.headers()),
            _queryId: queryIdFromUrl(url)
          };
          request.abort().catch(() => {});
          return;
        }
        request.continue().catch(() => {});
      });
      return record;
    } catch (error) {
      pool.total = Math.max(0, pool.total - 1);
      pool.browser = null;
      pool.browserPromise = null;
      throw error;
    }
  }

  return new Promise((resolve) => pool.waiters.push(resolve));
}

function releaseWarmPage(browserURL, record) {
  const pool = browserPagePools.get(browserURL);
  if (!pool) return;
  const waiter = pool.waiters.shift();
  if (waiter) waiter(record);
  else pool.idle.push(record);
}

function withCaptureNonce(targetUrl) {
  const url = new URL(targetUrl);
  url.searchParams.set('_header_nonce', `${Date.now()}_${Math.random().toString(36).slice(2)}`);
  return url.toString();
}

function recordBrowserCapture(browserURL, succeeded) {
  const current = browserCaptureStats.get(browserURL) || { attempts: 0, successes: 0, failures: 0 };
  current.attempts += 1;
  current.successes += succeeded ? 1 : 0;
  current.failures += succeeded ? 0 : 1;
  current.lastCaptureAt = new Date().toISOString();
  browserCaptureStats.set(browserURL, current);
}

function protectedOperations() {
  return new Set(
    (process.env.X_TRANSACTION_HEADER_OPERATIONS || 'SearchTimeline,UserTweetsAndReplies')
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean)
  );
}

function queueKey(operationName) {
  return `transaction-headers:${operationName}`;
}

function queueLowWatermark() {
  return Number(process.env.X_TRANSACTION_HEADER_QUEUE_LOW_WATERMARK || process.env.X_TRANSACTION_HEADER_QUEUE_TARGET_SIZE || 5);
}

function queueHighWatermark(operationName) {
  const configured = Number(process.env.X_TRANSACTION_HEADER_QUEUE_HIGH_WATERMARK || process.env.X_TRANSACTION_HEADER_QUEUE_TARGET_SIZE || 5);
  const reserveSeconds = Number(process.env.X_TRANSACTION_HEADER_RESERVE_SECONDS || 120);
  const adaptive = Math.ceil(consumptionRate(operationName) * reserveSeconds);
  return Math.min(queueMaxSize(), Math.max(configured, adaptive, queueLowWatermark()));
}

function queueMaxSize() {
  return Number(process.env.X_TRANSACTION_HEADER_QUEUE_MAX_SIZE || 25);
}

function headerTtlSeconds() {
  return Number(process.env.X_TRANSACTION_HEADER_TTL_SECONDS || 120);
}

function pagesPerBrowser() {
  return Math.max(1, Number(process.env.X_TRANSACTION_HEADER_PAGES_PER_BROWSER || 2));
}

function recordHeaderConsumed(operationName) {
  const now = Date.now();
  const stats = operationConsumptionStats.get(operationName) || { timestamps: [] };
  stats.timestamps.push(now);
  const cutoff = now - Number(process.env.X_TRANSACTION_HEADER_RATE_WINDOW_MS || 60_000);
  while (stats.timestamps[0] < cutoff) stats.timestamps.shift();
  operationConsumptionStats.set(operationName, stats);
}

function consumptionRate(operationName) {
  const timestamps = operationConsumptionStats.get(operationName)?.timestamps || [];
  if (timestamps.length < 2) return 0;
  const windowMs = Math.max(1000, Date.now() - timestamps[0]);
  return timestamps.length / (windowMs / 1000);
}

function roundRate(value) {
  return Math.round(value * 100) / 100;
}

function rememberTarget(operationName, targetUrl) {
  if (operationName && targetUrl) {
    targetHints.set(operationName, targetUrl);
  }
}

function targetForOperation(operationName) {
  return targetHints.get(operationName)
    || configuredTargets()[operationName]
    || defaultTargetForOperation(operationName);
}

function configuredTargets() {
  try {
    return JSON.parse(process.env.X_TRANSACTION_HEADER_TARGETS_JSON || '{}');
  } catch {
    return {};
  }
}

function defaultTargetForOperation(operationName) {
  const targets = {
    SearchTimeline: 'https://x.com/search?q=news&src=typed_query',
    UserTweetsAndReplies: 'https://x.com/CBSSportsGolazo/with_replies',
    Followers: 'https://x.com/CBSSportsGolazo/followers',
    Following: 'https://x.com/CBSSportsGolazo/following',
    UserMedia: 'https://x.com/CBSSportsGolazo/media',
    Retweeters: 'https://x.com/i/web/status/2049244695218340159/retweets',
    ExplorePage: 'https://x.com/explore',
    HomeTimeline: 'https://x.com/home',
    PinnedTimelines: 'https://x.com/home',
    CommunitiesRankedTimeline: 'https://x.com/i/communities',
    CommunityTweetsTimeline: 'https://x.com/i/communities/2039269294920618048',
    ListLatestTweetsTimeline: 'https://x.com/i/lists/84839422',
    ListMembers: 'https://x.com/i/lists/84839422/members',
    ListSubscribers: 'https://x.com/i/lists/84839422/followers'
  };
  return targets[operationName] || 'https://x.com/home';
}

function nextBrowserURL() {
  const urls = configuredBrowserURLs();
  const browserURL = urls[browserCursor % urls.length];
  browserCursor += 1;
  return browserURL;
}

function configuredBrowserURLs() {
  const urls = (process.env.X_CHROME_DEBUG_URLS || '')
    .split(',')
    .map((url) => url.trim())
    .filter(Boolean);

  if (urls.length > 0) return urls;

  try {
    const urlsFromFile = readFileSync(
      process.env.X_CHROME_DEBUG_URLS_FILE || 'sessions/header-fleet-urls.local.txt',
      'utf8'
    )
      .split(',')
      .map((url) => url.trim())
      .filter(Boolean);
    if (urlsFromFile.length > 0) return urlsFromFile;
  } catch {
    // A fleet file is optional; fall back to the single browser endpoint.
  }

  return [
    process.env.X_CHROME_DEBUG_URL || `http://127.0.0.1:${process.env.X_CHROME_DEBUG_PORT || 9222}`
  ];
}

function pickTransactionHeaders(headers) {
  return Object.fromEntries(
    [
      'sec-ch-ua',
      'sec-ch-ua-mobile',
      'sec-ch-ua-platform',
      'x-client-transaction-id'
    ]
      .map((name) => [name, headers[name]])
      .filter(([, value]) => value)
  );
}

function queryIdFromUrl(urlString) {
  try {
    const match = new URL(urlString).pathname.match(/\/i\/api\/graphql\/([^/]+)\//);
    return match ? decodeURIComponent(match[1]) : undefined;
  } catch {
    return undefined;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
