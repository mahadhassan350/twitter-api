import { getCache, setCache } from '../services/cache.js';
import { dedupeWithStatus } from '../services/dedupe.js';
import { fetchDomain } from '../services/fetcher.js';
import { incrementMetric } from '../services/metrics.js';
import { endpointStrategyFor } from '../services/endpointRegistry.js';
import { noSearchResultsError, publicSearchError } from '../services/searchErrors.js';
import { withSearchPermit } from '../services/searchCircuit.js';
import { getMaterializedView, publishMaterializedView } from '../services/liveData.js';
import { stableHash } from '../utils/hash.js';
import { RESPONSE_CACHE_VERSION, responseCachingEnabled, staleFallbackEnabled, staleMaxAgeSeconds }
  from '../services/responseCachePolicy.js';
import {
  recordEndpointFailure,
  recordEndpointReachable,
  recordEndpointSuccess
} from '../services/endpointHealth.js';

export async function readThrough(domain, endpoint, params, options = {}) {
  validateParams(params, options.required || []);

  const strategy = options.strategy || endpointStrategyFor(domain, endpoint);
  const liveSearch = domain === 'search' && ['search', 'autocomplete'].includes(endpoint);
  const requiresCursorMetadata = (domain === 'user' && ['timeline', 'replies'].includes(endpoint))
    || (domain === 'tweet' && endpoint === 'thread');
  const cacheEnabled = !liveSearch && shouldUseCache(options);
  const ttlSeconds = boundedTtl(options.ttlSeconds || Number(process.env.DEFAULT_CACHE_TTL_SECONDS || 60), 'CACHE_MAX_TTL_SECONDS', 300);
  const staleTtlSeconds = boundedTtl(options.staleTtlSeconds || staleMaxAgeSeconds(), 'STALE_CACHE_MAX_TTL_SECONDS', 3600);
  // Independent of read-through caching: this only decides whether a request
  // that would fail may be answered with a recent copy instead.
  const staleEnabled = !liveSearch && options.cache !== false && staleFallbackEnabled();
  const cacheVersion = RESPONSE_CACHE_VERSION;
  const cacheKey = `public:${domain}:${endpoint}:${stableHash(params)}${cacheVersion}`;
  const staleKey = `stale:${cacheKey}`;

  if (responseCachingEnabled() && !liveSearch && options.liveData !== false && liveDataPlaneEnabled() && strategy.mode !== 'personal') {
    const view = await getMaterializedView(domain, endpoint, params, strategy);
    if (view && (process.env.UPSTREAM_PROVIDER !== 'x_graphql' || view.validation_revision === 3)
      && (!requiresCursorMetadata || process.env.UPSTREAM_PROVIDER !== 'x_graphql' || Object.hasOwn(view.data || {}, 'next_cursor'))
      && isUsableResponse(domain, endpoint, view.data, params)) {
      recordEndpointSuccess(domain, endpoint);
      return envelope(view.data, {
        cache: 'materialized',
        mode: strategy.mode,
        domain,
        endpoint,
        source_event_at: view.source_event_at,
        observed_at: view.observed_at
      });
    }
  }

  if (cacheEnabled) {
    const cached = await safeGetResponseCache(cacheKey);
    if (cached && isUsableResponse(domain, endpoint, cached, params)) {
      incrementMetric('cache_hit_total', { domain, endpoint });
      recordEndpointSuccess(domain, endpoint);
      return envelope(cached, { cache: 'hit', domain, endpoint });
    }

    incrementMetric('cache_miss_total', { domain, endpoint });
  } else {
    incrementMetric('cache_bypass_total', { domain, endpoint });
  }

  try {
    const result = await dedupeWithStatus(cacheKey, async () => {
      const fresh = liveSearch
        ? await withSearchPermit(() => fetchDomain(domain, endpoint, params))
        : await fetchDomain(domain, endpoint, params);
      if (domain === 'search' && ['search', 'autocomplete'].includes(endpoint)) {
        if (!Array.isArray(fresh?.items)) {
          const error = new Error('The upstream search provider returned no items collection.');
          error.statusCode = 502;
          error.code = 'upstream_invalid_search_response';
          throw error;
        }
        if (fresh.items.length === 0 && !(params.cursor && Object.hasOwn(fresh, 'next_cursor'))) throw noSearchResultsError(endpoint);
      }
      const storable = !(domain === 'search' && endpoint === 'search' && fresh?.items?.length === 0);
      if (cacheEnabled && storable) {
        await safeSetResponseCache(cacheKey, fresh, ttlSeconds);
      }
      if ((cacheEnabled || staleEnabled) && storable) {
        await safeSetResponseCache(staleKey, fresh, staleTtlSeconds);
      }
      if (responseCachingEnabled() && !liveSearch && options.liveData !== false && liveDataPlaneEnabled() && strategy.mode !== 'personal'
        && !(domain === 'search' && endpoint === 'search' && fresh?.items?.length === 0)) {
        await publishMaterializedView({ domain, endpoint, params, data: fresh, strategy, validationRevision: 3 });
      }
      return fresh;
    });

    incrementMetric(result.deduped ? 'deduped_wait_total' : 'upstream_fetch_total', { domain, endpoint });
    recordEndpointSuccess(domain, endpoint);
    return envelope(result.value, {
      cache: cacheEnabled ? (result.deduped ? 'deduped' : 'miss') : 'bypass',
      mode: strategy.mode,
      domain,
      endpoint
    });
  } catch (error) {
    if ((cacheEnabled || staleEnabled) && domain !== 'search' && !String(error.code || '').startsWith('upstream_identity_')
      && error.code !== 'upstream_graphql_error' && !(error.statusCode >= 400 && error.statusCode < 500)) {
      const stale = await safeGetResponseCache(staleKey);
      if (stale && isUsableResponse(domain, endpoint, stale, params)) {
        incrementMetric('stale_fallback_total', { domain, endpoint });
        recordEndpointSuccess(domain, endpoint, {
          stale: true,
          warning: 'served stale data because upstream failed'
        });
        return envelope(stale, {
          cache: 'stale',
          domain,
          endpoint,
          stale_max_age_seconds: staleTtlSeconds,
          warning: `served stale data because upstream failed; at most ${staleTtlSeconds}s old`
        });
      }
    }

    if (error.code === 'no_search_results' && domain === 'search') {
      recordEndpointReachable(domain, endpoint, {
        statusCode: 404,
        code: error.code,
        message: 'Search completed; this query had no matches.'
      });
    } else if (error.statusCode === 404 && domain === 'spaces' && endpoint === 'live_video_status') {
      recordEndpointReachable(domain, endpoint, {
        statusCode: 404,
        code: 'resource_not_found',
        message: 'The endpoint is reachable; the supplied live-video fixture no longer exists.'
      });
    } else {
      recordEndpointFailure(domain, endpoint, error);
    }
    throw domain === 'search' && ['search', 'autocomplete'].includes(endpoint)
      ? publicSearchError(error)
      : error;
  }
}

