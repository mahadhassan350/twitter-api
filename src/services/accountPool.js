import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  hydrateAccount,
  loadStoredAccounts,
  saveStoredAccounts,
  serializableAccount
} from './accountStore.js';
import { parseCurlCaptures } from '../utils/curlCapture.js';
import { getCache, setCache } from './cache.js';
import { stableHash } from '../utils/hash.js';
import { applyStoredCookies, resetAccountCookiesForTests, startCookieSync } from './accountCookies.js';

const accounts = [];
let cursor = 0;
let persistedLoaded = false;
let persistedLoadPromise = null;
let pendingAcquires = 0;

export async function loadAccountsFromCurlFile(filePath) {
  const text = await readFile(filePath, 'utf8');
  return loadAccountsFromCaptures(parseCurlCaptures(text));
}

export async function loadAccountsFromCurlDirectory(dirPath) {
  const files = await captureFiles(dirPath);
  for (const filePath of files) {
    await loadAccountsFromCurlFile(filePath);
  }
  return accounts.length;
}

export function loadAccountsFromCaptures(captures) {
  const byAccount = new Map();

  for (const capture of captures) {
    if (!capture.cookieString || !capture.headers.authorization) continue;

    const existing = byAccount.get(capture.accountKey);
    if (!existing) {
      byAccount.set(capture.accountKey, accountFromCapture(capture));
      continue;
    }

    existing.operationNames.add(capture.operationName);
    existing.lastSeenAt = Date.now();
  }

  for (const account of byAccount.values()) {
    addAccount(account);
  }

  return accounts.length;
}

export async function loadPersistedAccounts() {
  if (persistedLoaded) return accounts.length;
  if (persistedLoadPromise) return persistedLoadPromise;

  persistedLoadPromise = doLoadPersistedAccounts().finally(() => {
    persistedLoadPromise = null;
  });
  return persistedLoadPromise;
}

async function doLoadPersistedAccounts() {
  const stored = await loadStoredAccounts();
  for (const account of scopedStoredAccounts(stored)) {
    addAccount(hydrateAccount(account));
  }
  await applyStoredCookies(accounts).catch((error) => console.warn(`Account cookies could not be loaded: ${error.message}`));
  startCookieSync(() => accounts);
  persistedLoaded = true;
  return accounts.length;
}

export async function persistAccounts() {
  await saveStoredAccounts(accounts.map(serializableAccount));
  return accounts.length;
}

export function addAccount(account) {
  if (!account?.cookieString || !account?.authorization) {
    return null;
  }
  if (process.env.X_REQUIRE_PROFILE_ASSIGNMENT === 'true' && !account.profileDir) {
    return null;
  }
  if (process.env.X_REQUIRE_CAPTURED_CLIENT_METADATA === 'true'
    && (!account.csrfToken || !account.userAgent || !account.acceptLanguage || !account.clientLanguage)) {
    return null;
  }

  if (accounts.some((item) => item.accountKey === account.accountKey)) {
    return null;
  }
  const actor = actorIdentity(account);
  if (actor && accounts.some((item) => actorIdentity(item) === actor)) {
    return null;
  }
  const profile = profileAssignment(account);
  if (profile && accounts.some((item) => profileAssignment(item) === profile)) {
    return null;
  }

  accounts.push({
    createdAt: Date.now(),
    lastUsedAt: null,
    requestCount: 0,
    failCount: 0,
    ...account
  });

  return account;
}

export function upsertAccount(account) {
  if (!account?.cookieString || !account?.authorization) {
    return null;
  }

  const index = accounts.findIndex((item) => item.accountKey === account.accountKey);
  if (index === -1) {
    return addAccount(account);
  }

  accounts[index] = {
    ...accounts[index],
    ...account,
    failCount: 0,
    refreshedAt: Date.now()
  };
  return accounts[index];
}

export function getAccount() {
  pruneAccounts();
  if (accounts.length === 0) {
    const error = new Error('No X accounts are loaded.');
    error.code = 'account_pool_empty';
    error.statusCode = 503;
    error.message = 'The upstream data source is temporarily unavailable.';
    error.publicMessage = true;
    throw error;
  }

  cursor = cursor % accounts.length;
  const account = accounts[cursor];
  cursor += 1;
  account.lastUsedAt = Date.now();
  account.requestCount += 1;
  return account;
}

