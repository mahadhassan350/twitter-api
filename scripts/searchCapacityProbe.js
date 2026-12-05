// Diagnostic reads only. Prints rate headers and counts, never cookies or data.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { request } from 'undici';

const source = (file) => import(pathToFileURL(resolve('src', file)).href);
const { loadStoredAccounts } = await source('services/accountStore.js');
const { loadStoredOperations } = await source('services/operationStore.js');
const { freshTransactionHeaders } = await source('browser/transactionHeaderPool.js');
const accounts = await loadStoredAccounts();
const operations = await loadStoredOperations();
const auth = {
  'x-rapidapi-proxy-secret': process.env.RAPIDAPI_PROXY_SECRET,
  'x-rapidapi-user': 'internal-search-capacity-probe'
};
const snapshot = await fetch('http://127.0.0.1:3000/accounts/stats', { headers: auth }).then((r) => r.json());
const stats = snapshot.accounts || [];
const healthy = stats.filter((a) => !(a.cooldownUntil > Date.now())).slice(0, 2);
const limited = stats.filter((a) => a.lastStatus === 429 && a.cooldownUntil > Date.now()).slice(0, 1);
const results = [];
for (const state of [...healthy, ...limited]) {
  const account = accounts.find((a) => a.accountKey === state.accountKey);
  if (!account) continue;
  const limitedBeforeProbe = state.cooldownUntil > Date.now();
  for (const operationName of limitedBeforeProbe ? ['SearchTimeline', 'UserByScreenName'] : ['SearchTimeline']) {
    const operation = operations.find((o) => o.operationName === operationName);
    if (!operation) continue;
    const url = new URL(`https://x.com/i/api/graphql/${operation.queryId}/${operationName}`);
    const variables = { ...operation.variables };
    delete variables.cursor;
    if (operationName === 'SearchTimeline') Object.assign(variables, {
      rawQuery: 'OpenAI', count: 20, querySource: 'typed_query', product: 'Top'
    });
    else variables.screen_name = 'OpenAI';
    url.searchParams.set('variables', JSON.stringify(variables));
    if (operation.features) url.searchParams.set('features', JSON.stringify(operation.features));
    if (operation.fieldToggles) url.searchParams.set('fieldToggles', JSON.stringify(operation.fieldToggles));
    const dynamic = operationName === 'SearchTimeline'
      ? await freshTransactionHeaders(operationName, 'https://x.com/search?q=OpenAI', url.pathname) : {};
    const started = performance.now();
    try {
      const response = await request(url, {
        headers: {
          authorization: account.authorization, cookie: account.cookieString,
          'x-csrf-token': account.csrfToken, 'user-agent': account.userAgent || 'Mozilla/5.0',
          'x-twitter-active-user': 'yes', 'x-twitter-auth-type': account.authType || 'OAuth2Session',
          'x-twitter-client-language': account.clientLanguage || 'en',
          referer: 'https://x.com/search?q=OpenAI',
          ...(dynamic['x-client-transaction-id'] ? { 'x-client-transaction-id': dynamic['x-client-transaction-id'] } : {})
        }, headersTimeout: 12_000, bodyTimeout: 12_000
      });
      const body = await response.body.text();
      let errorCount = null;
      try { errorCount = JSON.parse(body).errors?.length || 0; } catch {}
      const numberHeader = (key) => response.headers[key] === undefined ? null : Number(response.headers[key]);
      results.push({
        slot: accounts.indexOf(account), limited_before_probe: limitedBeforeProbe, operation: operationName,
        status: response.statusCode, graphql_errors: errorCount, elapsed_ms: Math.round(performance.now() - started),
        limit: numberHeader('x-rate-limit-limit'), remaining: numberHeader('x-rate-limit-remaining'),
        reset_at_epoch_seconds: numberHeader('x-rate-limit-reset'),
        server_date: response.headers.date || null
      });
    } catch (error) {
      results.push({ slot: accounts.indexOf(account), operation: operationName, error: error.code || error.name });
    }
  }
}
console.log(JSON.stringify({ at: new Date().toISOString(), results }));
process.exit(0);
