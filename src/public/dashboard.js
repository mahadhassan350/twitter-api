const endpoints = [
  system('Health', '/health'), system('Readiness', '/readiness'), system('Endpoint readiness', '/endpoint-readiness'), system('Metrics', '/metrics'), system('Plans', '/plans'), system('Capabilities', '/capabilities'),
  endpoint('Users', 'User profile', '/user/info', 'user:info', { username: 'elonmusk' }),
  endpoint('Users', 'User by username', '/user/by-username', 'user:info', { username: 'elonmusk' }),
  endpoint('Users', 'Users by IDs (blocked upstream)', '/users/by-ids', 'user:by_ids', { user_ids: '44196397,783214' }),
  endpoint('Users', 'User timeline', '/user/timeline', 'user:timeline', { user_id: '44196397', count: '20' }),
  endpoint('Users', 'User tweets', '/user/tweets', 'user:timeline', { user_id: '44196397', count: '20' }),
  endpoint('Users', 'User replies', '/user/replies', 'user:replies', { user_id: '44196397', count: '20' }),
  endpoint('Users', 'User replies V2', '/user/replies-v2', 'user:replies', { user_id: '44196397', count: '20' }),
  endpoint('Users', 'User media', '/user/media', 'user:media', { user_id: '44196397', count: '20' }),
  endpoint('Users', 'User highlights', '/user/highlights', 'user:highlights', { user_id: '44196397' }),
  endpoint('Users', 'User followers', '/user/followers', 'user:followers', { user_id: '44196397', count: '20' }),
  endpoint('Users', 'Verified followers', '/user/verified-followers', 'user:verified_followers', { user_id: '44196397', count: '20' }),
  endpoint('Users', 'Follower IDs', '/user/followers-ids', 'user:followers_ids', { user_id: '44196397' }),
  endpoint('Users', 'User following', '/user/following', 'user:following', { user_id: '44196397', count: '20' }),
  endpoint('Users', 'User followings', '/user/followings', 'user:following', { user_id: '44196397', count: '20' }),
  endpoint('Users', 'Following IDs', '/user/following-ids', 'user:following_ids', { user_id: '44196397' }),
  endpoint('Posts', 'Tweet details', '/tweet/info', 'tweet:info', { tweet_id: '2049244695218340159' }),
  endpoint('Posts', 'Post details V2', '/post/details-v2', 'tweet:info', { tweet_id: '2049244695218340159' }),
  endpoint('Posts', 'Posts by IDs', '/posts/details-by-ids', 'tweet:details_by_ids', { tweet_ids: '2049244695218340159,2055203046641008948' }),
  endpoint('Posts', 'Posts by IDs V2', '/posts/details-by-ids-v2', 'tweet:details_by_ids', { tweet_ids: '2049244695218340159,2055203046641008948' }),
  endpoint('Posts', 'Tweet thread', '/tweet/thread', 'tweet:thread', { tweet_id: '2049244695218340159' }),
  endpoint('Posts', 'Post comments', '/post/comments', 'tweet:thread', { tweet_id: '2049244695218340159' }),
  endpoint('Posts', 'Post comments V2', '/post/comments-v2', 'tweet:thread', { tweet_id: '2049244695218340159' }),
  endpoint('Posts', 'Post quotes', '/post/quotes', 'tweet:quotes', { tweet_id: '2049244695218340159' }),
  endpoint('Posts', 'Tweet retweets', '/tweet/retweets', 'tweet:retweets', { tweet_id: '2049244695218340159', count: '20' }),
  endpoint('Posts', 'Post retweets', '/post/retweets', 'tweet:retweets', { tweet_id: '2049244695218340159', count: '20' }),
  endpoint('Posts', 'Tweet media', '/tweet/media', 'tweet:info', { tweet_id: '2049244695218340159' }),
  endpoint('Media', 'Post media details', '/posts/media', 'tweet:info', { tweet_id: '2049244695218340159' }),
  endpoint('Media', 'Media download redirect', '/media/download', 'tweet:info', {
    tweet_id: '2049244695218340159',
    media_index: '0',
    quality: 'highest'
  }, { redirect: true }),
  endpoint('Explore', 'Search', '/search', 'search:search', { q: 'football', count: '20' }),
  endpoint('Explore', 'Search Twitter', '/explore/search-twitter', 'search:search', { q: 'football', count: '20' }),
  endpoint('Explore', 'Search Twitter V2', '/explore/search-twitter-v2', 'search:search', { q: 'football', count: '20' }),
  endpoint('Explore', 'Search Twitter V3', '/explore/search-twitter-v3', 'search:search', { q: 'football', count: '20' }),
  endpoint('Explore', 'Autocomplete', '/explore/autocomplete', 'search:autocomplete', { q: 'foot' }),
  endpoint('Explore', 'Explore page', '/explore/page', 'explore:page', {}),
  endpoint('Trends', 'Trends', '/trends', 'search:trends', {}),
  endpoint('Trends', 'Trends by location', '/trends/by-location', 'search:trends', { woeid: '1' }),
  endpoint('Trends', 'Trend locations', '/trends/locations', 'search:trend_locations', {}),
  endpoint('Community', 'Community explore', '/community/explore', 'community:explore', {}),
  endpoint('Community', 'Popular communities', '/community/popular', 'community:explore', {}),
  endpoint('Community', 'Community posts', '/community/posts', 'community:posts', { community_id: '2039269294920618048', count: '20' }),
  endpoint('Community', 'Community timeline', '/community/timeline', 'community:posts', { community_id: '2039269294920618048', count: '20' }),
  endpoint('Community', 'Community tweets', '/community/tweets', 'community:posts', { community_id: '2039269294920618048', count: '20' }),
  endpoint('Community', 'Community search', '/community/search', 'community:search', { q: 'football', count: '20' }),
  endpoint('Community', 'Community topics (retired)', '/community/topics', null, { community_id: '2039269294920618048' }, { retired: true }),
  endpoint('Community', 'Community members', '/community/members', 'community:members', { community_id: '2039269294920618048' }),
  endpoint('Community', 'Community members V2', '/community/members-v2', 'community:members', { community_id: '2039269294920618048' }),
  endpoint('Community', 'Community moderators', '/community/moderators', 'community:moderators', { community_id: '2039269294920618048' }),
  endpoint('Community', 'Community about', '/community/about', 'community:details', { community_id: '2039269294920618048' }),
  endpoint('Community', 'Community details', '/community/details', 'community:details', { community_id: '2039269294920618048' }),
  endpoint('Lists', 'Search lists', '/list/search', 'list:search', { q: 'news' }),
  endpoint('Lists', 'List details', '/list/details', 'list:details', { list_id: '84839422' }),
  endpoint('Lists', 'List timeline', '/list/timeline', 'list:timeline', { list_id: '84839422', count: '20' }),
  endpoint('Lists', 'List members', '/list/members', 'list:members', { list_id: '84839422', count: '20' }),
  endpoint('Lists', 'List followers', '/list/followers', 'list:followers', { list_id: '84839422', count: '20' }),
  endpoint('Timeline', 'Home timeline', '/timeline/home', 'timeline:home', {}),
  endpoint('Timeline', 'Pinned timeline', '/timeline/pinned', 'timeline:pinned', {}),
  endpoint('Timeline', 'Generic timeline', '/timeline/generic', 'timeline:generic', { timeline_id: 'home' }),
  endpoint('Spaces', 'Space details', '/spaces/info', 'spaces:info', { space_id: '1kKzDMYqpYZJv' }),
  endpoint('Spaces', 'Live video status', '/spaces/live-video-status', 'spaces:live_video_status', { video_id: '28_1' }),
  endpoint('Spaces', 'Live video status alias', '/live-video/status', 'spaces:live_video_status', { video_id: '28_1' }),
  endpoint('Organization', 'Organization affiliates', '/organization/affiliates', 'organization:affiliates', { username: 'x' }),
  endpoint('Jobs', 'Job locations', '/jobs/locations', 'jobs:locations', { q: 'remote' }),
  endpoint('Jobs', 'Search jobs', '/jobs/search', 'jobs:search', { q: 'engineer', location: 'remote' }),
  endpoint('Jobs', 'Job details', '/jobs/details', 'jobs:details', { job_id: '1882776091636764673' })
];