export async function acquireAccount(options = {}) {
  pruneAccounts();
  if (accounts.length === 0) {
    const error = new Error('No X accounts are loaded.');
    error.code = 'account_pool_empty';
    error.statusCode = 503;
    throw error;
  }

  const maxPending = Number(process.env.X_ACCOUNT_MAX_PENDING_ACQUIRES || 100);
  if (pendingAcquires >= maxPending) {
    const error = new Error('X account acquisition queue is full.');
    error.code = 'account_pool_queue_full';
    error.statusCode = 503;
    error.message = 'The service is waiting for upstream capacity and its request queue is full.';
    error.publicMessage = true;
    throw error;
  }

  pendingAcquires += 1;
  const timeoutMs = options.timeoutMs || Number(process.env.X_ACCOUNT_ACQUIRE_TIMEOUT_MS || 5000);
  const deadline = Date.now() + timeoutMs;
  const operationName = options.operationName;

  try {
    for (;;) {
      const now = Date.now();
      const account = nextAvailableAccount(now, operationName);
      if (account) {
        const [globalCooldown, operationCooldown] = await Promise.all([
          getCache(cooldownKey(account)).catch(() => null),
          operationName ? getCache(cooldownKey(account, operationName)).catch(() => null) : null
        ]);
        if (globalCooldown?.until > Date.now()) {
          account.cooldownUntil = Math.max(account.cooldownUntil || 0, globalCooldown.until);
          account.lastStatus = 429;
        }
        if (operationCooldown?.until > Date.now()) {
          account.operationCooldowns ||= {};
          account.operationCooldowns[operationName] = Math.max(
            account.operationCooldowns[operationName] || 0, operationCooldown.until);
        }
        if (globalCooldown?.until > Date.now() || operationCooldown?.until > Date.now()) {
          continue;
        }
        // Another request may have reserved this account during the Redis read.
        if (availableAt(account, operationName) > Date.now()) continue;
        reserveAccount(account, Date.now(), operationName);
        return account;
      }

      const delayMs = Math.min(nextAccountDelay(now, operationName), Math.max(0, deadline - now), 250);
      if (delayMs <= 0) {
        const error = new Error('No X accounts available within acquire timeout.');
        error.code = 'account_pool_exhausted';
        error.statusCode = 503;
        error.message = 'Upstream capacity was unavailable before this request timed out. Please retry.';
        error.publicMessage = true;
        error.operationName = operationName;
        const resets = accounts.filter((item) => accountSupportsOperation(item, operationName)).map((item) => Math.max(
          item.lastStatus === 429 ? item.cooldownUntil || 0 : 0,
          item.operationCooldowns?.[operationName] || 0,
          // A resting account has a known reset time; tell the caller when
          // rather than leaving it to guess.
          budgetExhaustedUntil(item),
          // So does one at its per-account limit for this operation. Leaving it
          // out meant a fleet that had simply used its search allowance
          // reported no reset time, and search paused for the full 15-minute
          // fallback: a priority customer saw 12+ minutes of 503 after using
          // what three or four minutes would have given back.
          operationLimitUntil(item, operationName),
          protectedMixLimitUntil(item, operationName)
        )).filter((at) => at > Date.now());
        if (resets.length) {
          error.rateLimitResetAt = Math.min(...resets);
          error.retryAt = new Date(error.rateLimitResetAt).toISOString();
        }
        throw error;
      }

      await sleep(delayMs);
    }
  } finally {
    pendingAcquires = Math.max(0, pendingAcquires - 1);
  }
}

// Which operations have recently worked, and for whom. Parking an account for
// an operation is only sound if the operation demonstrably works for somebody
// else; otherwise a stale template looks like every account being restricted,
// and a burst of concurrent requests parks the whole pool before the template
// has had a chance to repair itself. That is exactly what happened to
// UserTweets: 21 of 22 accounts were parked during a template transition.
const operationSuccesses = new Map();

// Called when an operation's template changes: proof earned by the old query ID
// says nothing about the new one, and acting on it would park accounts for a
// template they were never tried against.
export function forgetOperationSuccess(operationName) {
  operationSuccesses.delete(operationName);
}

export function recordOperationSuccess(account, operationName) {
  if (!operationName) return;
  operationSuccesses.set(operationName, {
    at: Date.now(),
    accountKey: account?.accountKey ?? null
  });
}

// True when this operation returned data for a DIFFERENT account recently, so a
// refusal here really is about this account.
export function operationProvenElsewhere(operationName, accountKey) {
  const success = operationSuccesses.get(operationName);
  if (!success) return false;
  const windowMs = Number(process.env.X_ACCOUNT_OPERATION_PROOF_WINDOW_MS) > 0
    ? Number(process.env.X_ACCOUNT_OPERATION_PROOF_WINDOW_MS)
    : 15 * 60 * 1000;
  if (Date.now() - success.at > windowMs) return false;
  return success.accountKey !== accountKey;
}

