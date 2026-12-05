import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import puppeteer from 'puppeteer';

const outputPath = resolve(process.env.ACCOUNT_STORE_PATH || 'sessions/onboarding/accounts.json');
const browserURL = process.env.X_CHROME_DEBUG_URL
  || `http://127.0.0.1:${process.env.X_CHROME_DEBUG_PORT || 9222}`;
const existingStorePath = resolve(process.env.EXISTING_ACCOUNT_STORE_PATH || 'sessions/accounts.json');
const existingStore = JSON.parse(await readFile(existingStorePath, 'utf8'));
const token = process.env.X_AUTHORIZATION_BEARER
  || process.env.GRAPHQL_BEARER_TOKEN
  || existingStore.accounts?.find((account) => account.authorization)?.authorization;
if (!token) throw new Error('X bearer configuration is unavailable.');

const browser = await puppeteer.connect(await connectionFor(browserURL));
try {
  const pages = await browser.pages();
  const candidates = pages.filter((candidate) => /^https:\/\/(?:www\.)?x\.com\//i.test(candidate.url()));
  if (!candidates.length) throw new Error('No signed-in X page is attached.');

  // A browser part-way through onboarding has several x.com tabs, and the login
  // tab reports only its pre-authentication cookies. Taking the first tab that
  // happens to match reads that one and declares the profile unauthenticated,
  // so every tab is examined and the one actually holding the session wins.
  let page;
  let cookies;
  let cookieMap;
  for (const candidate of candidates) {
    const found = await candidate.cookies('https://x.com');
    const map = Object.fromEntries(found.map((cookie) => [cookie.name, cookie.value]));
    if (map.auth_token && map.ct0 && map.twid) {
      page = candidate;
      cookies = found;
      cookieMap = map;
      break;
    }
  }
  if (!page) {
    throw new Error(`The attached X profile is not fully authenticated (checked ${candidates.length} x.com tab(s)).`);
  }

  const accountKey = createHash('sha256')
    .update(cookieMap.twid || cookieMap.auth_token)
    .digest('hex')
    .slice(0, 16);
  const account = {
    accountKey,
    authorization: token.startsWith('Bearer ') ? token : `Bearer ${token}`,
    csrfToken: cookieMap.ct0,
    cookieString: cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; '),
    userAgent: await capturedUserAgent(page),
    // Record the profile's real locale instead of one fixed value for every
    // account: identical languages across the pool cluster the accounts.
    // navigator.languages normally holds bare tags, but a profile launched with
    // --accept-lang="en-GB,en;q=0.9" reports the q-value inside the tag, and
    // appending another one produced "en-GB,en;q=0.9;q=0.9". No real Chrome ever
    // sends that, so the header meant to make an account look ordinary was the
    // one thing marking it out. Strip whatever is there and build the q-values
    // here, from the tag order alone.
    acceptLanguage: process.env.X_ACCEPT_LANGUAGE
      || await page.evaluate(() => {
        const tags = [...new Set((navigator.languages || [])
          .map((tag) => String(tag).split(';')[0].trim())
          .filter(Boolean))];
        if (!tags.length) return null;
        return tags
          .map((tag, index) => (index ? `${tag};q=${(1 - index * 0.1).toFixed(1)}` : tag))
          .join(',');
      })
      || 'en-US,en;q=0.9',
    authType: 'OAuth2Session',
    clientLanguage: process.env.X_CLIENT_LANGUAGE
      || await page.evaluate(() => navigator.language?.split('-')[0] || null)
      || 'en',
    operationNames: [],
    excludedOperationNames: [],
    profileDir: process.env.X_ATTACH_USER_DATA_DIR,
    profileDirectory: process.env.X_ATTACH_PROFILE_DIRECTORY || 'Default',
    source: 'attached_chrome',
    refreshedAt: Date.now()
  };

  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify({ accounts: [account], updatedAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
  console.log(JSON.stringify({ ok: true, accounts: 1, accountKey }));
} finally {
  await browser.disconnect();
}


// A capture is the one chance to get the fingerprint right. A headless agent
// here would be stored and sent to X forever, so it is refused outright rather
// than quietly rewritten: the profile needs signing in again, visibly.
async function capturedUserAgent(page) {
  const userAgent = await page.evaluate(() => navigator.userAgent);
  if (/Headless/i.test(userAgent || '')) {
    throw new Error(`This profile reports a headless browser (${userAgent}). Sign in again with a visible Chrome window; a headless session gets the account suspended.`);
  }
  return userAgent;
}


// Chrome binds DevTools to 127.0.0.1 whatever --remote-debugging-address says,
// and the websocket URL it advertises names that same loopback address. Reached
// from another container that URL points at the caller's own localhost, so the
// host is rewritten to the one we actually dialled. A local debug URL is used
// unchanged.
async function connectionFor(url) {
  const target = new URL(url);
  if (['127.0.0.1', 'localhost', '::1'].includes(target.hostname)) return { browserURL: url };
  const response = await fetch(new URL('/json/version', target), { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`Chrome DevTools at ${url} returned HTTP ${response.status}.`);
  const advertised = (await response.json()).webSocketDebuggerUrl;
  if (!advertised) throw new Error(`Chrome DevTools at ${url} advertised no websocket endpoint.`);
  const endpoint = new URL(advertised);
  endpoint.hostname = target.hostname;
  endpoint.port = target.port;
  return { browserWSEndpoint: endpoint.toString() };
}
