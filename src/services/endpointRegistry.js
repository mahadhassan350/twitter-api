const STREAM = strategy('stream', 86_400);
const SNAPSHOT = strategy('snapshot', 300);
const REFRESH = strategy('refresh', 60);
const PERSONAL = strategy('personal', 0);

const registry = new Map([
  ...entries(['user:timeline', 'user:replies', 'user:media', 'user:highlights'], STREAM),
  ...entries(['search:search', 'list:timeline', 'community:posts'], STREAM),

  ...entries(['tweet:info', 'tweet:details_by_ids', 'tweet:thread', 'tweet:quotes', 'tweet:retweets'], SNAPSHOT),
  ...entries(['user:info', 'user:by_ids', 'user:followers', 'user:verified_followers', 'user:followers_ids', 'user:following', 'user:following_ids'], SNAPSHOT),
  ...entries(['community:members', 'community:moderators', 'community:details'], SNAPSHOT),
  ...entries(['list:details', 'list:members', 'list:followers', 'spaces:info', 'organization:affiliates', 'jobs:details'], SNAPSHOT),

  ...entries(['search:autocomplete', 'search:trends', 'search:trend_locations', 'community:explore', 'community:search', 'list:search', 'explore:page', 'spaces:live_video_status', 'jobs:locations', 'jobs:search'], REFRESH),

  ...entries(['timeline:home', 'timeline:pinned', 'timeline:generic'], PERSONAL)
]);

export function endpointStrategyFor(domain, endpoint) {
  return registry.get(endpointKey(domain, endpoint)) || REFRESH;
}

export function endpointStrategyCatalog() {
  return Array.from(registry.entries()).map(([key, value]) => ({ key, ...value }));
}

export function endpointKey(domain, endpoint) {
  return `${domain}:${endpoint}`;
}

function entries(keys, value) {
  return keys.map((key) => [key, value]);
}

function strategy(mode, freshnessSeconds) {
  return Object.freeze({ mode, freshnessSeconds });
}
