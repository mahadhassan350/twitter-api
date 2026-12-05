import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import puppeteer from 'puppeteer';

import { refreshAccountFromBrowserProfile } from '../src/browser/accountSessionRefresher.js';
import { discoverGraphQLOperationsFromProfile } from '../src/browser/graphqlDiscovery.js';
import { persistAccounts, upsertAccount } from '../src/services/accountPool.js';
import { upsertXGraphQLOperation } from '../src/services/xGraphqlProvider.js';

const profileDir = resolve(process.env.X_BOOTSTRAP_PROFILE_DIR || 'sessions/x-profiles/account-1');
const loginUrl = process.env.X_BOOTSTRAP_URL || 'https://x.com/login';
const waitMs = Number(process.env.X_BOOTSTRAP_WAIT_MS || 180000);
const diagnosticsDir = resolve(process.env.X_BOOTSTRAP_DIAGNOSTICS_DIR || 'sessions/bootstrap-diagnostics');

if (process.env.X_BOOTSTRAP_CLEAN_PROFILE === 'true') {
  await rm(profileDir, { recursive: true, force: true });
}

await mkdir(profileDir, { recursive: true });
await mkdir(diagnosticsDir, { recursive: true });

console.log(JSON.stringify({
  action: 'open_browser',
  profileDir,
  loginUrl,
  waitMs,
  cleanProfile: process.env.X_BOOTSTRAP_CLEAN_PROFILE === 'true',
  message: 'Log in manually in the opened Chromium window. Credentials are not read by this script.'
}));

const browser = await puppeteer.launch({
  headless: false,
  channel: process.env.X_BOOTSTRAP_BROWSER_CHANNEL || undefined,
  executablePath: process.env.X_BOOTSTRAP_EXECUTABLE_PATH || undefined,
  userDataDir: profileDir,
  defaultViewport: null,
  args: [
    '--start-maximized',
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-blink-features=AutomationControlled'
  ]
});

let loginCompleted = false;
try {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'webdriver', {
      get: () => undefined
    });
  });
  await page.setUserAgent(process.env.X_BOOTSTRAP_USER_AGENT || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36');
  await page.setExtraHTTPHeaders({
    'accept-language': process.env.X_ACCEPT_LANGUAGE || 'en-US,en;q=0.9'
  });
  await page.goto(loginUrl, {
    waitUntil: 'domcontentloaded',
    timeout: Number(process.env.BROWSER_NAVIGATION_TIMEOUT_MS || 30000)
  });

  loginCompleted = await waitForLoginOrTimeout(page, waitMs);
} finally {
  await browser.close().catch(() => {});
}

if (!loginCompleted) {
  await writeDiagnostics(profileDir, diagnosticsDir);
  console.log(JSON.stringify({
    action: 'login_wait',
    ok: false,
    diagnosticsDir,
    message: 'Login was not detected before timeout or the browser window was closed. Check diagnostics for URL, title, and screenshot.'
  }));
  process.exit(1);
}

process.env.X_BROWSER_PROFILE_DIRS = profileDir;
process.env.X_BROWSER_HEADLESS = process.env.X_BROWSER_HEADLESS || 'true';
process.env.X_AUTHORIZATION_BEARER = process.env.X_AUTHORIZATION_BEARER || process.env.GRAPHQL_BEARER_TOKEN || defaultXBearer();

const account = await refreshAccountFromBrowserProfile(profileDir);
if (!account) {
  console.log(JSON.stringify({
    action: 'account_refresh',
    ok: false,
    message: 'No logged-in X cookies found. Re-run and complete login before the timeout.'
  }));
  process.exit(1);
}

upsertAccount(account);
await persistAccounts();

const operations = await discoverGraphQLOperationsFromProfile(profileDir);
for (const operation of operations) {
  await upsertXGraphQLOperation(operation);
}

console.log(JSON.stringify({
  action: 'bootstrap_complete',
  ok: true,
  profileDir,
  accountKey: account.accountKey,
  operations: operations.map((operation) => ({
    operationName: operation.operationName,
    queryId: operation.queryId
  }))
}, null, 2));

async function waitForLoginOrTimeout(page, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastUrl = '';

  while (Date.now() < deadline) {
    let cookies;
    try {
      cookies = await page.cookies('https://x.com');
    } catch {
      return false;
    }

    const names = new Set(cookies.map((cookie) => cookie.name));
    if (names.has('auth_token') && names.has('ct0')) {
      return true;
    }
    const currentUrl = page.url();
    if (currentUrl !== lastUrl) {
      lastUrl = currentUrl;
      console.log(JSON.stringify({
        action: 'login_progress',
        url: sanitizeUrl(currentUrl),
        title: await page.title().catch(() => '')
      }));
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  return false;
}

function defaultXBearer() {
  return 'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';
}

async function writeDiagnostics(profileDirValue, diagnosticsDirValue) {
  const browser = await puppeteer.launch({
    headless: true,
    userDataDir: profileDirValue,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  }).catch(() => null);

  if (!browser) return;

  try {
    const page = await browser.newPage();
    await page.goto('https://x.com/login', {
      waitUntil: 'domcontentloaded',
      timeout: Number(process.env.BROWSER_NAVIGATION_TIMEOUT_MS || 30000)
    }).catch(() => {});
    const diagnostics = {
      url: sanitizeUrl(page.url()),
      title: await page.title().catch(() => ''),
      cookies: (await page.cookies('https://x.com').catch(() => [])).map((cookie) => cookie.name),
      timestamp: new Date().toISOString()
    };
    await page.screenshot({ path: `${diagnosticsDirValue}/login-state.png`, fullPage: true }).catch(() => {});
    await import('node:fs/promises').then(({ writeFile }) => writeFile(
      `${diagnosticsDirValue}/login-state.json`,
      JSON.stringify(diagnostics, null, 2)
    ));
  } finally {
    await browser.close().catch(() => {});
  }
}

function sanitizeUrl(url) {
  try {
    const parsed = new URL(url);
    parsed.search = '';
    return parsed.toString();
  } catch {
    return url;
  }
}
