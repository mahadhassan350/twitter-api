import puppeteer from 'puppeteer';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const port = Number(process.env.X_CHROME_DEBUG_PORT || 9222);
const accountStorePath = process.env.ACCOUNT_STORE_PATH || 'sessions/accounts.json';
const accountIndex = Math.max(0, Number(process.env.X_HEADER_ACCOUNT_INDEX || 0));
const stored = JSON.parse(await readFile(accountStorePath, 'utf8'));
const accounts = (stored.accounts || []).filter((account) => account.profileDir && account.cookieString);
const account = accounts[accountIndex % accounts.length];

if (!account && !process.env.X_ATTACH_USER_DATA_DIR) {
  throw new Error(`No browser-backed account with cookies found in ${accountStorePath}.`);
}

const userDataDir = process.env.X_ATTACH_USER_DATA_DIR || account.profileDir;

const browser = await puppeteer.launch({
  headless: true,
  channel: process.env.X_BROWSER_CHANNEL || 'chrome',
  executablePath: process.env.X_BROWSER_EXECUTABLE_PATH || undefined,
  userDataDir,
  args: [
    `--remote-debugging-port=${port}`,
    '--remote-debugging-address=127.0.0.1',
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-blink-features=AutomationControlled'
  ]
});

// The upstream account store is authoritative. Hydrating the selected browser
// makes transaction-header generation independent of a stale browser login.
if (account?.cookieString) {
  const page = await browser.newPage();
  const cookies = account.cookieString
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const separator = part.indexOf('=');
      if (separator < 1) return null;
      return {
        name: part.slice(0, separator).trim(),
        value: part.slice(separator + 1).trim(),
        domain: '.x.com',
        path: '/',
        secure: true
      };
    })
    .filter(Boolean);

  if (cookies.length > 0) await page.setCookie(...cookies);
  await page.goto('https://x.com/home', {
    waitUntil: 'domcontentloaded',
    timeout: Number(process.env.X_HEADER_BROWSER_PRIME_TIMEOUT_MS || 30_000)
  }).catch(() => {});
  await page.close().catch(() => {});
}

console.log(JSON.stringify({
  browserURL: `http://127.0.0.1:${port}`,
  userDataDir: resolve(userDataDir),
  accountKey: account?.accountKey,
  accountIndex,
  sessionHydrated: Boolean(account?.cookieString),
  pid: browser.process()?.pid
}));

const shutdown = async () => {
  await browser.close().catch(() => {});
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
await new Promise(() => {});
