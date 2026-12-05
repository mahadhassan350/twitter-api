// Which part of the stored template actually broke /search: the query id, or the
// feature set that drifted away from what X now expects for that id?
import { readFile } from 'node:fs/promises';
import { request } from 'undici';
import { ClientTransaction } from '@lami/x-client-transaction-id';
import { parseHTML } from 'linkedom';

const captured = JSON.parse(await readFile('reports/real-search-request-2026-11-28.json', 'utf8'))[0];
const stale = JSON.parse(await readFile('reports/verified-operations-2026-11-28.json', 'utf8'))
  .operations.find(o => o.operationName === 'SearchTimeline');

const dir = process.env.CAPTURE_DIR;
const raw = JSON.parse(await readFile(`${dir}/account-001.json`, 'utf8'));
const account = raw.accounts?.length ? raw.accounts[0] : (raw.account || raw);

// An authenticated home document, so it carries the ondemand script the
// transaction generator needs.
const shell = await request('https://x.com/home', {
  headers: {
    accept: 'text/html', cookie: account.cookieString,
    'user-agent': account.userAgent || 'Mozilla/5.0',
    'accept-language': account.acceptLanguage || 'en-US,en;q=0.9'
  },
  headersTimeout: 25000, bodyTimeout: 25000
});
const html = await shell.body.text();
const document = parseHTML(html).window.document;
if (!document.documentElement.outerHTML.includes('ondemand.s')) {
  throw new Error('X document lacks the ondemand script; cannot build a transaction id.');
}
const transaction = await ClientTransaction.create(document);

async function attempt(label, queryId, features, variables) {
  const url = new URL(`https://x.com/i/api/graphql/${queryId}/SearchTimeline`);
  const vars = { ...variables, rawQuery: 'openai', count: 20 };
  delete vars.cursor;
  url.searchParams.set('variables', JSON.stringify(vars));
  url.searchParams.set('features', JSON.stringify(features));
  const transactionId = await transaction.generateTransactionId('GET', url.pathname);
  const row = { label, queryId, featureCount: Object.keys(features).length };
  try {
    const res = await request(url, {
      method: 'GET',
      headers: {
        authorization: account.authorization, cookie: account.cookieString,
        'x-csrf-token': account.csrfToken, 'user-agent': account.userAgent || 'Mozilla/5.0',
        'x-twitter-active-user': 'yes', 'x-twitter-auth-type': account.authType || 'OAuth2Session',
        'x-twitter-client-language': account.clientLanguage || 'en',
        'x-client-transaction-id': transactionId,
        'content-type': 'application/json',
        referer: 'https://x.com/search?q=openai&src=typed_query'
      },
      headersTimeout: 25000, bodyTimeout: 25000
    });
    const body = await res.body.text();
    row.status = res.statusCode;
    row.bodyBytes = body.length;
    let payload = {}; try { payload = JSON.parse(body); } catch { /* html */ }
    const inst = payload?.data?.search_by_raw_query?.search_timeline?.timeline?.instructions || [];
    row.items = inst.flatMap(i => i.entries || []).filter(e => /^tweet-/.test(e.entryId || '')).length;
    row.errors = (payload.errors || []).map(e => String(e.message || '').slice(0, 90));
  } catch (error) { row.error = error.code || error.message?.slice(0, 70); }
  console.log(JSON.stringify(row));
}

// The exact state production was in before today's change:
await attempt('current_id + STALE features', captured.queryId, stale.features, stale.variables);
// The browser-captured state:
await attempt('current_id + FRESH features', captured.queryId, captured.features, captured.variables);
// The June id that was restored earlier today:
await attempt('JUNE id + fresh features', stale.queryId, captured.features, captured.variables);