// X refuses some operations for some accounts using the same empty-bodied 404
// it returns for a retired query ID. When other accounts serve that operation
// perfectly well, the account is the restricted thing, not the operation — so
// park it for that one operation and let the rest of the pool answer. A pool
// where every account was search-restricted is what held /search at 503 while
// the query ID was blamed. Kept in memory on purpose: a restart re-tests the
// account, so one transient refusal cannot sideline a session permanently.
export function excludeAccountOperation(account, operationName, confidence = 'strong') {
  if (!account || !operationName) return false;
  const now = Date.now();
  account.parkedOperations ||= {};
  if ((account.parkedOperations[operationName] || 0) > now) return false;
  // A fixed 15-minute park sent a still-refused account straight back into
  // rotation to fail again, every 15 minutes, all night. Each strong park of the
  // same operation within a day now lasts four times longer than the last
  // (15 min, 1 h, 4 h, 16 h), capped at a day. One wrong judgement still costs
  // only 15 minutes; a refusal X keeps repeating stops costing anything.
  account.parkHistory ||= {};
  const recent = (account.parkHistory[operationName] || []).filter((at) => now - at < 24 * 60 * 60 * 1000);
  recent.push(now);
  account.parkHistory[operationName] = recent;
  const repeats = confidence === 'strong' ? recent.length - 1 : 0;
  const maxMs = Number(process.env.X_ACCOUNT_PARK_MAX_MS) > 0 ? Number(process.env.X_ACCOUNT_PARK_MAX_MS) : 24 * 60 * 60 * 1000;
  account.parkedOperations[operationName] = now + Math.min(parkDurationMs(confidence) * 4 ** repeats, maxMs);
  return true;
}

// A park is a judgement made from one request. X lifts restrictions, and a
// judgement can be wrong, so parks expire and the account is tried again. A
// still-restricted account simply gets re-parked, costing one request; a park
// that never expired would cost that account's whole capacity forever, silently.
// Two strengths of evidence, so a weak one costs less.
//
// "strong": the retry differed only by the account, so the account really is the
// restricted part.
// "weak": the recovery ladder also rebuilt or forced a transaction header during
// this request, so the retry may have succeeded because of the fresh header
// rather than the different account. That confound caused five accounts to be
// suspected in a single burst, and blaming them for 30 minutes would waste
// capacity on a guess.
// Durations are short on purpose. Re-testing a parked account costs exactly one
// request per account per window: with 11 parked accounts and 15-minute parks
// that is ~1,056 requests a day, about 0.1% of a million-request day. Protection
// that cheap should not be bought with half-hour outages of real capacity, so a
// park is a brief pause, not a sentence. A genuinely restricted account is
// simply re-parked each time, which is the cost we are happy to pay; a healthy
// one that was misjudged is back in service within minutes.
function parkDurationMs(confidence = 'strong') {
  if (confidence === 'weak') {
    const weak = Number(process.env.X_ACCOUNT_PARK_WEAK_MS);
    return Number.isFinite(weak) && weak > 0 ? weak : 2 * 60 * 1000;
  }
  const value = Number(process.env.X_ACCOUNT_PARK_MS);
  return Number.isFinite(value) && value > 0 ? value : 15 * 60 * 1000;
}

export function parkedOperationsOf(account, now = Date.now()) {
  const parked = account?.parkedOperations || {};
  return Object.entries(parked)
    .filter(([, until]) => until > now)
    .map(([operationName, until]) => ({ operationName, until }));
}

// How many accounts still accept this operation. Parking the last one would
// take the endpoint down exactly as surely as blaming the operation did, so
// callers check this first.
export function eligibleAccountCount(operationName) {
  return accounts.filter((account) => accountSupportsOperation(account, operationName)).length;
}

// Would parking one more account for this operation leave too little of the
// pool able to serve it? Two outages came from parking cascades — a template
// mid-repair, then a burst where concurrent requests each lost their transaction
// header — so there is now a floor no cascade can push through, whatever the
// evidence seems to say.
export function parkingHeadroom(operationName) {
  const fraction = Number(process.env.X_ACCOUNT_MIN_ELIGIBLE_FRACTION);
  const keepFraction = Number.isFinite(fraction) && fraction > 0 && fraction < 1 ? fraction : 0.5;
  // A share of the accounts able to run THIS operation, not of the whole fleet.
  // Measured against all 29 accounts, the floor for search was 15 while only 5
  // accounts can search at all, so no search account could ever be set aside:
  // a refused account went on being chosen all night, and every refusal paused
  // search for everyone.
  const minimumEligible = Math.max(1, Math.ceil(capableAccountCount(operationName) * keepFraction));
  return eligibleAccountCount(operationName) - 1 >= minimumEligible;
}

