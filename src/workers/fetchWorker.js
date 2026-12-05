import { setCache } from '../services/cache.js';
import { fetchDomain } from '../services/fetcher.js';
import { stableHash } from '../utils/hash.js';
import { registerBrowserRefill } from '../browser/registerRefill.js';
import { refreshAccountsFromBrowserProfiles } from '../browser/accountSessionRefresher.js';
import { discoverGraphQLOperationsFromProfiles } from '../browser/graphqlDiscovery.js';
import { validateStartupConfig } from '../services/configValidation.js';
import { RESPONSE_CACHE_VERSION, responseCachingEnabled } from '../services/responseCachePolicy.js';

validateStartupConfig();
registerBrowserRefill();

const hotUsers = (process.env.HOT_USERS || '')
  .split(',')
  .map((id) => id.trim())
  .filter(Boolean);

// Warms the cache for hot users. It writes the key the API actually reads —
// previously it wrote `public:user:timeline:<hash>` with no version suffix,
// which the API never looks up, so every refresh spent upstream capacity on an
// entry that could never be served. Keep this in step with the key built in
// src/api/readThrough.js.
function publicCacheKey(domain, endpoint, params) {
  return `public:${domain}:${endpoint}:${stableHash(params)}${RESPONSE_CACHE_VERSION}`;
}

async function refreshLoop() {
  // Nothing reads response caches while the API is in live-only mode, so
  // warming them would only burn upstream allowance.
  if (!responseCachingEnabled()) return;
  if (!hotUsers.length) return;
  for (const userId of hotUsers) {
    try {
      const params = { user_id: userId };
      const data = await fetchDomain('user', 'timeline', params);
      const ttlSeconds = Number(process.env.DEFAULT_CACHE_TTL_SECONDS || 60);
      await setCache(publicCacheKey('user', 'timeline', params), data, ttlSeconds);
      console.log(`refreshed user timeline ${userId}`);
    } catch (error) {
      console.error(`refresh failed for ${userId}: ${error.message}`);
    }
  }
}

async function accountRefreshLoop() {
  if (!process.env.X_BROWSER_PROFILE_DIRS) return;

  try {
    const refreshed = await refreshAccountsFromBrowserProfiles();
    if (refreshed.length > 0) {
      console.log(`refreshed ${refreshed.length} browser account session(s)`);
    }
  } catch (error) {
    console.error(`account refresh failed: ${error.message}`);
  }
}

async function operationDiscoveryLoop() {
  if (process.env.X_OPERATION_DISCOVERY_ENABLED !== 'true' || !process.env.X_BROWSER_PROFILE_DIRS) return;

  try {
    const discovered = await discoverGraphQLOperationsFromProfiles();
    if (discovered.length > 0) {
      console.log(`discovered ${discovered.length} GraphQL operation template(s)`);
    }
  } catch (error) {
    console.error(`operation discovery failed: ${error.message}`);
  }
}

await accountRefreshLoop();
await operationDiscoveryLoop();
await refreshLoop();
setInterval(refreshLoop, Number(process.env.REFRESH_INTERVAL_MS || 15000));
setInterval(accountRefreshLoop, Number(process.env.X_ACCOUNT_REFRESH_INTERVAL_MS || 10 * 60 * 1000));
setInterval(operationDiscoveryLoop, Number(process.env.X_OPERATION_DISCOVERY_INTERVAL_MS || 30 * 60 * 1000));