const state = { selected: endpoints.find((item) => item.key === 'user:timeline'), mode: 'all', query: '', strategies: new Map(), health: new Map(), source: null, activity: [], stream: null };
const els = Object.fromEntries(['baseUrl', 'refreshData', 'sourceDot', 'sourceState', 'sourceDetail', 'statusLine', 'upstreamBadge', 'readinessBadge', 'lastRefresh', 'strategyCount', 'streamCount', 'snapshotCount', 'refreshCount', 'personalCount', 'modeFilters', 'endpointSearch', 'listTitle', 'visibleCount', 'endpointList', 'selectedGroup', 'selectedName', 'selectedPath', 'deliveryBadge', 'deliveryMode', 'freshnessPolicy', 'endpointSourceState', 'params', 'runSelected', 'openStream', 'closeStream', 'requestMeta', 'responseBox', 'activityBox', 'curlBox'].map((id) => [id, document.getElementById(id)]));

init();

async function init() {
  els.baseUrl.value = localStorage.getItem('dataPlaneBaseUrl') || window.location.origin;
  bindEvents();
  await refreshConsole();
}

function bindEvents() {
  els.refreshData.addEventListener('click', refreshConsole);
  els.baseUrl.addEventListener('change', async () => { localStorage.setItem('dataPlaneBaseUrl', els.baseUrl.value.trim()); await refreshConsole(); });
  els.endpointSearch.addEventListener('input', () => { state.query = els.endpointSearch.value.trim().toLowerCase(); renderEndpoints(); });
  els.runSelected.addEventListener('click', runSelected);
  els.openStream.addEventListener('click', openStream);
  els.closeStream.addEventListener('click', closeStream);
  document.querySelectorAll('.tab').forEach((tab) => tab.addEventListener('click', () => setTab(tab.dataset.tab)));
}