// How many accounts one request may park before it gives up, so a genuinely
// broken operation cannot walk the whole pool.
export function operationExclusionLimit() {
  const value = Number(process.env.X_ACCOUNT_OPERATION_EXCLUSION_LIMIT);
  // One per request: the account that just refused. Parking several accounts on
  // the strength of a single request's failures is how the pool got emptied.
  return Number.isFinite(value) && value >= 0 ? value : 1;
}

export function markAccountSuccess(account) {
  if (account) {
    account.failCount = 0;
    account.lastSuccessAt = Date.now();
    account.lastStatus = 'ok';
  }
}

export function markAccountFailure(account, error = {}) {
  if (!account) return;

  // failCount feeds pruneAccounts, which DELETES the account from the pool. Only
  // a credential problem justifies that. A timeout, a 5xx or a rate limit says
  // something about the network or about X's mood, not about this session — and
  // counting them is how a fleet quietly shrinks: five consecutive blips during
  // one busy minute and an otherwise healthy account is gone until a restart.
  if ([401, 403].includes(Number(error.statusCode))) account.failCount += 1;
  account.lastFailureAt = Date.now();
  account.lastStatus = error.statusCode || error.code || 'failed';
  const operationName = error.statusCode === 429 ? error.operationName : undefined;
  const previousUntil = operationName ? account.operationCooldowns?.[operationName] : account.cooldownUntil;
  const until = Math.max(previousUntil || 0, Date.now() + failureCooldownMs(error));
  if (operationName) {
    account.operationCooldowns ||= {};
    account.operationCooldowns[operationName] = until;
  } else account.cooldownUntil = until;
  const cooldownWrite = setCache(cooldownKey(account, operationName), { until },
    Math.max(1, Math.ceil((until - Date.now()) / 1000))).catch(() => {});
  pruneAccounts();
  return cooldownWrite;
}

function cooldownKey(account, operationName = '_global') {
  return `upstream-account-cooldown:v2:${stableHash(account.accountKey)}:${operationName}`;
}

export function recordAccountRateLimit(account, operationName, headers) {
  const limit = Number(headers['x-rate-limit-limit']);
  const remaining = Number(headers['x-rate-limit-remaining']);
  const resetAt = Number(headers['x-rate-limit-reset']) * 1000;
  if (!Number.isFinite(limit) || !Number.isFinite(remaining) || !Number.isFinite(resetAt)) return;
  account.operationRateLimits ||= {};
  const previous = account.operationRateLimits[operationName];
  const serverDate = Date.parse(headers.date);
  const observedWindow = remaining === limit - 1 && Number.isFinite(serverDate)
    ? Math.round((resetAt - serverDate) / 1000) : previous?.observed_window_seconds;
  account.operationRateLimits[operationName] = {
    limit, remaining, reset_at: resetAt, observed_at: Date.now(),
    ...(observedWindow > 0 ? { observed_window_seconds: observedWindow } : {})
  };
  // A successful final request can consume the last allowed unit. Respect
  // that operation's reset immediately instead of sending a predictable 429.
  if(remaining<=0 && resetAt>Date.now()){
    account.operationCooldowns ||= {};
    account.operationCooldowns[operationName]=Math.max(account.operationCooldowns[operationName]||0,resetAt);
  }
}

// A bare count hid the fleet's decline from 22 accounts to 9: suspended entries
// counted exactly like healthy ones, so /readiness reported a full pool while it
// was dying. This separates the states so the drop is visible before someone has
// to delete the corpses by hand.
export function accountHealthSummary(now = Date.now()) {
  let usable = 0;
  let resting = 0;
  let cooling = 0;
  let suspected = 0;
  for (const account of accounts) {
    const cooldownUntil = Math.max(account.cooldownUntil || 0,
      ...Object.values(account.operationCooldowns || {}), 0);
    if ([401, 403].includes(Number(account.lastStatus))) suspected += 1;
    else if (budgetExhaustedUntil(account, now) > now) resting += 1;
    else if (cooldownUntil > now) cooling += 1;
    else usable += 1;
  }
  return {
    total: accounts.length,
    usable,
    resting,
    cooling,
    suspected_dead: suspected,
    standard: accounts.filter((account) => accountTier(account) === 'standard').length,
    protected: accounts.filter((account) => accountTier(account) === 'protected').length
  };
}

