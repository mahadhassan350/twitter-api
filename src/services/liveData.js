import { getCache, publishCacheEvent, setCache, subscribeCacheEvent } from './cache.js';
import { endpointStrategyFor } from './endpointRegistry.js';
import { incrementMetric } from './metrics.js';
import { stableHash } from '../utils/hash.js';

const streamViewTtlSeconds = Number(process.env.LIVE_STREAM_VIEW_TTL_SECONDS || 86_400);
const sourceHeartbeatTtlSeconds = Number(process.env.LIVE_SOURCE_HEARTBEAT_TTL_SECONDS || 45);

export async function getMaterializedView(domain, endpoint, params, strategy = endpointStrategyFor(domain, endpoint)) {
  if (strategy.mode === 'personal') return null;

  const view = await getCache(viewKey(domain, endpoint, params));
  if (!view || !view.data) return null;
  if (strategy.mode !== 'stream' && isExpired(view, strategy.freshnessSeconds)) return null;

  incrementMetric('materialized_view_hit_total', { domain, endpoint, mode: strategy.mode });
  return view;
}

export async function publishMaterializedView({ domain, endpoint, params = {}, data, sourceEventAt, strategy, validationRevision }) {
  const resolvedStrategy = strategy || endpointStrategyFor(domain, endpoint);
  if (resolvedStrategy.mode === 'personal') {
    throw new Error(`Personal endpoint ${domain}:${endpoint} cannot be globally materialized.`);
  }

  const now = new Date().toISOString();
  const view = {
    data,
    ...(validationRevision === undefined ? {} : {validation_revision: validationRevision}),
    source_event_at: sourceEventAt || now,
    observed_at: now,
    mode: resolvedStrategy.mode
  };
  await setCache(viewKey(domain, endpoint, params), view, ttlFor(resolvedStrategy));

  const event = { domain, endpoint, params, ...view };
  await publishCacheEvent(topicFor(domain, endpoint, params), event);
  incrementMetric('materialized_view_publish_total', { domain, endpoint, mode: resolvedStrategy.mode });
  return view;
}

export async function appendMaterializedItem({ domain, endpoint, params = {}, item, sourceEventAt, maxItems = 100 }) {
  const strategy = endpointStrategyFor(domain, endpoint);
  const existing = await getCache(viewKey(domain, endpoint, params));
  const currentItems = Array.isArray(existing?.data?.items) ? existing.data.items : [];
  const itemId = item?.id || item?.rest_id;
  const items = [item, ...currentItems.filter((current) => (current?.id || current?.rest_id) !== itemId)]
    .slice(0, maxItems);

  return publishMaterializedView({
    domain,
    endpoint,
    params,
    data: { ...existing?.data, items },
    sourceEventAt,
    strategy
  });
}

export async function subscribeToLiveView(domain, endpoint, params, listener) {
  return subscribeCacheEvent(topicFor(domain, endpoint, params), listener);
}

export async function markLiveSourceHeartbeat(source = 'default') {
  const observedAt = new Date().toISOString();
  await setCache(`live:source:${source}`, { observed_at: observedAt }, sourceHeartbeatTtlSeconds);
  return observedAt;
}

export async function liveSourceStatus(source = 'official_x') {
  const heartbeat = await getCache(`live:source:${source}`);
  return {
    source,
    connected: Boolean(heartbeat?.observed_at),
    observed_at: heartbeat?.observed_at || null
  };
}

export function topicFor(domain, endpoint, params = {}) {
  return `live:view:${domain}:${endpoint}:${stableHash(params)}`;
}

function viewKey(domain, endpoint, params) {
  return `materialized:${domain}:${endpoint}:${stableHash(params)}`;
}

function isExpired(view, freshnessSeconds) {
  const observedAt = Date.parse(view.observed_at || '');
  return !Number.isFinite(observedAt) || observedAt + freshnessSeconds * 1000 < Date.now();
}

function ttlFor(strategy) {
  if (strategy.mode === 'stream') return streamViewTtlSeconds;
  return Math.max(60, strategy.freshnessSeconds * 2);
}
