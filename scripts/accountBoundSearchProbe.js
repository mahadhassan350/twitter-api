import { readFile, writeFile } from 'node:fs/promises';
import puppeteer from 'puppeteer';
import { request } from 'undici';

const accountStorePath = process.env.ACCOUNT_STORE_PATH || 'sessions/accounts.json';
const outputPath = process.env.SEARCH_PROBE_OUTPUT || 'tmp/account-bound-search-probe.json';
const query = process.env.SEARCH_PROBE_QUERY || 'openai';
const gapsSeconds = parseNumbers(process.env.SEARCH_PROBE_GAPS_SECONDS || '0,5,15,30,60');
const accountLimit = positiveInteger(process.env.SEARCH_PROBE_ACCOUNT_LIMIT, 5);
const accountOffset = nonNegativeInteger(process.env.SEARCH_PROBE_ACCOUNT_OFFSET, 0);
const refreshEachAttempt = process.env.SEARCH_PROBE_REFRESH_EACH_ATTEMPT === 'true';
const timeoutMs = positiveInteger(process.env.SEARCH_PROBE_TIMEOUT_MS, 20_000);
const captureTimeoutMs = positiveInteger(process.env.SEARCH_PROBE_CAPTURE_TIMEOUT_MS, 30_000);

const stored = JSON.parse(await readFile(accountStorePath, 'utf8'));
const accounts = (stored.accounts || [])
  .filter((account) => account.profileDir)
  .slice(accountOffset, accountOffset + accountLimit);

if (accounts.length === 0) {
  throw new Error(`No accounts with profileDir found in ${accountStorePath}.`);
}

const report = {
  generatedAt: new Date().toISOString(),
  query,
  gapsSeconds,
  refreshEachAttempt,
  accounts: []
};

for (const account of accounts) {
  const accountReport = {
    accountKey: account.accountKey,
    profileDir: account.profileDir,
    captured: false,
    attempts: []
  };
  report.accounts.push(accountReport);

  let captured;
  try {
    captured = await captureSearchRequest(account.profileDir, account.cookieString);
    accountReport.captured = true;
    accountReport.queryId = captured.queryId;
  } catch (error) {
    accountReport.captureError = error.message;
    await persistReport();
    continue;
  }

  for (let index = 0; index < gapsSeconds.length; index += 1) {
    const gapSeconds = gapsSeconds[index];
    if (gapSeconds > 0) await sleep(gapSeconds * 1000);

    if (refreshEachAttempt && index > 0) {
      try {
        captured = await captureSearchRequest(account.profileDir, account.cookieString);
      } catch (error) {
        accountReport.attempts.push({
          attempt: index + 1,
          gapSeconds,
          captureError: error.message
        });
        await persistReport();
        continue;
      }
    }

    const result = await replaySearch(captured);
    accountReport.attempts.push({
      attempt: index + 1,
      gapSeconds,
      ...result
    });
    console.log(JSON.stringify({
      accountKey: account.accountKey,
      attempt: index + 1,
      gapSeconds,
      statusCode: result.statusCode,
      latencyMs: result.latencyMs
    }));
    await persistReport();

    if ([401, 403].includes(result.statusCode)) break;
  }
}

report.completedAt = new Date().toISOString();
await persistReport();
console.log(JSON.stringify(report, null, 2));

async function captureSearchRequest(profileDir, cookieString) {
  const browser = await puppeteer.launch({
    headless: process.env.X_BROWSER_HEADLESS !== 'false',
    channel: process.env.X_BROWSER_CHANNEL || 'chrome',
    executablePath: process.env.X_BROWSER_EXECUTABLE_PATH || undefined,
    userDataDir: profileDir,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled'
    ]
  });

  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });

  let captured;
  try {
    const storedCookies = parseCookieString(cookieString);
    if (storedCookies.length > 0) await page.setCookie(...storedCookies);
    await page.setRequestInterception(true);
    page.on('request', (browserRequest) => {
      const url = browserRequest.url();
      if (!captured && url.includes('/i/api/graphql/') && url.includes('/SearchTimeline')) {
        captured = {
          url,
          queryId: queryIdFromUrl(url),
          headers: browserRequest.headers()
        };
        browserRequest.abort().catch(() => {});
        return;
      }
      browserRequest.continue().catch(() => {});
    });

    const target = `https://x.com/search?q=${encodeURIComponent(query)}&src=typed_query&f=live`;
    await page.goto(target, {
      waitUntil: 'domcontentloaded',
      timeout: captureTimeoutMs
    }).catch(() => {});

    const deadline = Date.now() + captureTimeoutMs;
    while (!captured && Date.now() < deadline) {
      await sleep(100);
    }
    if (!captured) {
      throw new Error('No SearchTimeline request was captured.');
    }

    const cookies = await page.cookies('https://x.com');
    captured.cookieString = cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ');
    return captured;
  } finally {
    await page.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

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

async function replaySearch(captured) {
  const startedAt = performance.now();
  try {
    const response = await request(captured.url, {
      method: 'GET',
      headers: replayHeaders(captured),
      headersTimeout: timeoutMs,
      bodyTimeout: timeoutMs
    });
    const body = await response.body.text();
    return {
      testedAt: new Date().toISOString(),
      statusCode: response.statusCode,
      latencyMs: round(performance.now() - startedAt),
      bytes: Buffer.byteLength(body),
      rateLimit: {
        limit: response.headers['x-rate-limit-limit'] || null,
        remaining: response.headers['x-rate-limit-remaining'] || null,
        reset: response.headers['x-rate-limit-reset'] || null
      },
      errorPreview: response.statusCode >= 400 ? body.slice(0, 200) : null
    };
  } catch (error) {
    return {
      testedAt: new Date().toISOString(),
      statusCode: 0,
      latencyMs: round(performance.now() - startedAt),
      errorCode: error.code || error.name,
      errorPreview: error.message
    };
  }
}

function replayHeaders(captured) {
  const allowed = [
    'accept',
    'accept-language',
    'authorization',
    'referer',
    'sec-ch-ua',
    'sec-ch-ua-mobile',
    'sec-ch-ua-platform',
    'user-agent',
    'x-client-transaction-id',
    'x-csrf-token',
    'x-twitter-active-user',
    'x-twitter-auth-type',
    'x-twitter-client-language'
  ];
  const headers = Object.fromEntries(
    allowed
      .map((name) => [name, captured.headers[name]])
      .filter(([, value]) => value)
  );
  headers.cookie = captured.cookieString;
  return headers;
}

async function persistReport() {
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}

function queryIdFromUrl(value) {
  return new URL(value).pathname.split('/')[4] || null;
}

function parseNumbers(value) {
  const numbers = value.split(',').map((item) => Number(item.trim()));
  if (numbers.some((item) => !Number.isFinite(item) || item < 0)) {
    throw new Error('SEARCH_PROBE_GAPS_SECONDS must contain non-negative numbers.');
  }
  return numbers;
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
