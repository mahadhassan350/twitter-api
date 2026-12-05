import { readFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import puppeteer from 'puppeteer';

import { refreshAccountFromBrowserProfile } from '../src/browser/accountSessionRefresher.js';
import { discoverGraphQLOperationsFromProfile } from '../src/browser/graphqlDiscovery.js';
import { loadPersistedAccounts, persistAccounts, upsertAccount } from '../src/services/accountPool.js';
import { upsertXGraphQLOperation } from '../src/services/xGraphqlProvider.js';

const credentialsPath = process.env.X_CREDENTIALS_PATH === '-' ? '-' : resolve(process.env.X_CREDENTIALS_PATH || 'X_ACCOUNTS.local.json');
const profileRoot = resolve(process.env.X_AUTO_PROFILE_ROOT || 'sessions/x-profiles');
const loginUrl = process.env.X_BOOTSTRAP_URL || 'https://x.com/login';
const waitMs = Number(process.env.X_AUTO_LOGIN_WAIT_MS || 120000);
// Never headless. A profile signed in headless records "HeadlessChrome" in its
// user agent and carries that automation marker on every later request: all
// seven accounts in this fleet that had it were suspended. The option is gone
// rather than defaulted off, so it cannot be switched back on by accident.
if (process.env.X_AUTO_LOGIN_HEADLESS === 'true') {
  throw new Error('Headless sign-in is not permitted: it brands the session as automated and gets the account suspended. Sign in with a visible window.');
}
const headless = false;
const cleanProfiles = process.env.X_AUTO_CLEAN_PROFILES === 'true';
const discoverOperations = process.env.X_OPERATION_DISCOVERY_ENABLED !== 'false';
const interactiveWaitMs = Number(process.env.X_AUTO_INTERACTIVE_WAIT_MS || 0);

const accounts = await loadCredentials(credentialsPath);
const accountOffset = Math.max(0, Number(process.env.X_AUTO_ACCOUNT_OFFSET || 0));
const accountLimit = Math.max(1, Number(process.env.X_AUTO_ACCOUNT_LIMIT || accounts.length));
const accountEnd = Math.min(accounts.length, accountOffset + accountLimit);
const results = [];
const discovered = new Map();

await loadPersistedAccounts();

for (let index = accountOffset; index < accountEnd; index += 1) {
  const item = normalizeCredential(accounts[index], index);
  const profileDir = resolve(item.profileDir || `${profileRoot}/account-${String(index + 1).padStart(3, '0')}`);

  console.log(JSON.stringify({
    action: 'account_login_start',
    index: index + 1,
    label: item.label,
    username: item.username,
    profileDir
  }));

  if (cleanProfiles) {
    await rm(profileDir, { recursive: true, force: true });
  }
  await mkdir(profileDir, { recursive: true });

  const login = await loginAccount(item, profileDir);
  console.log(JSON.stringify({ action: 'account_login_result', username: item.username, ok: login.ok, reason: login.reason }));
  if (!login.ok) {
    results.push({
      index: index + 1,
      label: item.label,
      username: item.username,
      profileDir,
      ok: false,
      reason: login.reason,
      notice: login.notice,
      url: login.url
    });
    continue;
  }

  process.env.X_BROWSER_HEADLESS = process.env.X_BROWSER_HEADLESS || 'true';
  process.env.X_AUTHORIZATION_BEARER = process.env.X_AUTHORIZATION_BEARER || process.env.GRAPHQL_BEARER_TOKEN || defaultXBearer();

  const account = await refreshAccountFromBrowserProfile(profileDir);
  if (!account) {
    results.push({
      index: index + 1,
      label: item.label,
      username: item.username,
      profileDir,
      ok: false,
      reason: 'login_cookie_import_failed'
    });
    continue;
  }

  upsertAccount(account);
  await persistAccounts();

  const operationNames = [];
  if (discoverOperations) {
    const operations = await discoverGraphQLOperationsFromProfile(profileDir);
    for (const operation of operations) {
      await upsertXGraphQLOperation(operation);
      discovered.set(operation.operationName, {
        operationName: operation.operationName,
        queryId: operation.queryId
      });
      operationNames.push(operation.operationName);
    }
  }

  results.push({
    index: index + 1,
    label: item.label,
    username: item.username,
    profileDir,
    ok: true,
    accountKey: account.accountKey,
    operations: operationNames
  });
}

await persistAccounts();

const profileDirs = results
  .filter((item) => item.ok)
  .map((item) => item.profileDir);

await writeFile(
  resolve(process.env.X_PROFILE_DIRS_OUTPUT || 'sessions/x-profile-dirs.local.txt'),
  profileDirs.join(','),
  'utf8'
).catch(() => {});

console.log(JSON.stringify({
  action: 'bulk_bootstrap_complete',
  ok: results.some((item) => item.ok),
  credentialsPath,
  successfulAccounts: results.filter((item) => item.ok).length,
  failedAccounts: results.filter((item) => !item.ok).length,
  profileDirs,
  discoveredOperations: Array.from(discovered.values()).sort((a, b) => a.operationName.localeCompare(b.operationName)),
  results
}, null, 2));

if (results.some((item) => !item.ok)) {
  process.exitCode = 1;
}

async function loadCredentials(filePath) {
  const text = await (filePath === '-' ? readStdin() : readFile(filePath, 'utf8')).catch((error) => {
    if (error.code === 'ENOENT') {
      throw new Error(`Credential file not found: ${filePath}. Copy X_ACCOUNTS.example.json to X_ACCOUNTS.local.json and fill it locally.`);
    }
    throw error;
  });

  const parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  const accountsValue = Array.isArray(parsed) ? parsed : parsed.accounts;
  if (!Array.isArray(accountsValue) || accountsValue.length === 0) {
    throw new Error('Credential file must contain a non-empty accounts array.');
  }
  return accountsValue;
}

async function readStdin() {
  let input = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) input += chunk;
  return input;
}

