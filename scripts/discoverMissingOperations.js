import puppeteer from 'puppeteer';

import { operationFromRequest } from '../src/browser/graphqlDiscovery.js';
import { parseProfileSpec } from '../src/browser/chromeProfiles.js';
import { upsertXGraphQLOperation } from '../src/services/xGraphqlProvider.js';

const missing = new Set([
  'UsersByRestIds',
  'QuoteTweets',
  'ListSearchTimeline',
  'OrganizationAffiliates',
  'UserBusinessProfileTeamTimeline',
  'Followers',
  'UserTweetsAndReplies'
]);

const profileSpec = process.env.X_TARGET_PROFILE_DIR || process.env.X_BROWSER_PROFILE_DIRS?.split(',')[0] || 'sessions/chrome-attach';
const profile = parseProfileSpec(profileSpec);
const operations = new Map();

const browser = process.env.X_CHROME_DEBUG_URL
  ? await puppeteer.connect({ browserURL: process.env.X_CHROME_DEBUG_URL })
  : await puppeteer.launch({
    headless: process.env.X_BROWSER_HEADLESS !== 'false',
    channel: process.env.X_BROWSER_CHANNEL || undefined,
    executablePath: process.env.X_BROWSER_EXECUTABLE_PATH || undefined,
    userDataDir: profile.userDataDir,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
      ...(profile.profileDirectory ? [`--profile-directory=${profile.profileDirectory}`] : [])
    ]
  });

const page = await browser.newPage();
page.setDefaultTimeout(Number(process.env.X_TARGET_DISCOVERY_TIMEOUT_MS || 15000));
await page.evaluateOnNewDocument(() => {
  Object.defineProperty(navigator, 'webdriver', {
    get: () => undefined
  });
});

page.on('request', (request) => {
  const operation = operationFromRequest(request.url(), request.headers(), request.postData());
  if (operation) {
    operations.set(operation.operationName, operation);
  }
});

try {
  await visit('https://x.com/CBSSportsGolazo/status/2049244695218340159/quotes');
  await visit('https://x.com/i/communities/2039269294920618048/topics');
  await visit('https://x.com/i/communities/2039269294920618048/search');
  await visit('https://x.com/i/lists/search?q=openai');
  await visit('https://x.com/search?q=openai&src=typed_query&f=list');
  await visit('https://x.com/OpenAI/affiliates');
  await visit('https://x.com/CBSSportsGolazo/followers');
  await visit('https://x.com/CBSSportsGolazo/with_replies');
  await visit('https://x.com/i/verified-orgs/4398626122/affiliates');
  await typeahead('https://x.com/explore', 'openai');
  await typeahead('https://x.com/search?q=o&src=typed_query', 'openai');
} finally {
  await page.close().catch(() => {});
  if (process.env.X_CHROME_DEBUG_URL) {
    await browser.disconnect().catch(() => {});
  } else {
    await browser.close().catch(() => {});
  }
}

const imported = [];
for (const operation of operations.values()) {
  if (missing.has(operation.operationName)) {
    await upsertXGraphQLOperation(operation);
    imported.push({
      operationName: operation.operationName,
      queryId: operation.queryId,
      source: operation.source,
      discoveredAt: operation.discoveredAt
    });
  }
}

console.log(JSON.stringify({
  seen: Array.from(operations.keys()).sort(),
  imported
}, null, 2));

async function visit(url) {
  await page.goto(url, {
    waitUntil: 'domcontentloaded',
    timeout: Number(process.env.BROWSER_NAVIGATION_TIMEOUT_MS || 30000)
  }).catch(() => {});
  await settle();
  await page.mouse.wheel({ deltaY: 1200 }).catch(() => {});
  await settle();
}

async function typeahead(url, text) {
  await visit(url);
  const selectors = [
    '[data-testid="SearchBox_Search_Input"]',
    'input[aria-label="Search query"]',
    'input[placeholder="Search"]',
    'input'
  ];
  for (const selector of selectors) {
    const input = await page.$(selector).catch(() => null);
    if (!input) continue;
    await input.click({ clickCount: 3 }).catch(() => {});
    await page.keyboard.press('Backspace').catch(() => {});
    await page.keyboard.type(text, { delay: 80 }).catch(() => {});
    await settle();
    return;
  }
}

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, Number(process.env.X_TARGET_DISCOVERY_SETTLE_MS || 3000)));
}
