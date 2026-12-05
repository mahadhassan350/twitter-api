import { loadXGraphQLCaptureDirectory, loadXGraphQLCaptureFile, operationStats } from '../src/services/xGraphqlProvider.js';
import { accountStats, loadPersistedAccounts, persistAccounts } from '../src/services/accountPool.js';
import { refreshAccountsFromBrowserProfiles } from '../src/browser/accountSessionRefresher.js';
import { discoverGraphQLOperationsFromProfiles } from '../src/browser/graphqlDiscovery.js';

const summary = {
  captures: null,
  refreshedAccounts: [],
  discoveredOperations: [],
  accounts: [],
  operations: []
};

await loadPersistedAccounts();

if (process.env.X_CURL_CAPTURE_PATH) {
  summary.captures = await loadXGraphQLCaptureFile(process.env.X_CURL_CAPTURE_PATH);
}

if (process.env.X_CURL_CAPTURE_DIR) {
  summary.captures = await loadXGraphQLCaptureDirectory(process.env.X_CURL_CAPTURE_DIR);
}

if (process.env.X_BROWSER_PROFILE_DIRS) {
  summary.refreshedAccounts = await refreshAccountsFromBrowserProfiles();

  if (process.env.X_OPERATION_DISCOVERY_ENABLED === 'true') {
    const operations = await discoverGraphQLOperationsFromProfiles();
    summary.discoveredOperations = operations.map((operation) => ({
      operationName: operation.operationName,
      queryId: operation.queryId,
      discoveredAt: operation.discoveredAt
    }));
  }
}

await persistAccounts();
summary.accounts = accountStats();
summary.operations = operationStats();

console.log(JSON.stringify(summary, null, 2));