function normalizeCredential(item, index) {
  const username = String(item.username || item.email || '').trim();
  const password = String(item.password || '');
  if (!username || !password) {
    throw new Error(`Account ${index + 1} needs username/email and password.`);
  }

  return {
    label: item.label || username,
    username,
    email: item.email ? String(item.email).trim() : '',
    password,
    profileDir: item.profileDir
  };
}

async function loginAccount(account, profileDir) {
  const browser = await puppeteer.launch({
    headless,
    protocolTimeout: 30000,
    channel: process.env.X_BOOTSTRAP_BROWSER_CHANNEL || undefined,
    executablePath: process.env.X_BOOTSTRAP_EXECUTABLE_PATH || undefined,
    userDataDir: profileDir,
    defaultViewport: headless ? { width: 1280, height: 900 } : null,
    args: [
      '--start-maximized',
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled'
    ]
  });

  let page;
  try {
    page = await browser.newPage();
    console.log(JSON.stringify({ action: 'account_login_stage', username: account.username, stage: 'browser_ready' }));
    await preparePage(page);
    await page.goto(loginUrl, {
      waitUntil: 'domcontentloaded',
      timeout: Number(process.env.BROWSER_NAVIGATION_TIMEOUT_MS || 30000)
    });
    console.log(JSON.stringify({ action: 'account_login_stage', username: account.username, stage: 'login_page_loaded' }));

    if (await loggedIn(page)) {
      return { ok: true, reason: 'already_logged_in', url: sanitizeUrl(page.url()) };
    }

    await typeIntoFirstAvailable(page, [
      '#jf-input-username_or_email',
      'input[autocomplete="username"]',
      'input[name="username_or_email"]',
      'input[name="text"]'
    ], account.username.toLowerCase());
    console.log(JSON.stringify({ action: 'account_login_stage', username: account.username, stage: 'username_entered' }));
    // X's newer login form validates the username asynchronously and does not
    // render an enabled submit button until that validation completes.
    await sleep(1000);
    await clickByTextOrSelector(page, ['Next', 'Continue', 'Log in', 'Login'], [
      '[data-testid="ocfEnterTextNextButton"]',
      'button[type="submit"]',
      'div[role="button"]'
    ]);

    await sleep(500);
    const usernameStepStillVisible = await page.$eval('input[name="username_or_email"]', (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    }).catch(() => false);
    if (usernameStepStillVisible) {
      await page.focus('input[name="username_or_email"]');
      await page.keyboard.press('Enter');
    }

    await sleep(1500);

    if (await needsAdditionalIdentifier(page)) {
      const identifier = account.email || account.username;
      await typeIntoFirstAvailable(page, [
        'input[data-testid="ocfEnterTextTextInput"]',
        'input[name="text"]'
      ], identifier);
      await clickByTextOrSelector(page, ['Next'], [
        '[data-testid="ocfEnterTextNextButton"]',
        'div[role="button"]'
      ]);
      await sleep(1500);
    }

    await typeIntoFirstAvailable(page, [
      '#jf-input-password',
      'input[name="password"]',
      'input[autocomplete="current-password"]'
    ], account.password);
    console.log(JSON.stringify({ action: 'account_login_stage', username: account.username, stage: 'password_entered' }));
    await clickByTextOrSelector(page, ['Log in', 'Login', 'Continue', 'Sign in'], [
      '[data-testid="LoginForm_Login_Button"]',
      'button[type="submit"]',
      'button',
      'div[role="button"]'
    ]);

    const status = await waitForLoginStatus(page, waitMs);
    if (!status.ok && interactiveWaitMs > 0) {
      console.log(JSON.stringify({
        action: 'manual_verification_required',
        label: account.label,
        reason: status.reason,
        waitMs: interactiveWaitMs
      }));
      return waitForManualLogin(page, interactiveWaitMs, status);
    }
    return status;
  } catch (error) {
    const diagnostic = await summarizeLoginPage(page).catch(() => null);
    if (diagnostic) {
      console.log(JSON.stringify({ action: 'account_login_diagnostic', diagnostic }));
    }
    const notice = page && page.url().includes('/onboarding')
      ? await page.evaluate(() => document.body?.innerText?.slice(0, 1200) || '').catch(() => '')
      : '';
    return {
      ok: false,
      reason: error.message,
      notice: notice.replaceAll(account.password, '[redacted]'),
      url: ''
    };
  } finally {
    await browser.close().catch(() => {});
  }
}

