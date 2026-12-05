// One bounded upstream request. Outputs sizes/status only; never response content or secrets.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { request } from 'undici';

const source = file => import(pathToFileURL(resolve('src', file)).href);
const { loadStoredOperations } = await source('services/operationStore.js');
const { searchTimelineItems } = await source('services/normalizer.js');
const { freshTransactionHeaders } = await source('browser/transactionHeaderPool.js');
const { currentXQueryId } = await source('services/xOperationRefresh.js');
const { accounts } = JSON.parse(await readFile(process.env.ACCOUNT_STORE_PATH || '/data/accounts.json', 'utf8'));
const operation = (await loadStoredOperations()).find(item => item.operationName === 'SearchTimeline');
if (!operation?.queryId || !accounts?.length) throw new Error('Missing operation or account.');

const account = accounts[0];
const currentQueryId = await currentXQueryId(account, 'SearchTimeline');
const url = new URL(`https://x.com/i/api/graphql/${currentQueryId}/SearchTimeline`);
url.searchParams.set('variables', JSON.stringify({ ...operation.variables,
  rawQuery: 'OpenAI', count: 20, querySource: 'typed_query', product: 'Latest' }));
if (operation.features) url.searchParams.set('features', JSON.stringify(operation.features));
if (operation.fieldToggles) url.searchParams.set('fieldToggles', JSON.stringify(operation.fieldToggles));
const headers = {
  accept: '*/*', 'accept-language': account.acceptLanguage || 'en-US,en;q=0.9',
  authorization: account.authorization, cookie: account.cookieString,
  referer: 'https://x.com/search?q=OpenAI&f=live', 'user-agent': account.userAgent || 'Mozilla/5.0',
  'x-csrf-token': account.csrfToken, 'x-twitter-active-user': 'yes',
  'x-twitter-auth-type': account.authType || 'OAuth2Session',
  'x-twitter-client-language': account.clientLanguage || 'en',
  ...Object.fromEntries(Object.entries(operation.headers || {}).filter(([name, value]) =>
    value && ['sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform', 'x-client-transaction-id'].includes(name)))
};
const dynamicHeaders = await freshTransactionHeaders('SearchTimeline', headers.referer, url.pathname);
if (dynamicHeaders['x-client-transaction-id']) {
  headers['x-client-transaction-id'] = dynamicHeaders['x-client-transaction-id'];
}
const requestLineBytes = Buffer.byteLength(`GET ${url.pathname}${url.search} HTTP/1.1\r\n`);
const requestHeaderBytes = Object.entries(headers).reduce((total, [name, value]) =>
  total + Buffer.byteLength(`${name}: ${value}\r\n`), 2);
const began = performance.now();
const response = await request(url, { headers, headersTimeout: 15000, bodyTimeout: 15000, maxRedirections: 0 });
const body = Buffer.from(await response.body.arrayBuffer());
let payload = {};
try { payload = JSON.parse(body.toString('utf8')); } catch {}
const responseHeaderBytes = Object.entries(response.headers).reduce((total, [name, value]) =>
  total + Buffer.byteLength(`${name}: ${Array.isArray(value) ? value.join(', ') : value}\r\n`), 2);
console.log(JSON.stringify({
  measuredAt: new Date().toISOString(), httpStatus: response.statusCode,
  operationWasRefreshed: currentQueryId !== operation.queryId,
  durationMs: Math.round(performance.now() - began),
  request: { requestLineBytes, headerBytes: requestHeaderBytes,
    approximateHttp1Bytes: requestLineBytes + requestHeaderBytes },
  response: { rawBodyBytes: body.length, headerBytes: responseHeaderBytes,
    approximateHttp1Bytes: body.length + responseHeaderBytes,
    contentEncoding: response.headers['content-encoding'] || null,
    contentType: response.headers['content-type'] || null },
  parsed: { graphqlErrorCount: Array.isArray(payload.errors) ? payload.errors.length : 0,
    normalizedItemCount: response.statusCode === 200 ? searchTimelineItems(payload).length : null }
}));
