import { readFile, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import puppeteer from 'puppeteer';

const accountStorePath = process.env.ACCOUNT_STORE_PATH || 'sessions/accounts.json';
const urlsFile = process.env.X_CHROME_DEBUG_URLS_FILE || 'sessions/header-fleet-urls.local.txt';
const startPort = Number(process.env.X_HEADER_FLEET_START_PORT || 9222);
const limit = Math.max(1, Number(process.env.X_HEADER_FLEET_SIZE || 50));
const excludedProfiles = new Set(
  (process.env.X_HEADER_FLEET_EXCLUDE_PROFILES || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
);

const stored = JSON.parse(await readFile(accountStorePath, 'utf8'));
const accounts = (stored.accounts || [])
  .filter((account) => account.profileDir && account.cookieString)
  .filter((account) => !excludedProfiles.has(basename(account.profileDir)))
  .slice(0, limit);

if (accounts.length === 0) {
  throw new Error(`No browser-backed accounts with cookies found in ${accountStorePath}.`);
}

const launched = [];
for (const [index, account] of accounts.entries()) {
  const port = startPort + index;
  try {
    const browser = await puppeteer.launch({
      headless: true,
      channel: process.env.X_BROWSER_CHANNEL || 'chrome',
      executablePath: process.env.X_BROWSER_EXECUTABLE_PATH || undefined,
      userDataDir: account.profileDir,
      args: [
        `--remote-debugging-port=${port}`,
        '--remote-debugging-address=127.0.0.1',
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-blink-features=AutomationControlled'
      ]
    });

    const page = await browser.newPage();
    const cookies = parseCookieString(account.cookieString);
    if (cookies.length > 0) await page.setCookie(...cookies);
    await page.goto('https://x.com/home', {
      waitUntil: 'domcontentloaded',
      timeout: Number(process.env.X_HEADER_BROWSER_PRIME_TIMEOUT_MS || 30_000)
    }).catch(() => {});
    await page.close().catch(() => {});

    launched.push({
      browser,
      browserURL: `http://127.0.0.1:${port}`,
      port,
      profile: basename(account.profileDir),
      pid: browser.process()?.pid
    });
  } catch (error) {
    console.error(JSON.stringify({
      action: 'header_fleet_member_skipped',
      profile: basename(account.profileDir),
      error: error.message
    }));
  }
}

if (launched.length === 0) throw new Error('No transaction-header browsers could be launched.');

await writeFile(resolve(urlsFile), launched.map((item) => item.browserURL).join(','), 'utf8');
console.log(JSON.stringify({
  action: 'header_fleet_ready',
  requested: accounts.length,
  launched: launched.length,
  urlsFile: resolve(urlsFile),
  members: launched.map(({ browserURL, port, profile, pid }) => ({ browserURL, port, profile, pid }))
}));

const shutdown = async () => {
  await Promise.all(launched.map((item) => item.browser.close().catch(() => {})));
  await writeFile(resolve(urlsFile), '', 'utf8').catch(() => {});
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
await new Promise(() => {});

function parseCookieString(cookieString = '') {
  return cookieString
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
}
