import { Agent, request } from 'undici';

const baseUrl = process.env.RAW_STRESS_BASE_URL || 'http://127.0.0.1:3101';
const stages = parseStages(process.env.RAW_STRESS_STAGES || '1,10,30,60,90');
const timeoutMs = positiveInteger(process.env.RAW_STRESS_TIMEOUT_MS, 20_000);
const pauseMs = nonNegativeInteger(process.env.RAW_STRESS_STAGE_PAUSE_MS, 3_000);
const outputPath = process.env.RAW_STRESS_OUTPUT || '';
const apiKey = process.env.RAW_STRESS_API_KEY || '';
const onlyFreshMetadata = process.env.RAW_STRESS_ONLY_FRESH_METADATA === 'true';
const skipAllEndpoints = process.env.RAW_STRESS_SKIP_ALL_ENDPOINTS === 'true';
const sequential = process.env.RAW_STRESS_SEQUENTIAL === 'true';
const bypassCache = process.env.RAW_STRESS_BYPASS_CACHE !== 'false';
const sequentialDelayMs = nonNegativeInteger(process.env.RAW_STRESS_SEQUENTIAL_DELAY_MS, 500);

const endpoints = [
  endpoint('Users', '/user/info', { username: 'elonmusk' }),
  endpoint('Users', '/user/by-username', { username: 'elonmusk' }),
  endpoint('Users', '/users/by-ids', { user_ids: '44196397,783214' }, { expectedUnavailable: true }),
  endpoint('Users', '/user/timeline', { user_id: '44196397', count: '20' }),
  endpoint('Users', '/user/replies', { user_id: '44196397', count: '20' }),
  endpoint('Users', '/user/replies-v2', { user_id: '44196397', count: '20' }),
  endpoint('Users', '/user/media', { user_id: '44196397', count: '20' }),
  endpoint('Users', '/user/tweets', { user_id: '44196397', count: '20' }),
  endpoint('Users', '/user/followings', { user_id: '44196397', count: '20' }),
  endpoint('Users', '/user/following-ids', { user_id: '44196397' }),
  endpoint('Users', '/user/followers', { user_id: '44196397', count: '20' }),
  endpoint('Users', '/user/verified-followers', { user_id: '44196397', count: '20' }),
  endpoint('Users', '/user/followers-ids', { user_id: '44196397' }),
  endpoint('Users', '/user/following', { user_id: '44196397', count: '20' }),
  endpoint('Users', '/user/highlights', { user_id: '44196397' }),
  endpoint('Users', '/user/about', { username: 'elonmusk' }),
  endpoint('Posts', '/tweet/info', { tweet_id: '2049244695218340159' }),
  endpoint('Posts', '/post/comments', { tweet_id: '2049244695218340159' }),
  endpoint('Posts', '/post/comments-v2', { tweet_id: '2049244695218340159' }),
  endpoint('Posts', '/tweet/thread', { tweet_id: '2049244695218340159' }),
  endpoint('Posts', '/post/quotes', { tweet_id: '2049244695218340159' }, { freshMetadata: true }),
  endpoint('Posts', '/post/retweets', { tweet_id: '2049244695218340159', count: '20' }),
  endpoint('Posts', '/tweet/retweets', { tweet_id: '2049244695218340159', count: '20' }),
  endpoint('Posts', '/tweet/media', { tweet_id: '2049244695218340159' }),
  endpoint('Media', '/posts/media', { tweet_id: '2049244695218340159' }),
  endpoint('Posts', '/post/details-v2', { tweet_id: '2049244695218340159' }),
  endpoint('Posts', '/posts/details-by-ids', {
    tweet_ids: '2049244695218340159,2055203046641008948'
  }),
  endpoint('Posts', '/posts/details-by-ids-v2', {
    tweet_ids: '2049244695218340159,2055203046641008948'
  }),
  endpoint('Explore', '/explore/search-twitter', { q: 'football', count: '20' }, { freshMetadata: true }),
  endpoint('Explore', '/explore/search-twitter-v2', { q: 'football', count: '20' }, { freshMetadata: true }),
  endpoint('Explore', '/explore/search-twitter-v3', { q: 'football', count: '20' }, { freshMetadata: true }),
  endpoint('Explore', '/search', { q: 'football', count: '20' }, { freshMetadata: true }),
  endpoint('Explore', '/explore/autocomplete', { q: 'foot' }),
  endpoint('Explore', '/explore/page'),
  endpoint('Explore', '/trends'),
  endpoint('Explore', '/timeline/home'),
  endpoint('Explore', '/timeline/pinned'),
  endpoint('Explore', '/timeline/generic', {
    timeline_id: 'VGltZWxpbmU6DAC2CwABAAAACHRyZW5kaW5nAAA=',
    count: '20'
  }),
  endpoint('Spaces', '/spaces/info', { space_id: '1kKzDMYqpYZJv' }),
  endpoint('Spaces', '/spaces/live-video-status', { video_id: '28_2057050869175361536' }),
  endpoint('Spaces', '/live-video/status', { video_id: '28_2057050869175361536' }),
  endpoint('Organization', '/organization/affiliates', { username: 'x' }),
  endpoint('Lists', '/list/search', { q: 'news' }),
  endpoint('Lists', '/list/details', { list_id: '84839422' }),
  endpoint('Lists', '/list/timeline', { list_id: '84839422', count: '20' }),
  endpoint('Lists', '/list/followers', { list_id: '84839422', count: '20' }),
  endpoint('Lists', '/list/members', { list_id: '84839422', count: '20' }),
  endpoint('Community', '/community/search', { q: 'football', count: '20' }),
  endpoint('Community', '/community/explore'),
  endpoint('Community', '/community/topics', {
    community_id: '2039269294920618048'
  }, { expectedUnavailable: true }),
  endpoint('Community', '/community/posts', {
    community_id: '2039269294920618048',
    count: '20'
  }),
  endpoint('Community', '/community/timeline', {
    community_id: '2039269294920618048',
    count: '20'
  }),
  endpoint('Community', '/community/popular'),
  endpoint('Community', '/community/members', { community_id: '2039269294920618048' }),
  endpoint('Community', '/community/members-v2', { community_id: '2039269294920618048' }),
  endpoint('Community', '/community/moderators', { community_id: '2039269294920618048' }),
  endpoint('Community', '/community/tweets', {
    community_id: '2039269294920618048',
    count: '20'
  }),
  endpoint('Community', '/community/about', { community_id: '2039269294920618048' }),
  endpoint('Community', '/community/details', { community_id: '2039269294920618048' }),
  endpoint('Jobs', '/jobs/locations', { q: 'san francisco' }),
  endpoint('Jobs', '/jobs/search', { q: 'engineer', location: 'remote' }),
  endpoint('Jobs', '/jobs/details', { job_id: '1882776091636764673' }),
  endpoint('Trends', '/trends/locations'),
  endpoint('Trends', '/trends/by-location', { woeid: '1' })
];