async function refreshConsole() {
  setStatus('Refreshing source health, strategies, and readiness.');
  closeStream();
  const base = normalizedBaseUrl(els.baseUrl.value);
  try {
    const [liveResult, readinessResult, capabilityResult] = await Promise.allSettled([fetchJson(`${base}/live/capabilities`), fetchJson(`${base}/readiness`), fetchJson(`${base}/endpoint-readiness`)]);
    if (liveResult.status !== 'fulfilled') throw liveResult.reason;
    state.strategies = new Map((liveResult.value.endpoints || []).map((item) => [item.key, item]));
    state.health = new Map((capabilityResult.status === 'fulfilled' ? capabilityResult.value.endpoints || [] : []).map((item) => [item.route, item]));
    state.source = liveResult.value.source || null;
    renderSummary(); renderFilters(); renderSource(); renderEndpoints(); selectEndpoint(state.selected, false);
    renderReadiness(readinessResult.status === 'fulfilled' ? readinessResult.value : null);
    renderUpstream(capabilityResult.status === 'fulfilled' ? capabilityResult.value : null);
    els.lastRefresh.textContent = `Updated ${new Date().toLocaleTimeString()}`;
    setStatus(`Loaded ${state.strategies.size} data-plane strategies across ${endpoints.length} dashboard routes.`);
  } catch (error) {
    state.strategies = new Map(); state.health = new Map(); state.source = null;
    renderSummary(); renderFilters(); renderSource(); renderEndpoints(); selectEndpoint(state.selected, false);
    els.readinessBadge.textContent = 'Readiness: unavailable'; els.readinessBadge.className = 'statusBadge bad';
    els.upstreamBadge.textContent = 'Upstream: unavailable'; els.upstreamBadge.className = 'statusBadge bad';
    setStatus(`Console refresh failed: ${error.message}`);
  }
}

function renderSummary() {
  const counts = { stream: 0, snapshot: 0, refresh: 0, personal: 0 };
  for (const strategy of state.strategies.values()) counts[strategy.mode] = (counts[strategy.mode] || 0) + 1;
  els.strategyCount.textContent = state.strategies.size || '-';
  for (const mode of Object.keys(counts)) els[`${mode}Count`].textContent = counts[mode] || '0';
}

