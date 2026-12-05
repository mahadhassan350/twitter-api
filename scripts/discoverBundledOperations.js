import puppeteer from 'puppeteer';
import { upsertXGraphQLOperation } from '../src/services/xGraphqlProvider.js';

const browserURL = process.env.X_CHROME_DEBUG_URL || 'http://127.0.0.1:9222';
const targets = new Set(
  (process.env.X_BUNDLED_OPERATION_TARGETS || 'UsersByRestIds,CommunityTopicsTimeline')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
);

const browser = await puppeteer.connect({ browserURL });
const page = await browser.newPage();

try {
  await page.goto('https://x.com/home', {
    waitUntil: 'domcontentloaded',
    timeout: Number(process.env.BROWSER_NAVIGATION_TIMEOUT_MS || 20_000)
  }).catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 5000));
  if (targets.has('CommunityTopicsTimeline')) {
    await page.goto('https://x.com/i/communities/2039269294920618048/topics', {
      waitUntil: 'domcontentloaded',
      timeout: Number(process.env.BROWSER_NAVIGATION_TIMEOUT_MS || 20_000)
    }).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }

  const operations = await page.evaluate((targetNames) => {
    const targetSet = new Set(targetNames);
    const chunks = globalThis.webpackChunk_twitter_responsive_web;
    if (!Array.isArray(chunks)) return [];

    let webpackRequire;
    chunks.push([[`codex-discovery-${Date.now()}`], {}, (runtime) => {
      webpackRequire = runtime;
    }]);
    if (!webpackRequire?.c) return [];

    const found = new Map();
    const inspect = (candidate) => {
      if (!candidate || typeof candidate !== 'object') return;
      try {
        if (targetSet.has(candidate.operationName) && candidate.queryId) {
          found.set(candidate.operationName, {
            operationName: candidate.operationName,
            queryId: candidate.queryId,
            operationType: candidate.operationType,
            metadata: candidate.metadata || null
          });
        }
      } catch {}
    };

    for (const module of Object.values(webpackRequire.c)) {
      const exported = module?.exports;
      inspect(exported);
      inspect(exported?.default);
    }
    return Array.from(found.values());
  }, Array.from(targets));

  const imported = [];
  if (process.env.X_BUNDLED_OPERATION_PERSIST === 'true') {
    for (const operation of operations) {
      const template = bundledTemplate(operation);
      if (template && await upsertXGraphQLOperation(template)) {
        imported.push({ operationName: template.operationName, queryId: template.queryId });
      }
    }
  }

  console.log(JSON.stringify({ targets: Array.from(targets), operations, imported }, null, 2));
} finally {
  await page.close().catch(() => {});
  await browser.disconnect().catch(() => {});
}

function bundledTemplate(operation) {
  if (!['UsersByRestIds', 'UserByRestId'].includes(operation.operationName)) return null;
  const enabledFeatures = new Set([
    'profile_label_improvements_pcf_label_in_post_enabled',
    'responsive_web_graphql_timeline_navigation_enabled'
  ]);
  return {
    operationName: operation.operationName,
    queryId: operation.queryId,
    variables: operation.operationName === 'UsersByRestIds'
      ? { userIds: ['44196397', '783214'] }
      : { userId: '44196397' },
    features: Object.fromEntries(
      (operation.metadata?.featureSwitches || []).map((name) => [name, enabledFeatures.has(name)])
    ),
    fieldToggles: Object.fromEntries(
      (operation.metadata?.fieldToggles || []).map((name) => [name, name === 'withAuxiliaryUserLabels'])
    ),
    headers: { referer: 'https://x.com/home' },
    source: 'bundled_operation_discovery',
    discoveredAt: new Date().toISOString()
  };
}
