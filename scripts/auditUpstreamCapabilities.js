// Bounded, read-only capability audit: no retries and no state-changing operations.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { request } from 'undici';

const source = file => import(pathToFileURL(resolve('src', file)).href);
const { loadStoredOperations } = await source('services/operationStore.js');
const { freshTransactionHeaders } = await source('browser/transactionHeaderPool.js');
const { accounts } = JSON.parse(await readFile(process.env.ACCOUNT_STORE_PATH || '/data/accounts.json', 'utf8'));
const operations = await loadStoredOperations();
const operation = name => operations.find(item => item.operationName === name);
const userByRestId = operation('UserByRestId');
const userTweets = operation('UserTweets');
const searchTimeline = operation('SearchTimeline');
if (!Array.isArray(accounts) || !userByRestId || !userTweets || !searchTimeline) {
  throw new Error('Missing accounts or required operations.');
}

function actorId(account) {
  const raw = /(?:^|;\s*)twid=([^;]+)/.exec(account.cookieString || '')?.[1];
  try {
    const id = decodeURIComponent(raw || '').replace(/^"?u=/, '').replace(/"$/, '');
    return /^\d{1,20}$/.test(id) ? id : null;
  } catch { return null; }
}

function headers(account, referer, extra = {}) {
  const cleanExtra = Object.fromEntries(Object.entries(extra).filter(([key]) => !key.startsWith('_')));
  return {
    authorization: account.authorization,
    cookie: account.cookieString,
    'x-csrf-token': account.csrfToken,
    'user-agent': account.userAgent || 'Mozilla/5.0',
    'x-twitter-active-user': 'yes',
    'x-twitter-auth-type': account.authType || 'OAuth2Session',
    'x-twitter-client-language': account.clientLanguage || 'en',
    referer,
    ...cleanExtra
  };
}

function graphqlUrl(template, variables) {
  const url = new URL(`https://x.com/i/api/graphql/${template.queryId}/${template.operationName}`);
  url.searchParams.set('variables', JSON.stringify({ ...template.variables, ...variables }));
  if (template.features) url.searchParams.set('features', JSON.stringify(template.features));
  if (template.fieldToggles) url.searchParams.set('fieldToggles', JSON.stringify(template.fieldToggles));
  return url;
}

async function call(account, template, variables, referer, transaction = false) {
  const url = graphqlUrl(template, variables);
  let extra = {};
  if (transaction) {
    extra = await freshTransactionHeaders(template.operationName, referer, url.pathname);
    if (extra._queryId && extra._queryId !== template.queryId) {
      template = { ...template, queryId: extra._queryId };
      url.pathname = `/i/api/graphql/${template.queryId}/${template.operationName}`;
    }
  }
  const response = await request(url, {
    method: 'GET', headers: headers(account, referer, extra),
    headersTimeout: 12000, bodyTimeout: 12000, maxRedirections: 0
  });
  let payload;
  try { payload = JSON.parse(await response.body.text()); } catch { payload = {}; }
  const errors = Array.isArray(payload.errors) ? payload.errors : [];
  return { status: response.statusCode, payload,
    errorCodes: errors.map(error => Number(error.code)).filter(Number.isFinite) };
}

function capability(result, validPayload) {
  if (result.status === 429 || result.errorCodes.includes(88)) return 'rate_limited';
  if ([401, 403].includes(result.status) || result.errorCodes.some(code => [32, 64, 89, 215, 326].includes(code))) {
    return 'authentication_or_account_restricted';
  }
  if (result.status === 200 && result.errorCodes.length === 0 && validPayload(result.payload)) return 'passed';
  return 'inconclusive';
}

const observer = accounts[0];
const counts = { ownProfile: {}, timelineRead: {}, searchRead: {} };
function count(group, value) { counts[group][value] = (counts[group][value] || 0) + 1; }

for (let index = 0; index < accounts.length; index += 1) {
  const account = accounts[index];
  const id = actorId(account);
  const output = { slot: index + 1 };
  try {
    if (!id) {
      output.ownProfile = 'identity_unavailable';
    } else {
      const own = await call(observer, userByRestId, { userId: id }, 'https://x.com/');
      const user = own.payload?.data?.user?.result;
      const message = user?.unavailable_message?.text || user?.message || user?.tombstone?.text?.text || '';
      output.ownProfile = own.errorCodes.includes(63) || (user?.__typename === 'UserUnavailable' && /suspend/i.test(`${user?.reason || ''} ${message}`))
        ? 'explicitly_suspended'
        : user?.__typename === 'User' && String(user.rest_id) === id ? 'available'
        : user?.__typename === 'UserUnavailable' ? 'unavailable_reason_omitted'
        : 'inconclusive';
      output.ownProfileHttp = own.status;
    }

    const timeline = await call(account, userTweets,
      { userId: '11348282', count: 1 }, 'https://x.com/NASA');
    output.timelineRead = capability(timeline, payload =>
      payload?.data?.user?.result?.__typename === 'User'
      && Boolean(payload?.data?.user?.result?.result?.timeline?.timeline
        || payload?.data?.user?.result?.timeline?.timeline));
    output.timelineHttp = timeline.status;

    const search = await call(account, searchTimeline,
      { rawQuery: 'from:NASA', count: 1, product: 'Latest' },
      'https://x.com/search?q=from%3ANASA&src=typed_query&f=live', true);
    output.searchRead = capability(search, payload =>
      Array.isArray(payload?.data?.search_by_raw_query?.search_timeline?.timeline?.instructions));
    output.searchHttp = search.status;
  } catch (error) {
    output.auditError = error.code || error.cause?.code || error.name;
  }
  for (const key of ['ownProfile', 'timelineRead', 'searchRead']) count(key, output[key] || 'audit_error');
  console.log(JSON.stringify(output));
  await new Promise(resolve => setTimeout(resolve, 1000));
}
console.log(JSON.stringify({ type: 'summary', checkedAt: new Date().toISOString(), total: accounts.length, counts }));