function renderFilters() {
  const filters = [['all', 'All'], ['stream', 'Stream'], ['snapshot', 'Snapshot'], ['refresh', 'Refresh'], ['personal', 'Personal']];
  els.modeFilters.replaceChildren();
  for (const [mode, label] of filters) {
    const button = document.createElement('button');
    button.className = `modeFilter ${state.mode === mode ? 'active' : ''}`;
    button.textContent = label;
    button.addEventListener('click', () => { state.mode = mode; renderFilters(); renderEndpoints(); });
    els.modeFilters.append(button);
  }
}

function renderSource() {
  const connected = state.source?.connected === true;
  const observed = state.source?.observed_at ? `Last event ${formatTime(state.source.observed_at)}` : 'No source event observed yet';
  els.sourceDot.className = `dot ${state.source ? (connected ? 'online' : 'offline') : 'idle'}`;
  els.sourceState.textContent = !state.source ? 'Source unknown' : connected ? 'Source connected' : 'Awaiting source';
  els.sourceDetail.textContent = state.source ? `${state.source.source || 'event source'}: ${observed}` : 'Live capability service could not be reached.';
}

function renderReadiness(payload) {
  const ready = payload?.status === 'ready';
  els.readinessBadge.textContent = payload ? `Readiness: ${payload.status || 'unknown'}` : 'Readiness: unavailable';
  els.readinessBadge.className = `statusBadge ${ready ? 'good' : 'bad'}`;
}

function renderUpstream(payload) {
  const provider = payload?.provider || 'unknown';
  const isDemo = provider === 'demo';
  const label = isDemo ? 'Upstream: demo data' : `Upstream: ${provider}`;
  els.upstreamBadge.textContent = label;
  els.upstreamBadge.className = `statusBadge ${isDemo ? 'bad' : provider === 'unknown' ? 'neutral' : 'good'}`;
}

function renderEndpoints() {
  const list = visibleEndpoints();
  els.endpointList.replaceChildren();
  els.visibleCount.textContent = `${list.length} visible`;
  els.listTitle.textContent = state.mode === 'all' ? 'All dashboard routes' : `${capitalize(state.mode)} routes`;
  for (const item of list) {
    const strategy = strategyFor(item);
    const health = healthFor(item);
    const row = document.createElement('button');
    row.type = 'button'; row.className = `endpoint ${item === state.selected ? 'active' : ''}`;
    const info = document.createElement('span');
    const name = document.createElement('strong'); name.textContent = item.name;
    const route = document.createElement('span'); route.className = 'endpointRoute'; route.textContent = `GET ${item.path}`;
    const key = document.createElement('span'); key.className = 'endpointKey'; key.textContent = item.key || 'system route';
    info.append(name, route, key);
    const badges = document.createElement('span'); badges.className = 'endpointBadges';
    const mode = document.createElement('span'); mode.className = `endpointMode ${strategy.mode}`; mode.textContent = strategy.mode;
    const readiness = document.createElement('span'); readiness.className = `endpointMode ${health.status}`; readiness.textContent = health.status.replace('_', ' ');
    badges.append(mode, readiness);
    row.append(info, badges); row.addEventListener('click', () => selectEndpoint(item));
    els.endpointList.append(row);
  }
}

function selectEndpoint(item, rerender = true) {
  if (!item) return;
  state.selected = item;
  const strategy = strategyFor(item);
  els.selectedGroup.textContent = item.group;
  els.selectedName.textContent = item.name;
  els.selectedPath.textContent = `GET ${item.path}${item.key ? ` | ${item.key}` : ' | system route'}`;
  els.deliveryBadge.className = `modeBadge ${strategy.mode}`; els.deliveryBadge.textContent = strategy.mode;
  els.deliveryMode.textContent = deliveryLabel(strategy.mode);
  els.freshnessPolicy.textContent = freshnessLabel(strategy);
  const health = healthFor(item);
  els.endpointSourceState.textContent = `${health.status.replace('_', ' ')}${health.lastStatusCode ? ` (HTTP ${health.lastStatusCode})` : ''}`;
  renderParams(item);
  renderCurl();
  if (rerender) renderEndpoints();
}