const agent = new Agent({
  connections: positiveInteger(process.env.RAW_STRESS_CONNECTIONS, 120),
  pipelining: 1,
  keepAliveTimeout: 30_000,
  keepAliveMaxTimeout: 60_000
});
const activeEndpoints = onlyFreshMetadata
  ? endpoints.filter((item) => item.freshMetadata)
  : endpoints;

const report = {
  generatedAt: new Date().toISOString(),
  baseUrl,
  cacheBypass: bypassCache,
  sequential,
  stages: [],
  allEndpoints: null,
  endpointCount: activeEndpoints.length,
  expectedUnavailable: endpoints.filter((item) => item.expectedUnavailable).map((item) => item.path),
  unverifiedFixtures: endpoints.filter((item) => item.fixtureUnverified).map((item) => item.path),
  freshMetadataEndpoints: endpoints.filter((item) => item.freshMetadata).map((item) => item.path)
};

try {
  for (let stageIndex = 0; stageIndex < stages.length; stageIndex += 1) {
    const concurrency = stages[stageIndex];
    const selected = Array.from(
      { length: concurrency },
      (_, index) => activeEndpoints[(stageIndex * 7 + index) % activeEndpoints.length]
    );
    const result = await runBurst(`stage-${concurrency}`, selected);
    report.stages.push({ concurrency, ...result });
    printBurst(`Stage ${concurrency}`, result);
    if (pauseMs > 0 && stageIndex < stages.length - 1) await sleep(pauseMs);
  }

  if (!skipAllEndpoints) {
    if (pauseMs > 0) await sleep(pauseMs);
    report.allEndpoints = await runBurst('all-endpoints', activeEndpoints);
    printBurst('All endpoints simultaneously', report.allEndpoints);
  }

  if (outputPath) {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(`Report written to ${outputPath}`);
  } else {
    console.log(JSON.stringify(report, null, 2));
  }
} finally {
  await agent.close();
}

async function runBurst(label, selectedEndpoints) {
  const burstStartedAt = performance.now();
  const runId = `${Date.now()}-${label}`;
  const results = [];
  if (sequential) {
    for (let index = 0; index < selectedEndpoints.length; index += 1) {
      results.push(await callEndpoint(selectedEndpoints[index], `${runId}-${index}`, burstStartedAt));
      if (sequentialDelayMs > 0 && index < selectedEndpoints.length - 1) await sleep(sequentialDelayMs);
    }
  } else {
    results.push(...await Promise.all(selectedEndpoints.map((item, index) => callEndpoint(
      item,
      `${runId}-${index}`,
      burstStartedAt
    ))));
  }
  const elapsedMs = performance.now() - burstStartedAt;
  return summarize(results, elapsedMs);
}

