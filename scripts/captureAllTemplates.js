// Ground truth for every operation the API depends on, taken from a real
// signed-in browser: the query ID X actually uses, the feature set it actually
// sends, whether the request carries x-client-transaction-id, and the status X
// returns. Read-only navigation; no actions are taken on the account.
//
//   PROFILE_DIR=<a signed-in chrome profile> node scripts/captureAllTemplates.js
//
// Secrets are never written: cookies and auth headers are recorded as presence
// and length only. Output goes to OUT (default reports/browser-templates.json).
import puppeteer from 'puppeteer';
import { writeFile } from 'node:fs/promises';

const profileDir = process.env.PROFILE_DIR;
if (!profileDir) throw new Error('Set PROFILE_DIR to a signed-in Chrome profile.');
const out = process.env.OUT || 'reports/browser-templates.json';
const handle = process.env.HANDLE || 'NASA';
const settleMs = Number(process.env.SETTLE_MS || 7000);
const SENSITIVE = new Set(['cookie', 'authorization', 'x-csrf-token', 'x-guest-token']);

const browser = await puppeteer.launch({
  headless: process.env.HEADLESS === 'true',
  executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  userDataDir: profileDir,
  args: ['--no-first-run', '--no-default-browser-check', '--new-window']
});
const page = await browser.newPage();

const operations = new Map();
const pending = new Map();

page.on('request', request => {
  const match = /\/i\/api\/graphql\/([^/]+)\/([^/?]+)/.exec(request.url());
  if (!match) return;
  const [, queryId, operationName] = match;
  const headers = request.headers();
  const url = new URL(request.url());
  const safeHeaders = {};
  for (const [key, value] of Object.entries(headers)) {
    safeHeaders[key.toLowerCase()] = SENSITIVE.has(key.toLowerCase())
      ? `<present len=${String(value).length}>` : value;
  }
  const record = {
    operationName,
    queryId,
    transactionHeader: Boolean(headers['x-client-transaction-id'] || headers['X-Client-Transaction-Id']),
    method: request.method(),
    variables: safeJson(url.searchParams.get('variables')),
    features: safeJson(url.searchParams.get('features')),
    fieldToggles: safeJson(url.searchParams.get('fieldToggles')),
    headerNames: Object.keys(headers).map(name => name.toLowerCase()).sort(),
    headers: safeHeaders,
    seenOn: []
  };
  pending.set(request.url(), record);
  // Last writer wins per operation: later pages tend to send richer variables.
  const existing = operations.get(operationName);
  record.seenOn = existing ? [...existing.seenOn] : [];
  operations.set(operationName, record);
});

page.on('response', async response => {
  const record = pending.get(response.url());
  if (!record) return;
  pending.delete(response.url());
  record.status = response.status();
  if (record.operationName === 'UserTweets' && !globalThis.__tweetId) {
    try {
      const body = await response.json();
      globalThis.__tweetId = findTweetId(body);
    } catch { /* not readable */ }
  }
});

function safeJson(raw) {
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return raw; }
}

function findTweetId(node, depth = 0) {
  if (!node || depth > 12) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findTweetId(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof node !== 'object') return null;
  if (node.__typename === 'Tweet' && /^\d{15,20}$/.test(node.rest_id || '')) return node.rest_id;
  for (const value of Object.values(node)) {
    const found = findTweetId(value, depth + 1);
    if (found) return found;
  }
  return null;
}

async function visit(label, url) {
  const before = new Set(operations.keys());
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await new Promise(resolve => setTimeout(resolve, settleMs));
    await page.mouse.wheel({ deltaY: 1400 }).catch(() => {});
    await new Promise(resolve => setTimeout(resolve, 2500));
  } catch (error) {
    console.log(JSON.stringify({ page: label, error: error.message?.slice(0, 90) }));
    return;
  }
  const added = [...operations.keys()].filter(name => !before.has(name));
  for (const name of [...operations.keys()]) {
    const record = operations.get(name);
    if (!record.seenOn.includes(label)) record.seenOn.push(label);
  }
  console.log(JSON.stringify({ page: label, newOperations: added }));
}

await visit('home', 'https://x.com/home');
await visit('profile', `https://x.com/${handle}`);
await visit('replies', `https://x.com/${handle}/with_replies`);
await visit('media', `https://x.com/${handle}/media`);
await visit('highlights', `https://x.com/${handle}/highlights`);
await visit('followers', `https://x.com/${handle}/followers`);
await visit('verified_followers', `https://x.com/${handle}/verified_followers`);
await visit('following', `https://x.com/${handle}/following`);
await visit('search', 'https://x.com/search?q=openai&src=typed_query');
await visit('search_people', 'https://x.com/search?q=openai&src=typed_query&f=user');
await visit('explore', 'https://x.com/explore');
await visit('communities', 'https://x.com/i/communities/explore');

const tweetId = globalThis.__tweetId;
if (tweetId) {
  await visit('tweet', `https://x.com/${handle}/status/${tweetId}`);
  await visit('quotes', `https://x.com/${handle}/status/${tweetId}/quotes`);
  await visit('retweets', `https://x.com/${handle}/status/${tweetId}/retweets`);
} else {
  console.log(JSON.stringify({ note: 'no tweet id captured; tweet pages skipped' }));
}

await browser.close();

const captured = [...operations.values()].sort((a, b) => a.operationName.localeCompare(b.operationName));
await writeFile(out, `${JSON.stringify({
  capturedAt: new Date().toISOString(),
  handle,
  tweetId: tweetId || null,
  operations: captured
}, null, 2)}\n`);

console.log(JSON.stringify({
  type: 'summary',
  operations: captured.length,
  withTransactionHeader: captured.filter(item => item.transactionHeader).length,
  nonOk: captured.filter(item => item.status && item.status >= 400)
    .map(item => `${item.operationName}:${item.status}`),
  out
}));