function renderParams(item) {
  els.params.replaceChildren();
  for (const [key, value] of Object.entries(item.params || {})) {
    const label = document.createElement('label'); label.className = 'field';
    const name = document.createElement('span'); name.textContent = key;
    const input = document.createElement('input'); input.dataset.param = key; input.value = value; input.spellcheck = false;
    input.addEventListener('input', renderCurl);
    label.append(name, input); els.params.append(label);
  }
}

async function runSelected() {
  const item = state.selected;
  closeStream();
  const url = requestUrl(item);
  if (item.redirect) {
    window.open(url, '_blank', 'noopener');
    els.responseBox.textContent = JSON.stringify({
      redirect: true,
      message: 'Sent the selected media through an HTTP 302 redirect to the X CDN. The browser may open/play the file instead of saving it automatically.',
      url
    }, null, 2);
    els.requestMeta.textContent = '302 redirect sent to a new tab';
    addActivity('Redirect opened', item.path);
    setStatus('Media redirect opened. The destination browser decides whether to play or save the file.');
    setTab('response');
    return;
  }
  els.runSelected.disabled = true; setStatus(`Requesting ${item.path}.`);
  const started = performance.now();
  try {
    const response = await fetch(url);
    const text = await response.text();
    const payload = parsePayload(text);
    const ms = Math.round(performance.now() - started);
    els.responseBox.textContent = JSON.stringify(payload, null, 2);
    els.requestMeta.textContent = `${response.status} | ${ms} ms | ${resultMeta(payload)}`;
    addActivity(response.ok ? 'Request complete' : 'Request returned an error', `${response.status} ${item.path} | ${ms} ms | ${resultMeta(payload)}`);
    setStatus(`${item.name} completed with HTTP ${response.status}.`);
  } catch (error) {
    const ms = Math.round(performance.now() - started);
    els.responseBox.textContent = JSON.stringify({ error: { code: 'network_error', message: error.message } }, null, 2);
    els.requestMeta.textContent = `Network error | ${ms} ms`;
    addActivity('Request failed', `${item.path} | ${error.message}`); setStatus(`Request failed: ${error.message}`);
  } finally { els.runSelected.disabled = false; setTab('response'); }
}

function openStream() {
  const item = state.selected; const strategy = strategyFor(item);
  if (!item.key || strategy.mode === 'personal') { setStatus('This endpoint requires a customer-authorized provider and cannot be opened as a shared stream.'); return; }
  closeStream();
  const [domain, endpoint] = item.key.split(':');
  const url = new URL(`${normalizedBaseUrl(els.baseUrl.value)}/live/stream`);
  url.searchParams.set('domain', domain); url.searchParams.set('endpoint', endpoint);
  for (const input of els.params.querySelectorAll('input[data-param]')) if (input.value.trim()) url.searchParams.set(input.dataset.param, input.value.trim());
  state.stream = new EventSource(url);
  els.openStream.classList.add('hidden'); els.closeStream.classList.remove('hidden');
  state.stream.addEventListener('ready', (event) => { const payload = parsePayload(event.data); els.responseBox.textContent = JSON.stringify(payload, null, 2); addActivity('Stream ready', `${item.key} | ${strategy.mode}`); setStatus(`Listening for ${item.name} updates.`); });
  state.stream.addEventListener('update', (event) => { const payload = parsePayload(event.data); els.responseBox.textContent = JSON.stringify(payload, null, 2); addActivity('Stream update', `${item.key} | ${formatTime(payload.observed_at || new Date())}`); });
  state.stream.onerror = () => { addActivity('Stream connection issue', `${item.key} | browser will retry while the stream remains open`); setStatus('Live stream connection needs attention; browser retry is active.'); };
  setTab('response');
}

function closeStream() {
  if (state.stream) { state.stream.close(); state.stream = null; addActivity('Stream closed', 'Live event connection closed.'); }
  els.openStream?.classList.remove('hidden'); els.closeStream?.classList.add('hidden');
}

