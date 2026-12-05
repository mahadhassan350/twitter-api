import puppeteer from 'puppeteer';

import { discoverGraphQLOperationsFromAttachedBrowser } from '../src/browser/graphqlDiscovery.js';
import { accountFromAttachedBrowser } from '../src/browser/accountSessionRefresher.js';
import { persistAccounts, upsertAccount } from '../src/services/accountPool.js';
import { upsertXGraphQLOperation } from '../src/services/xGraphqlProvider.js';

const browserURL = process.env.X_CHROME_DEBUG_URL || `http://127.0.0.1:${process.env.X_CHROME_DEBUG_PORT || 9222}`;
const browser = await puppeteer.connect({ browserURL });

try {
  const account = await accountFromAttachedBrowser(browser);
  const operations = await discoverGraphQLOperationsFromAttachedBrowser(browser);

  if (account) {
    upsertAccount(account);
    await persistAccounts();
  }

  for (const operation of operations) {
    await upsertXGraphQLOperation(operation);
  }

  console.log(JSON.stringify({
    ok: Boolean(account),
    accountKey: account?.accountKey,
    operations: operations.map((operation) => ({
      operationName: operation.operationName,
      queryId: operation.queryId
    }))
  }, null, 2));
} finally {
  await browser.disconnect();
}