async function callEndpoint(item, requestId, burstStartedAt) {
  const url = new URL(item.path, baseUrl);
  for (const [name, value] of Object.entries(item.params)) url.searchParams.set(name, value);
  if (bypassCache) url.searchParams.set('_raw_stress', requestId);
  const startedAt = performance.now();

  try {
    const response = await request(url, {
      method: 'GET',
      dispatcher: agent,
      headers: apiKey ? { 'x-api-key': apiKey } : undefined,
      headersTimeout: timeoutMs,
      bodyTimeout: timeoutMs
    });
    const body = await response.body.text();
    const payload = safeJson(body);
    return {
      group: item.group,
      path: item.path,
      expectedUnavailable: item.expectedUnavailable,
      fixtureUnverified: item.fixtureUnverified,
      freshMetadata: item.freshMetadata,
      statusCode: response.statusCode,
      ok: response.statusCode >= 200 && response.statusCode < 300,
      latencyMs: round(performance.now() - startedAt),
      completedAtMs: round(performance.now() - burstStartedAt),
      cache: payload?.meta?.cache || 'none',
      errorCode: payload?.error?.code || null,
      errorMessage: payload?.error?.message || null,
      bytes: Buffer.byteLength(body)
    };
  } catch (error) {
    return {
      group: item.group,
      path: item.path,
      expectedUnavailable: item.expectedUnavailable,
      fixtureUnverified: item.fixtureUnverified,
      freshMetadata: item.freshMetadata,
      statusCode: 0,
      ok: false,
      latencyMs: round(performance.now() - startedAt),
      completedAtMs: round(performance.now() - burstStartedAt),
      cache: 'none',
      errorCode: error.code || error.name,
      errorMessage: error.message,
      bytes: 0
    };
  }
}

function summarize(results, elapsedMs) {
  const measured = results.filter((item) => !item.expectedUnavailable && !item.fixtureUnverified);
  const successes = measured.filter((item) => item.ok);
  const failures = measured.filter((item) => !item.ok);
  const latencies = measured.map((item) => item.latencyMs).sort((a, b) => a - b);
  const failureOrder = [...failures].sort((a, b) => a.completedAtMs - b.completedAtMs);
  const successOrder = [...successes].sort((a, b) => a.completedAtMs - b.completedAtMs);

  return {
    elapsedMs: round(elapsedMs),
    attempted: results.length,
    measured: measured.length,
    successful: successes.length,
    failed: failures.length,
    successRate: percentage(successes.length, measured.length),
    throughputPerSecond: round(results.length / (elapsedMs / 1000)),
    latencyMs: {
      average: average(latencies),
      p50: percentile(latencies, 0.50),
      p90: percentile(latencies, 0.90),
      p95: percentile(latencies, 0.95),
      max: round(latencies.at(-1) || 0)
    },
    statusCounts: countBy(measured, (item) => item.statusCode),
    errors: countBy(failures, (item) => item.errorCode || `HTTP_${item.statusCode}`),
    cacheCounts: countBy(results, (item) => item.cache),
    firstFailure: failureOrder[0] || null,
    lastSuccess: successOrder.at(-1) || null,
    failureOrder,
    excluded: results.filter((item) => item.expectedUnavailable || item.fixtureUnverified),
    endpoints: results
  };
}

function printBurst(name, result) {
  console.log(JSON.stringify({
    name,
    attempted: result.attempted,
    measured: result.measured,
    successful: result.successful,
    failed: result.failed,
    successRate: result.successRate,
    elapsedMs: result.elapsedMs,
    throughputPerSecond: result.throughputPerSecond,
    latencyMs: result.latencyMs,
    statusCounts: result.statusCounts,
    errors: result.errors,
    cacheCounts: result.cacheCounts,
    firstFailure: result.firstFailure && pickResult(result.firstFailure),
    lastSuccess: result.lastSuccess && pickResult(result.lastSuccess),
    excluded: result.excluded.map(pickResult)
  }, null, 2));
}

function pickResult(item) {
  return {
    path: item.path,
    statusCode: item.statusCode,
    errorCode: item.errorCode,
    latencyMs: item.latencyMs,
    completedAtMs: item.completedAtMs
  };
}

function endpoint(group, path, params = {}, options = {}) {
  return { group, path, params, ...options };
}

function safeJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function parseStages(value) {
  const parsed = value.split(',').map((item) => Number(item.trim()));
  if (parsed.some((item) => !Number.isInteger(item) || item <= 0)) {
    throw new Error('RAW_STRESS_STAGES must be a comma-separated list of positive integers.');
  }
  return parsed;
}

function countBy(items, keyFn) {
  return items.reduce((counts, item) => {
    const key = String(keyFn(item));
    counts[key] = (counts[key] || 0) + 1;
    return counts;
  }, {});
}

function average(values) {
  if (values.length === 0) return 0;
  return round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

function percentile(values, fraction) {
  if (values.length === 0) return 0;
  const index = Math.min(values.length - 1, Math.ceil(values.length * fraction) - 1);
  return round(values[index]);
}

function percentage(value, total) {
  return total === 0 ? 0 : round((value / total) * 100);
}

function positiveInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function nonNegativeInteger(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

function round(value) {
  return Math.round(value * 100) / 100;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