export function accountStats() {
  pruneAccounts();
  return accounts.map((account) => ({
    accountKey: account.accountKey,
    createdAt: account.createdAt,
    lastUsedAt: account.lastUsedAt,
    nextAvailableAt: account.nextAvailableAt,
    cooldownUntil: Math.max(account.cooldownUntil || 0, ...Object.values(account.operationCooldowns || {})),
    globalCooldownUntil: account.cooldownUntil || 0,
    operationCooldowns: { ...(account.operationCooldowns || {}) },
    operationRateLimits: { ...(account.operationRateLimits || {}) },
    requestCount: account.requestCount,
    tier: accountTier(account),
    // Visible so a fleet resting on its budget can be told apart from one that
    // X has started refusing.
    budgetCount: account.budgetCount || 0,
    budgetLimit: budgetLimit(),
    budgetWindowStartedAt: account.budgetWindowStartedAt || null,
    budgetExhaustedUntil: budgetExhaustedUntil(account) || null,
    failCount: account.failCount,
    lastStatus: account.lastStatus || 'new',
    lastFailureAt: account.lastFailureAt,
    lastSuccessAt: account.lastSuccessAt,
    operationNames: Array.from(account.operationNames || []),
    excludedOperationNames: Array.from(account.excludedOperationNames || []),
    parkedOperations: Object.fromEntries(parkedOperationsOf(account).map(p => [p.operationName, p.until])),
    operationUsage: Object.fromEntries(Object.keys(account.operationWindows || {}).map((name) => {
      const usage = operationUsage(account, name, Date.now());
      return [name, { count: usage.count, limit: operationLimitPerAccount(name) || null,
        window_started_at: usage.startedAt }];
    })),
    // Other work a protected account did this window, against its cap.
    protectedOtherUsage: isLabelledProtected(account)
      ? { count: protectedOtherUsage(account, Date.now()).count, limit: protectedOtherLimit() }
      : null
  }));
}

export function resetAccountPoolForTests() {
  accounts.splice(0, accounts.length);
  cursor = 0;
  persistedLoaded = false;
  persistedLoadPromise = null;
  pendingAcquires = 0;
  operationSuccesses.clear();
  resetAccountCookiesForTests();
}

function accountFromCapture(capture) {
  return {
    accountKey: capture.accountKey,
    authorization: capture.headers.authorization,
    csrfToken: capture.headers['x-csrf-token'] || capture.cookies.ct0,
    cookieString: capture.cookieString,
    userAgent: capture.headers['user-agent'],
    acceptLanguage: capture.headers['accept-language'],
    authType: capture.headers['x-twitter-auth-type'],
    clientLanguage: capture.headers['x-twitter-client-language'],
    operationNames: new Set([capture.operationName]),
    lastSeenAt: Date.now()
  };
}

function pruneAccounts() {
  const maxFailures = Number(process.env.X_ACCOUNT_MAX_FAILURES || 5);
  for (let i = accounts.length - 1; i >= 0; i -= 1) {
    if (accounts[i].failCount >= maxFailures) {
      accounts.splice(i, 1);
    }
  }
  cursor = accounts.length === 0 ? 0 : cursor % accounts.length;
}

// Already-restricted accounts are spent first on anything they can still do, so
// the scarce healthy accounts keep their allowance for the work only they can
// do — on this fleet, search. Both tiers stay round-robin within themselves, so
// load still spreads. Set X_ACCOUNT_PREFER_STANDARD_TIER=false to go back to one
// flat rotation.
//
// Except for a small share of other work, which goes to the protected accounts
// first (see protectedMixShare). Eight of the sixteen search accounts were
// restricted within a day or two of joining while doing nothing but search, all
// day; a session that only ever searches does not look like a person. So a
// protected account now also opens a profile or a timeline now and then, capped
// by protectedMixLimitUntil so search stays what it mostly does.
function nextAvailableAccount(now, operationName) {
  const preferStandard = process.env.X_ACCOUNT_PREFER_STANDARD_TIER !== 'false';
  const mixIn = preferStandard && operationName && !isProtectedPriorityOperation(operationName)
    && Math.random() < protectedMixShare();
  const tiers = !preferStandard ? [null] : mixIn ? ['protected', 'standard'] : ['standard', 'protected'];
  for (const tier of tiers) {
    const account = nextAvailableInTier(now, operationName, tier);
    if (account) return account;
  }
  return null;
}

