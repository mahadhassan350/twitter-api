import puppeteer from 'puppeteer';

import { accountFromAttachedBrowser } from '../src/browser/accountSessionRefresher.js';
import { discoverGraphQLOperationsFromAttachedBrowser } from '../src/browser/graphqlDiscovery.js';
import { loadPersistedAccounts, persistAccounts, upsertAccount } from '../src/services/accountPool.js';
import { upsertXGraphQLOperation } from '../src/services/xGraphqlProvider.js';

const browserURLs = configuredBrowserURLs();
const discoverOperations = process.env.X_OPERATION_DISCOVERY_ENABLED === 'true';
const refreshed = [];
const discovered = new Map();

await loadPersistedAccounts();

for (const browserURL of browserURLs) {
  const browser = await puppeteer.connect({ browserURL });
  try {
    const account = await accountFromAttachedBrowser(browser);
    if (account) {
      const profileDir = profileDirForBrowserURL(browserURL);
      if (profileDir) account.profileDir = profileDir;
      upsertAccount(account);
      refreshed.push({
        browserURL,
        accountKey: account.accountKey
      });
    }

    if (discoverOperations) {
      const operations = await discoverGraphQLOperationsFromAttachedBrowser(browser);
      for (const operation of operations) {
        await upsertXGraphQLOperation(operation);
        discovered.set(operation.operationName, {
          operationName: operation.operationName,
          queryId: operation.queryId
        });
      }
    }
  } finally {
    await browser.disconnect();
  }
}

function profileDirForBrowserURL(browserURL) {
  try {
    const port = Number(new URL(browserURL).port);
    const startPort = Number(process.env.X_FLEET_START_PORT || process.env.X_CHROME_DEBUG_PORT || 9222);
    const offset = Number(process.env.X_FLEET_PROFILE_OFFSET || 0);
    const accountNumber = offset + (port - startPort) + 1;
    if (accountNumber < 1) return null;
    return `sessions/x-profiles/account-${String(accountNumber).padStart(3, '0')}`;
  } catch {
    return null;
  }
}

await persistAccounts();

console.log(JSON.stringify({
  browserCount: browserURLs.length,
  refreshed,
  discoveredOperations: Array.from(discovered.values()).sort((a, b) => a.operationName.localeCompare(b.operationName))
}, null, 2));

function configuredBrowserURLs() {
  const explicit = (process.env.X_CHROME_DEBUG_URLS || '')
    .split(',')
    .map((url) => url.trim())
    .filter(Boolean);

  if (explicit.length > 0) return explicit;

  const startPort = Number(process.env.X_FLEET_START_PORT || process.env.X_CHROME_DEBUG_PORT || 9222);
  const count = Number(process.env.X_FLEET_BATCH_SIZE || 1);
  const offset = Number(process.env.X_FLEET_PROFILE_OFFSET || 0);
  return Array.from({ length: count }, (_, index) => `http://127.0.0.1:${startPort + offset + index}`);
}