async function summarizeLoginPage(page) {
  if (!page) return null;
  return page.evaluate(() => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0
        && rect.height > 0
        && style.visibility !== 'hidden'
        && style.display !== 'none'
        && Number(style.opacity) > 0;
    };
    const inputs = Array.from(document.querySelectorAll('input'))
      .filter(visible)
      .slice(0, 8)
      .map((element) => ({
        type: element.getAttribute('type') || '',
        name: element.getAttribute('name') || '',
        autocomplete: element.getAttribute('autocomplete') || '',
        testid: element.getAttribute('data-testid') || ''
      }));
    const buttons = Array.from(document.querySelectorAll('button, [role="button"]'))
      .filter(visible)
      .slice(0, 12)
      .map((element) => (element.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80))
      .filter(Boolean);
    let path = '';
    try { path = new URL(location.href).pathname; } catch {}
    return { path, inputs, buttons };
  });
}

async function preparePage(page) {
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'webdriver', {
      get: () => undefined
    });
  });
  await page.setUserAgent(process.env.X_BOOTSTRAP_USER_AGENT || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36');
  await page.setExtraHTTPHeaders({
    'accept-language': process.env.X_ACCEPT_LANGUAGE || 'en-US,en;q=0.9'
  });
}

async function typeIntoFirstAvailable(page, selectors, value) {
  const selector = await waitForAnySelector(page, selectors, 30000);
  const input = await page.$(selector);
  await input.click();
  const focused = await input.evaluate((element) => document.activeElement === element);
  if (!focused) throw new Error('Login input could not receive focus.');
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyA');
  await page.keyboard.up('Control');
  await page.keyboard.press('Backspace');
  await input.type(value, { delay: Number(process.env.X_AUTO_TYPE_DELAY_MS || 30) });
  if (!(await input.evaluate((element, expected) => element.value === expected, value))) {
    throw new Error('Login input value changed unexpectedly.');
  }
}

async function waitForAnySelector(page, selectors, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const challenge = await detectChallenge(page);
    if (challenge) throw new Error(challenge);
    for (const selector of selectors) {
      const found = await page.$(selector);
      if (found && await found.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0 && !element.disabled && (hit === element || element.contains(hit));
      })) return selector;
    }
    await sleep(250);
  }
  throw new Error(`Timed out waiting for selector: ${selectors.join(', ')}`);
}