// Every request type used to share one rotating position, and each request
// took the first free account at or after it. Accounts that cannot run an
// operation still moved that position along, so an account sitting after a
// long run of them caught most of that operation's traffic. Slot 16, directly
// after fourteen accounts that cannot search, took about 25% more searches than
// slot 19 and 2.3 times the batch lookups, and was the one X gated (reproduced
// against the real layout in reports/account-gating-16-vs-19-2026-11-30.md).
//
// Now a request goes to the free, eligible account that has done the least of
// this operation in the current window. X's own remaining allowance, then the
// longest time since this operation last used the account, break ties. The
// shared position only orders accounts that are otherwise exactly equal, so
// traffic for one operation can no longer steer where another one lands.
function nextAvailableInTier(now, operationName, tier) {
  const total = accounts.length;
  let best = null;
  let bestIndex = -1;
  let bestScore = null;
  for (let attempt = 0; attempt < total; attempt += 1) {
    const index = (cursor + attempt) % total;
    const account = accounts[index];
    if (tier && accountTier(account) !== tier) continue;
    if (!accountSupportsOperation(account, operationName)) continue;
    if (availableAt(account, operationName) > now) continue;
    const score = selectionScore(account, operationName, now);
    if (!best || isBetterScore(score, bestScore)) {
      best = account;
      bestIndex = index;
      bestScore = score;
    }
  }
  if (best) cursor = (bestIndex + 1) % total;
  return best;
}

// Lower is better at every position.
function selectionScore(account, operationName, now) {
  if (!operationName) return [0, 0, account.lastUsedAt || 0];
  const seen = account.operationRateLimits?.[operationName];
  const xRemaining = seen && seen.limit > 0 && seen.reset_at > now ? seen.remaining / seen.limit : 1;
  return [
    operationUsage(account, operationName, now).count,
    -xRemaining,
    account.operationLastUsedAt?.[operationName] || 0
  ];
}

function isBetterScore(candidate, current) {
  for (let index = 0; index < candidate.length; index += 1) {
    if (candidate[index] !== current[index]) return candidate[index] < current[index];
  }
  return false;
}

// A hard ceiling per account, per operation, per window, which no route-level
// setting can override. The route caps are global: when an account dropped out
// of search its share moved onto the accounts left, and nothing stopped a single
// account going past X's own allowance. SearchTimeline defaults to 15 per
// account per 15 minutes, 30% of the 50 X allows.
//
//   X_ACCOUNT_SEARCH_LIMIT=15                               0 disables
//   X_ACCOUNT_OPERATION_LIMITS='{"UsersByScreenNames":40}'  any other operation
//   X_ACCOUNT_OPERATION_WINDOW_MS=900000
export function operationLimitPerAccount(operationName) {
  if (!operationName) return 0;
  const configured = parseOperationLimits(process.env.X_ACCOUNT_OPERATION_LIMITS);
  if (Object.hasOwn(configured, operationName)) return configured[operationName];
  if (operationName === 'SearchTimeline') {
    const value = Number(process.env.X_ACCOUNT_SEARCH_LIMIT ?? 15);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  }
  return 0;
}

export function operationWindowMs() {
  const value = Number(process.env.X_ACCOUNT_OPERATION_WINDOW_MS || 900000);
  return Number.isFinite(value) && value > 0 ? value : 900000;
}

let parsedOperationLimits = { raw: undefined, value: {} };
function parseOperationLimits(raw) {
  if (raw === parsedOperationLimits.raw) return parsedOperationLimits.value;
  const value = {};
  try {
    for (const [name, limit] of Object.entries(JSON.parse(raw || '{}') || {})) {
      const number = Number(limit);
      if (Number.isFinite(number) && number > 0) value[name] = Math.floor(number);
    }
  } catch { /* an unreadable setting configures nothing */ }
  parsedOperationLimits = { raw, value };
  return value;
}

function operationUsage(account, operationName, now) {
  const usage = account.operationWindows?.[operationName];
  if (!usage || now - usage.startedAt >= operationWindowMs()) return { startedAt: now, count: 0 };
  return usage;
}

function operationLimitUntil(account, operationName, now = Date.now()) {
  const limit = operationLimitPerAccount(operationName);
  if (!limit) return 0;
  const usage = operationUsage(account, operationName, now);
  return usage.count >= limit ? usage.startedAt + operationWindowMs() : 0;
}

