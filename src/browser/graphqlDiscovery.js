import puppeteer from 'puppeteer';

import { upsertXGraphQLOperation } from '../services/xGraphqlProvider.js';
import { parseProfileSpec } from './chromeProfiles.js';

const graphqlPattern = /\/i\/api\/graphql\/([^/]+)\/([^/?]+)/;

export async function discoverGraphQLOperationsFromProfiles(profileDirs = configuredProfileDirs()) {
  const targets = configuredTargets();
  const discovered = [];

  for (const profileDir of profileDirs) {
    const operations = await discoverGraphQLOperationsFromProfile(profileDir, targets);
    for (const operation of operations) {
      await upsertXGraphQLOperation(operation);
      discovered.push(operation);
    }
  }

  return discovered;
}

export async function discoverGraphQLOperationsFromProfile(profileDir, targets = configuredTargets()) {
  const profile = parseProfileSpec(profileDir);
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
  const operations = new Map();

  page.on('request', (request) => {
    const operation = operationFromRequest(request.url(), request.headers(), request.postData());
    if (operation) {
      operations.set(operation.operationName, operation);
    }
  });

  try {
    for (const target of targets) {
      await page.goto(target, {
        waitUntil: 'networkidle2',
        timeout: Number(process.env.BROWSER_NAVIGATION_TIMEOUT_MS || 30000)
      }).catch(() => {});

      await settleAndScroll(page);
    }
  } finally {
    await page.close().catch(() => {});
    await browser.close().catch(() => {});
  }

  return Array.from(operations.values());
}

export async function discoverGraphQLOperationsFromAttachedBrowser(browser, targets = configuredTargets()) {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'webdriver', {
      get: () => undefined
    });
  });

  const operations = new Map();

  page.on('request', (request) => {
    const operation = operationFromRequest(request.url(), request.headers(), request.postData());
    if (operation) {
      operations.set(operation.operationName, operation);
    }
  });

  try {
    for (const target of targets) {
      await page.goto(target, {
        waitUntil: 'networkidle2',
        timeout: Number(process.env.BROWSER_NAVIGATION_TIMEOUT_MS || 30000)
      }).catch(() => {});

      await settleAndScroll(page);
    }
  } finally {
    await page.close().catch(() => {});
  }

  return Array.from(operations.values());
}

export function operationFromRequest(urlString, headers = {}, body = null) {
  let url;
  try {
    url = new URL(urlString);
  } catch {
    return null;
  }

  const match = url.pathname.match(graphqlPattern);
  if (!match) return null;

  const bodyParams = parseBody(body);

  return {
    queryId: match[1],
    operationName: decodeURIComponent(match[2]),
    variables: parseJsonParam(url, 'variables') || bodyParams.variables,
    features: parseJsonParam(url, 'features') || bodyParams.features,
    fieldToggles: parseJsonParam(url, 'fieldToggles') || bodyParams.fieldToggles,
    headers: operationHeaders(headers),
    source: 'browser_discovery',
    discoveredAt: new Date().toISOString()
  };
}

function parseBody(body) {
  if (!body) return {};
  try {
    const parsed = JSON.parse(body);
    return {
      variables: parsed.variables,
      features: parsed.features,
      fieldToggles: parsed.fieldToggles
    };
  } catch {
    return {};
  }
}

function operationHeaders(headers) {
  return Object.fromEntries(
    [
      'referer',
      'sec-ch-ua',
      'sec-ch-ua-mobile',
      'sec-ch-ua-platform',
      'x-client-transaction-id'
    ]
      .map((name) => [name, headers[name]])
      .filter(([, value]) => value)
  );
}

function configuredProfileDirs() {
  return (process.env.X_BROWSER_PROFILE_DIRS || '')
    .split(',')
    .map((dir) => dir.trim())
    .filter(Boolean);
}

function configuredTargets() {
  const configured = (process.env.X_DISCOVERY_TARGETS || '')
    .split(',')
    .map((url) => url.trim())
    .filter(Boolean);

  if (configured.length > 0) return configured;

  return [
    'https://x.com/search?q=cbs&src=typed_query',
    'https://x.com/search?q=psg&src=typed_query',
    'https://x.com/CBSSportsGolazo',
    'https://x.com/CBSSportsGolazo/with_replies',
    'https://x.com/CBSSportsGolazo/status/2049244695218340159'
  ];
}

function parseJsonParam(url, name) {
  const value = url.searchParams.get(name);
  if (!value) return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

async function settleAndScroll(page) {
  await sleep(Number(process.env.X_DISCOVERY_SETTLE_MS || 3000));

  const steps = Number(process.env.X_DISCOVERY_SCROLL_STEPS || 0);
  const delayMs = Number(process.env.X_DISCOVERY_SCROLL_DELAY_MS || 700);
  for (let index = 0; index < steps; index += 1) {
    await page.mouse.wheel({ deltaY: Number(process.env.X_DISCOVERY_SCROLL_PIXELS || 1200) }).catch(() => {});
    await sleep(delayMs);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
