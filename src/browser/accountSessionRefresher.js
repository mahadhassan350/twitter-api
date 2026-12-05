import { createHash } from 'node:crypto';
import puppeteer from 'puppeteer';

import { persistAccounts, upsertAccount } from '../services/accountPool.js';
import { parseProfileSpec } from './chromeProfiles.js';

export async function refreshAccountsFromBrowserProfiles(profileDirs = configuredProfileDirs()) {
  const refreshed = [];

  for (const profileDir of profileDirs) {
    const account = await refreshAccountFromBrowserProfile(profileDir);
    if (account) {
      upsertAccount(account);
      refreshed.push(account.accountKey);
    }
  }

  if (refreshed.length > 0) {
    await persistAccounts();
  }

  return refreshed;
}

export async function refreshAccountFromBrowserProfile(profileDir) {
  const profile = parseProfileSpec(profileDir);
  const authorization = authorizationHeader();
  if (!authorization) {
    throw new Error('X_AUTHORIZATION_BEARER or GRAPHQL_BEARER_TOKEN is required for browser account refresh.');
  }

  const browser = await puppeteer.launch({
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
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'webdriver', {
      get: () => undefined
    });
  });
  try {
    await page.goto(process.env.X_BROWSER_REFRESH_URL || 'https://x.com/home', {
      waitUntil: 'networkidle2',
      timeout: Number(process.env.BROWSER_NAVIGATION_TIMEOUT_MS || 30000)
    });

    const settleMs = Number(process.env.BROWSER_SETTLE_MS || 1000);
    if (settleMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, settleMs));
    }

    const cookies = await page.cookies('https://x.com');
    const cookieMap = Object.fromEntries(cookies.map((cookie) => [cookie.name, cookie.value]));
    if (!cookieMap.auth_token || !cookieMap.ct0) {
      return null;
    }

    return {
      accountKey: accountKey(cookieMap),
      authorization,
      csrfToken: cookieMap.ct0,
      cookieString: cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; '),
      userAgent: await page.evaluate(() => navigator.userAgent),
      acceptLanguage: process.env.X_ACCEPT_LANGUAGE || 'en-US,en;q=0.9',
      authType: 'OAuth2Session',
      clientLanguage: process.env.X_CLIENT_LANGUAGE || 'en',
      operationNames: new Set(),
      profileDir,
      profileDirectory: profile.profileDirectory
    };
  } finally {
    await page.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

export async function accountFromAttachedBrowser(browser) {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'webdriver', {
      get: () => undefined
    });
  });

  const observedHeaders = {};
  page.on('request', (request) => {
    const url = request.url();
    if (!url.includes('/i/api/graphql/')) return;

    const headers = request.headers();
    observedHeaders.authorization ||= headers.authorization;
    observedHeaders.acceptLanguage ||= headers['accept-language'];
    observedHeaders.authType ||= headers['x-twitter-auth-type'];
    observedHeaders.clientLanguage ||= headers['x-twitter-client-language'];
  });

  try {
    await page.goto(process.env.X_BROWSER_REFRESH_URL || 'https://x.com/home', {
      waitUntil: 'networkidle2',
      timeout: Number(process.env.BROWSER_NAVIGATION_TIMEOUT_MS || 30000)
    }).catch(() => {});

    await sleep(Number(process.env.BROWSER_SETTLE_MS || 1000));

    const cookies = await page.cookies('https://x.com');
    const cookieMap = Object.fromEntries(cookies.map((cookie) => [cookie.name, cookie.value]));
    if (!cookieMap.auth_token || !cookieMap.ct0) {
      return null;
    }

    const authorization = authorizationHeader() || observedHeaders.authorization;
    if (!authorization) {
      throw new Error('No X bearer header found. Set X_AUTHORIZATION_BEARER or keep the attached browser on X until GraphQL traffic is observed.');
    }

    return {
      accountKey: accountKey(cookieMap),
      authorization,
      csrfToken: cookieMap.ct0,
      cookieString: cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; '),
      userAgent: await page.evaluate(() => navigator.userAgent),
      acceptLanguage: observedHeaders.acceptLanguage || process.env.X_ACCEPT_LANGUAGE || 'en-US,en;q=0.9',
      authType: observedHeaders.authType || 'OAuth2Session',
      clientLanguage: observedHeaders.clientLanguage || process.env.X_CLIENT_LANGUAGE || 'en',
      operationNames: new Set(),
      profileDir: process.env.X_ATTACH_USER_DATA_DIR || 'sessions/chrome-attach',
      profileDirectory: process.env.X_ATTACH_PROFILE_DIRECTORY,
      source: 'attached_chrome',
      refreshedAt: Date.now()
    };
  } finally {
    await page.close().catch(() => {});
  }
}

function configuredProfileDirs() {
  return (process.env.X_BROWSER_PROFILE_DIRS || '')
    .split(',')
    .map((dir) => dir.trim())
    .filter(Boolean);
}

function authorizationHeader() {
  const token = process.env.X_AUTHORIZATION_BEARER || process.env.GRAPHQL_BEARER_TOKEN;
  if (!token) return null;
  return token.startsWith('Bearer ') ? token : `Bearer ${token}`;
}

function accountKey(cookies) {
  const stablePart = cookies.twid || cookies.auth_token || JSON.stringify(cookies);
  return createHash('sha256').update(stablePart).digest('hex').slice(0, 16);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