// The work protected accounts exist for, and which the mix never limits:
// X_PROTECTED_PRIORITY_OPERATIONS, comma separated, default SearchTimeline.
export function isProtectedPriorityOperation(operationName) {
  const names = (process.env.X_PROTECTED_PRIORITY_OPERATIONS || 'SearchTimeline')
    .split(',').map((name) => name.trim()).filter(Boolean);
  return names.includes(operationName);
}

// Share of other requests offered to protected accounts before standard ones:
// X_PROTECTED_MIX_SHARE, 0 to 1, default 0.15. 0 restores standard-first for
// everything (protected accounts then only see other work as a fallback).
export function protectedMixShare() {
  const value = Number(process.env.X_PROTECTED_MIX_SHARE ?? 0.15);
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.15;
}

// How many non-priority requests one protected account may serve per operation
// window, across all such operations together: X_PROTECTED_OTHER_LIMIT, default
// 15 per 15 minutes, about one a minute beside up to 37 searches. It holds on the
// fallback path too, so a busy standard fleet can no longer pour unlimited
// ordinary traffic onto the accounts search depends on. 0 keeps protected
// accounts off other work entirely.
export function protectedOtherLimit() {
  const value = Number(process.env.X_PROTECTED_OTHER_LIMIT ?? 15);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : 15;
}

function protectedOtherUsage(account, now) {
  let count = 0;
  let resetAt = Infinity;
  for (const [name, usage] of Object.entries(account.operationWindows || {})) {
    if (isProtectedPriorityOperation(name)) continue;
    if (now - usage.startedAt >= operationWindowMs()) continue;
    count += usage.count;
    resetAt = Math.min(resetAt, usage.startedAt + operationWindowMs());
  }
  return { count, resetAt };
}

// Only accounts explicitly labelled protected are capped. An unlabelled one
// counts as protected for budgets, but a single-account or local setup has no
// standard fleet to hand other work to, and a cap there would only refuse it.
function isLabelledProtected(account) {
  return account?.protectionTier === 'protected';
}

function protectedMixLimitUntil(account, operationName, now = Date.now()) {
  if (!operationName || !isLabelledProtected(account) || isProtectedPriorityOperation(operationName)) return 0;
  const limit = protectedOtherLimit();
  const usage = protectedOtherUsage(account, now);
  if (limit === 0) return now + operationWindowMs();
  return usage.count >= limit ? usage.resetAt : 0;
}

function reserveAccount(account, now, operationName) {
  const intervalMs = Number(process.env.X_ACCOUNT_MIN_INTERVAL_MS || 1000);
  account.lastUsedAt = now;
  // Requests spaced exactly one second apart, forever, are a machine signature
  // on their own — no person browses on a metronome. A little jitter costs
  // nothing and removes the regularity. X_ACCOUNT_INTERVAL_JITTER_MS=0 disables.
  const jitterMs = Number(process.env.X_ACCOUNT_INTERVAL_JITTER_MS);
  const jitter = Number.isFinite(jitterMs) && jitterMs >= 0 ? jitterMs : Math.round(intervalMs * 0.4);
  account.nextAvailableAt = now + intervalMs + Math.floor(Math.random() * (jitter + 1));
  account.requestCount += 1;
  if (!account.budgetWindowStartedAt || now - account.budgetWindowStartedAt >= budgetWindowMs()) {
    account.budgetWindowStartedAt = now;
    account.budgetCount = 0;
  }
  account.budgetCount = (account.budgetCount || 0) + 1;
  if (operationName) {
    const usage = operationUsage(account, operationName, now);
    account.operationWindows ||= {};
    account.operationWindows[operationName] = { startedAt: usage.startedAt, count: usage.count + 1 };
    account.operationLastUsedAt ||= {};
    account.operationLastUsedAt[operationName] = now;
  }
}

function budgetWindowMs() {
  const value = Number(process.env.X_ACCOUNT_REQUEST_BUDGET_WINDOW_MS);
  return Number.isFinite(value) && value > 0 ? value : 60 * 60 * 1000;
}

function budgetLimit() {
  const value = Number(process.env.X_ACCOUNT_REQUEST_BUDGET);
  // 0 or a negative value disables the budget deliberately. The default sits
  // just under what X itself allows one session per hour (its own headers come
  // back around 150 per 15 minutes), so it almost never shapes honest traffic
  // while still capping sustained abuse. Lower it to protect the fleet harder
  // at the cost of throughput.
  return Number.isFinite(value) ? value : 500;
}

