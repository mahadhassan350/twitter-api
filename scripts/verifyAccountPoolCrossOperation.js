// Run inside the API container. Confirms shared-pool rotation across a non-search operation.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const source = (file) => import(pathToFileURL(resolve('src', file)).href);
const { accountStats, loadPersistedAccounts } = await source('services/accountPool.js');
const { fetchXGraphQL } = await source('services/xGraphqlProvider.js');
await loadPersistedAccounts();
const before = new Map(accountStats().map((account) => [account.accountKey, account.requestCount || 0]));
const count = Number(process.env.EXPECTED_ACCOUNT_COUNT || 0);
const outcomes = await Promise.all(Array.from({ length: count }, async () => {
  try {
    const data = await fetchXGraphQL('user', 'info', { username: 'OpenAI' });
    return { ok: Boolean(data?.user?.id) };
  } catch (error) {
    return { ok: false, error: error.code || error.name };
  }
}));
const distribution = accountStats().map((account) => ({
  accountKey: account.accountKey,
  requestDelta: (account.requestCount || 0) - (before.get(account.accountKey) || 0),
  userLookupCooling: (account.operationCooldowns?.UserByScreenName || 0) > Date.now()
}));
const allTouched = distribution.length === count && distribution.every((account) => account.requestDelta > 0);
const allSuccessful = outcomes.every((outcome) => outcome.ok);
console.log(JSON.stringify({ operation: 'UserByScreenName', loaded: distribution.length, allTouched, allSuccessful, distribution }));
process.exit(allTouched && allSuccessful ? 0 : 1);