export async function readThroughWithRequest(req, domain, endpoint, params, options = {}) {
  const result = await readThrough(domain, endpoint, params, options);
  req.cacheState = result.meta?.cache;
  return result;
}

function validateParams(params, required) {
  if (params.cursor !== undefined && (typeof params.cursor !== 'string' || !params.cursor || params.cursor.length > 4096)) {
    const error = new Error('Provide a valid cursor returned by the previous page.');
    Object.assign(error, { statusCode: 400, code: 'invalid_cursor' });
    throw error;
  }
  const missing = required.filter((name) => !params[name]);
  if (missing.length === 0) return;

  const error = new Error(`Missing required query parameter(s): ${missing.join(', ')}`);
  error.statusCode = 400;
  error.code = 'bad_request';
  throw error;
}

function envelope(data, meta) {
  const hasCursor = data && Object.hasOwn(data, 'next_cursor');
  if (hasCursor) {
    const { next_cursor, ...page } = data;
    data = page;
    meta = { ...meta, next_cursor };
  }
  const resultCount = responseResultCount(data);
  return {
    data,
    meta: {
      ...meta,
      ...(resultCount === null ? {} : {
        result_count: resultCount,
        empty: resultCount === 0
      })
    }
  };
}

function responseResultCount(data) {
  if (!data || typeof data !== 'object') return null;
  for (const key of ['items', 'users', 'tweets', 'thread', 'quotes', 'ids', 'jobs', 'locations', 'trends']) {
    if (Array.isArray(data[key])) return data[key].length;
  }
  return null;
}

function shouldUseCache(options) {
  if (options.cache === false) return false;

  return responseCachingEnabled();
}

function liveDataPlaneEnabled() {
  return process.env.LIVE_DATA_PLANE_ENABLED === 'true';
}

function isUsableResponse(domain, endpoint, value, params = {}) {
  if (!value || value.error || value.errors?.length) return false;
  if (domain==='user'&&endpoint==='info')return typeof value.user?.username==='string'
    && value.user.username.toLowerCase()===String(params.username || params.screen_name || '').toLowerCase();
  const identity = domain==='tweet'&&['info','thread'].includes(endpoint) ? ['tweet',params.tweet_id || params.id]
    : domain==='jobs'&&endpoint==='details' ? ['job',params.job_id || params.id]
    : domain==='list'&&endpoint==='details' ? ['list',params.list_id || params.listId]
    : domain==='community'&&['details','about'].includes(endpoint) ? ['community',params.community_id || params.communityId]
    : domain==='spaces'&&endpoint==='info' ? ['space',params.space_id || params.spaceId || params.id] : null;
  if(identity)return Boolean(value[identity[0]]?.id) && String(value[identity[0]].id)===String(identity[1]);
  if (domain === 'community' && endpoint === 'explore') {
    return Array.isArray(value?.communities) && value.communities.length > 0
      && value.communities.every(item => /^[0-9]{1,19}$/.test(String(item?.id || '')) && typeof item.name === 'string' && item.name.length > 0);
  }
  if (domain === 'search' && endpoint === 'search') {
    return Array.isArray(value?.items) && value.items.length > 0;
  }
  if (domain === 'jobs' && endpoint === 'details') {
    return Boolean(value?.job);
  }
  return Boolean(value);
}

async function safeGetResponseCache(key) {
  try {
    return await getCache(key);
  } catch {
    incrementMetric('cache_error_total', { operation: 'get' });
    return null;
  }
}

async function safeSetResponseCache(key, value, ttlSeconds) {
  const maxBytes = Number(process.env.CACHE_MAX_VALUE_BYTES || 262144);
  if (Buffer.byteLength(JSON.stringify(value)) > maxBytes) {
    incrementMetric('cache_skip_total', { reason: 'value_too_large' });
    return;
  }
  try {
    await setCache(key, value, ttlSeconds);
  } catch {
    incrementMetric('cache_error_total', { operation: 'set' });
  }
}

function boundedTtl(requested, envName, fallbackMax) {
  const maximum = Number(process.env[envName] || fallbackMax);
  return Math.max(1, Math.min(Number(requested) || 1, maximum));
}