// The minute-by-minute pacing in X_ACCOUNT_MIN_INTERVAL_MS says nothing about
// how much one account does in a day, and sustained volume is precisely what
// X's behavioural checks act on: a month-old account serving thousands of
// reads an hour does not look like a person. Each account therefore gets a
// bounded number of upstream requests per window. When it is spent the account
// rests and the pool moves to another one, so one busy customer cannot burn the
// whole fleet the way the previous 13 accounts were burned.
// Two classes of account, because they carry different risk:
//
//   "standard"  X has already restricted this account on something, so there is
//               little left to lose. It serves whatever it still can, bounded
//               only by X's own rate limits and the one-request-per-second
//               pacing. Holding it back protects nothing and only shrinks what
//               customers get.
//   "protected" Healthy and scarce — on this fleet the only accounts that can
//               search. A local budget keeps them well inside X's ceilings so
//               sustained volume cannot get them restricted too.
//
// Unlabelled accounts count as protected: the cautious side of the choice.
export function accountTier(account) {
  return account?.protectionTier === 'standard' ? 'standard' : 'protected';
}

function budgetExhaustedUntil(account, now = Date.now()) {
  // An already-restricted account is deliberately not budgeted here.
  if (accountTier(account) === 'standard') return 0;
  const limit = budgetLimit();
  if (limit <= 0) return 0;
  const windowMs = budgetWindowMs();
  const startedAt = account.budgetWindowStartedAt || 0;
  if (now - startedAt >= windowMs) return 0;
  return (account.budgetCount || 0) >= limit ? startedAt + windowMs : 0;
}

function nextAccountDelay(now, operationName) {
  const nextAt = Math.min(...accounts
    .filter((account) => accountSupportsOperation(account, operationName))
    .map((account) => availableAt(account, operationName)));
  return Number.isFinite(nextAt) ? Math.max(1, nextAt - now) : 250;
}

function accountSupportsOperation(account, operationName) {
  if (!operationName) return true;
  if ((account?.parkedOperations?.[operationName] || 0) > Date.now()) return false;
  return !isPermanentlyExcluded(account, operationName);
}

function isPermanentlyExcluded(account, operationName) {
  const excluded = account?.excludedOperationNames;
  if (!excluded) return false;
  return excluded instanceof Set ? excluded.has(operationName) : Boolean(excluded.includes?.(operationName));
}

// Accounts that can run the operation at all, whether or not one is parked
// right now. The parking floor is a share of these.
function capableAccountCount(operationName) {
  return accounts.filter((account) => !isPermanentlyExcluded(account, operationName)).length;
}

function availableAt(account, operationName) {
  return Math.max(account.nextAvailableAt || 0, account.cooldownUntil || 0,
    account.operationCooldowns?.[operationName] || 0,
    budgetExhaustedUntil(account),
    operationLimitUntil(account, operationName),
    protectedMixLimitUntil(account, operationName));
}

function failureCooldownMs(error = {}) {
  if (error.statusCode === 429) {
    const resetAt = Number(error.rateLimitResetAt);
    if (Number.isFinite(resetAt) && resetAt > Date.now()) {
      return resetAt - Date.now();
    }
    return Number(process.env.X_ACCOUNT_RATE_LIMIT_COOLDOWN_MS || 60000);
  }
  if ([401, 403].includes(error.statusCode)) {
    return Number(process.env.X_ACCOUNT_AUTH_FAILURE_COOLDOWN_MS || 86400000);
  }
  return Number(process.env.X_ACCOUNT_FAILURE_COOLDOWN_MS || 10000);
}

function scopedStoredAccounts(stored) {
  const offset = nonNegativeInteger(process.env.X_ACCOUNT_POOL_OFFSET, 0);
  const limit = positiveInteger(process.env.X_ACCOUNT_POOL_LIMIT, stored.length);
  return stored.slice(offset, offset + limit);
}

function nonNegativeInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

function positiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function actorIdentity(account) {
  const raw = /(?:^|;\s*)twid=([^;]+)/.exec(account?.cookieString || '')?.[1];
  try {
    const value = decodeURIComponent(raw || '').replace(/^"?u=/, '').replace(/"$/, '');
    return /^\d{1,20}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

function profileAssignment(account) {
  if (!account?.profileDir) return null;
  return `${account.profileDir}::${account.profileDirectory || ''}`.toLowerCase();
}

async function captureFiles(dirPath) {
  const entries = await readdir(dirPath, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && /\.(txt|curl|har)$/i.test(entry.name))
    .map((entry) => join(dirPath, entry.name));
}
