// Run inside the production container. Never prints session secrets or response data.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { request } from 'undici';

const source = (file) => import(pathToFileURL(resolve('src', file)).href);
const { loadStoredOperations } = await source('services/operationStore.js');
const { freshTransactionHeaders } = await source('browser/transactionHeaderPool.js');
const { searchTimelineItems } = await source('services/normalizer.js');
const stagedPath = process.env.ONBOARDING_STORE_PATH;
if (!stagedPath) throw new Error('ONBOARDING_STORE_PATH is required.');
const staged = JSON.parse(await readFile(stagedPath, 'utf8')).accounts;
const operation = (await loadStoredOperations()).find((item) => item.operationName === 'SearchTimeline');
if (!operation || !staged?.length) throw new Error('Missing operation or staged accounts.');
const results = [];
for (const account of staged) {
  const url = new URL(`https://x.com/i/api/graphql/${operation.queryId}/SearchTimeline`);
  const variables = { ...operation.variables, rawQuery: 'OpenAI', count: 20, querySource: 'typed_query', product: 'Top' };
  delete variables.cursor;
  url.searchParams.set('variables', JSON.stringify(variables));
  if (operation.features) url.searchParams.set('features', JSON.stringify(operation.features));
  if (operation.fieldToggles) url.searchParams.set('fieldToggles', JSON.stringify(operation.fieldToggles));
  const dynamic = await freshTransactionHeaders('SearchTimeline', 'https://x.com/search?q=OpenAI', url.pathname);
  const response = await request(url, {
    headers: {
      authorization: account.authorization, cookie: account.cookieString,
      'x-csrf-token': account.csrfToken, 'user-agent': account.userAgent,
      'x-twitter-active-user': 'yes', 'x-twitter-auth-type': account.authType || 'OAuth2Session',
      'x-twitter-client-language': 'en', referer: 'https://x.com/search?q=OpenAI',
      ...(dynamic['x-client-transaction-id'] ? { 'x-client-transaction-id': dynamic['x-client-transaction-id'] } : {})
    }, headersTimeout: 15000, bodyTimeout: 15000
  });
  let payload;
  try { payload = JSON.parse(await response.body.text()); } catch { payload = {}; }
  const count = searchTimelineItems(payload).length;
  results.push({ accountKey: account.accountKey, status: response.statusCode, graphqlErrors: payload.errors?.length || 0, realItemCount: count,
    passed: response.statusCode === 200 && !payload.errors?.length && count > 0 });
}
console.log(JSON.stringify({ results, passed: results.every((item) => item.passed) }));
process.exit(results.every((item) => item.passed) ? 0 : 1);
