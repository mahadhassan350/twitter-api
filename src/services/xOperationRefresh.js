import { bundleText, pageFor } from './accountBrowserSession.js';
import { communityBundleUrl, jobSearchBundleUrl, mainBundleUrl, queryIdFromBundle } from './xWebBundle.js';

const refreshes = new Map();
const resolvedQueryIds = new Map();

const QUERY_ID = /^[A-Za-z0-9_-]+$/;

export async function currentXQueryId(account, operationName) {
  if (!QUERY_ID.test(operationName)) throw new Error('Invalid X operation name.');
  if (refreshes.has(operationName)) return refreshes.get(operationName);

  // A 404 on any operation now triggers a refresh, so cache the answer briefly:
  // one web-bundle download per operation per window instead of one per request.
  const ttl = Number(process.env.X_OPERATION_REFRESH_TTL_MS || 300000);
  const cached = resolvedQueryIds.get(operationName);
  if (cached && Date.now() - cached.at < ttl) return cached.queryId;

  const refresh = fetchCurrentXQueryId(account, operationName).then((queryId) => {
    resolvedQueryIds.set(operationName, { at: Date.now(), queryId });
    return queryId;
  }).finally(() => {
    refreshes.delete(operationName);
  });
  refreshes.set(operationName, refresh);
  return refresh;
}

async function fetchCurrentXQueryId(account, operationName) {
  // An operation that stopped working is what makes a person reload the page,
  // and the reloaded page names the bundles currently in use. All of it goes
  // through the account's own browser client.
  const page = await pageFor(account, { force: true });
  const bundleUrl = mainBundleUrl(page.html);
  if (!bundleUrl) throw new Error('X main web bundle was not found.');

  let queryId = queryIdFromBundle(await bundleText(account, bundleUrl), operationName);
  const communityOperation = ['CommunitiesSearchQuery', 'membersSliceTimeline_Query'].includes(operationName);
  if (!queryId && (communityOperation || operationName === 'LocationSelectorQuery')) {
    const lazyUrl = communityOperation ? communityBundleUrl(page.html) : jobSearchBundleUrl(page.html);
    if (!lazyUrl) throw new Error('The current X operation bundle was not found.');
    queryId = queryIdFromBundle(await bundleText(account, lazyUrl), operationName);
  }
  if (!queryId) throw new Error(`X operation ${operationName} was not found in the current web bundle.`);
  return queryId;
}