function addActivity(title, detail) {
  state.activity.unshift({ title, detail, at: new Date().toLocaleTimeString() }); state.activity = state.activity.slice(0, 50);
  els.activityBox.replaceChildren();
  for (const item of state.activity) { const row = document.createElement('div'); row.className = 'activityItem'; const heading = document.createElement('strong'); heading.textContent = `${item.at} | ${item.title}`; const body = document.createElement('p'); body.textContent = item.detail; row.append(heading, body); els.activityBox.append(row); }
}

function setTab(tabName) {
  document.querySelectorAll('.tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.tab === tabName));
  els.responseBox.classList.toggle('hidden', tabName !== 'response'); els.activityBox.classList.toggle('hidden', tabName !== 'activity'); els.curlBox.classList.toggle('hidden', tabName !== 'curl');
}

function visibleEndpoints() {
  return endpoints.filter((item) => { const strategy = strategyFor(item); const matchMode = state.mode === 'all' || strategy.mode === state.mode; const haystack = `${item.group} ${item.name} ${item.path} ${item.key || ''}`.toLowerCase(); return matchMode && haystack.includes(state.query); });
}

function requestUrl(item) {
  const base = normalizedBaseUrl(els.baseUrl.value); const direct = new URL(`${base}${item.path}`);
  for (const input of els.params.querySelectorAll('input[data-param]')) if (input.value.trim()) direct.searchParams.set(input.dataset.param, input.value.trim());
  if (item.public) return direct.toString();
  return `${base}/dashboard/proxy?target=${encodeURIComponent(`${direct.pathname}${direct.search}`)}`;
}

function renderCurl() { els.curlBox.textContent = `curl "${requestUrl(state.selected)}"`; }
function strategyFor(item) { return state.strategies.get(item.key) || { mode: item.public ? 'refresh' : 'refresh', freshnessSeconds: 60 }; }
function healthFor(item) { return state.health.get(item.path) || { status: item.retired ? 'retired' : 'not_checked', lastStatusCode: item.retired ? 410 : null }; }
function endpointSourceLabel(strategy) { if (strategy.mode === 'personal') return 'Customer-authorized only'; if (strategy.mode !== 'stream') return 'Shared data-plane policy'; return state.source?.connected ? 'Event source connected' : 'Awaiting event source'; }
function deliveryLabel(mode) { return ({ stream: 'Event-backed stream', snapshot: 'Current materialized state', refresh: 'Shared scheduled refresh', personal: 'Customer-authorized request' })[mode] || 'Shared scheduled refresh'; }
function freshnessLabel(strategy) { if (strategy.mode === 'stream') return 'Event-driven; retained up to 24 h'; if (strategy.mode === 'personal') return 'No shared materialization'; return `Target refresh: ${strategy.freshnessSeconds || 60} s`; }
function resultMeta(payload) { const meta = payload?.meta; if (!meta) return 'no response metadata'; const parts = []; if (meta.cache) parts.push(`cache ${meta.cache}`); if (meta.mode) parts.push(`mode ${meta.mode}`); if (meta.source_event_at) parts.push(`event ${formatTime(meta.source_event_at)}`); return parts.join(' | ') || 'response metadata'; }
function setStatus(message) { els.statusLine.textContent = message; }
function normalizedBaseUrl(value) { return String(value || window.location.origin).trim().replace(/\/$/, ''); }
function fetchJson(url) { return fetch(url).then(async (response) => { const payload = await response.json(); if (!response.ok) throw new Error(payload?.error?.message || `HTTP ${response.status}`); return payload; }); }
function parsePayload(value) { try { return typeof value === 'string' ? JSON.parse(value) : value; } catch { return { raw: value }; } }
function formatTime(value) { const date = new Date(value); return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleTimeString(); }
function capitalize(value) { return value.charAt(0).toUpperCase() + value.slice(1); }
function endpoint(group, name, path, key, params, options = {}) { return { group, name, path, key, params, public: false, ...options }; }
function system(name, path) { return { group: 'System', name, path, key: null, params: {}, public: true }; }