async function clickByTextOrSelector(page, labels, selectors) {
  const normalized = labels.map((label) => label.toLowerCase());
  const safeSelectors = selectors.filter((selector) => (
    selector.includes('data-testid') || selector === 'button[type="submit"]'
  ));
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const candidates = await page.$$('button, div[role="button"], a[role="button"]');
    for (const candidate of candidates) {
      const clickable = await candidate.evaluate((element, buttonLabels) => {
        if (!buttonLabels.includes((element.textContent || '').trim().toLowerCase()) || element.disabled) return false;
        const rect = element.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return rect.width > 0 && rect.height > 0 && (hit === element || element.contains(hit));
      }, normalized).catch(() => false);
      if (!clickable) continue;
      await candidate.click({ delay: 25 });
      return;
    }

    for (const selector of safeSelectors) {
      const candidate = await page.$(selector);
      if (!candidate) continue;
      const clickable = await candidate.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return !element.disabled
          && rect.width > 0
          && rect.height > 0
          && (hit === element || element.contains(hit));
      }).catch(() => false);
      if (!clickable) continue;
      await candidate.click({ delay: 25 });
      return;
    }
    await sleep(250);
  }
  throw new Error(`Could not click button: ${labels.join('/')}`);
}

async function needsAdditionalIdentifier(page) {
  return page.evaluate(() => {
    const isVisible = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return rect.width > 0
        && rect.height > 0
        && style.visibility !== 'hidden'
        && style.display !== 'none'
        && Number(style.opacity) > 0
        && (hit === element || element.contains(hit));
    };

    const passwordVisible = Array.from(document.querySelectorAll(
      'input[name="password"], input[autocomplete="current-password"]'
    )).some(isVisible);
    if (passwordVisible) return false;

    const identifierVisible = Array.from(document.querySelectorAll(
      'input[data-testid="ocfEnterTextTextInput"], input[name="text"]'
    )).some(isVisible);
    if (!identifierVisible) return false;

    const prompt = (document.body?.innerText || '').toLowerCase();
    return prompt.includes('phone number')
      || prompt.includes('email address')
      || prompt.includes('confirm your email')
      || prompt.includes('confirm your phone')
      || prompt.includes('verify your identity')
      || prompt.includes('enter your username');
  }).catch(() => false);
}

async function waitForLoginStatus(page, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await loggedIn(page)) {
      return { ok: true, reason: 'logged_in', url: sanitizeUrl(page.url()) };
    }

    const challenge = await detectChallenge(page);
    if (challenge) {
      return { ok: false, reason: challenge, url: sanitizeUrl(page.url()) };
    }

    await sleep(2000);
  }

  return { ok: false, reason: 'login_timeout', url: sanitizeUrl(page.url()) };
}

async function waitForManualLogin(page, timeoutMs, initialStatus) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await loggedIn(page)) {
      return { ok: true, reason: 'manual_verification_completed', url: sanitizeUrl(page.url()) };
    }
    await sleep(2000);
  }
  return {
    ok: false,
    reason: `manual_verification_timeout:${initialStatus.reason}`,
    url: sanitizeUrl(page.url())
  };
}

async function loggedIn(page) {
  const cookies = await page.cookies('https://x.com').catch(() => []);
  const names = new Set(cookies.map((cookie) => cookie.name));
  return names.has('auth_token') && names.has('ct0');
}

async function detectChallenge(page) {
  const challengeFrame = await page.$('iframe[src*="arkoselabs"], iframe[src*="funcaptcha"], iframe[title*="challenge" i]');
  if (challengeFrame) return 'manual_captcha_or_challenge_required';
  const text = await page.evaluate(() => document.body?.innerText || '').catch(() => '');
  const lower = text.toLowerCase();

  if (lower.includes("couldn't find an active x account") || lower.includes('could not find your account')) {
    return 'x_account_not_found';
  }

  if (lower.includes('two-factor') || lower.includes('verification code') || lower.includes('authentication code')) {
    return 'manual_two_factor_required';
  }
  if (lower.includes('captcha') || lower.includes('arkose') || lower.includes('prove you')) {
    return 'manual_captcha_or_challenge_required';
  }
  if (lower.includes('account has been locked') || lower.includes('account is locked')) {
    return 'account_locked';
  }
  if (lower.includes('wrong password') || lower.includes('incorrect')) {
    return 'invalid_credentials';
  }
  if (lower.includes('could not log you in') || lower.includes('unable to log you in')) {
    return 'x_login_temporarily_rejected';
  }
  if (lower.includes('enter your phone number or email') || lower.includes('confirm your email')) {
    return 'manual_account_identifier_required';
  }
  return null;
}

function defaultXBearer() {
  return 'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
