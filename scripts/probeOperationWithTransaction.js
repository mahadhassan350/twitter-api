// Decide whether a 404 on an X operation means "retired query ID" or "missing
// transaction header". Those look identical from the outside: X answers an
// invalid x-client-transaction-id with an empty-bodied 404.
//
// For each query ID it tries the request with and without a freshly built
// transaction ID, so the cause is unambiguous.
//
//   OPERATION=Followers CAPTURE_DIR=... VARIABLES='{"userId":"11348282"}' \
//     node scripts/probeOperationWithTransaction.js
//
// ACCOUNT_STORE_PATH may be used instead of CAPTURE_DIR. CANDIDATE_QUERY_IDS
// adds comma-separated IDs to try alongside the stored one.
import { readFile, readdir } from 'node:fs/promises';
import { request } from 'undici';
// A probe signs in as a real account, so it must leave from that account's own
// address like the live service does, or the probe itself shows X the session
// from a second IP.
import { accountDispatcher } from '../src/services/accountEgress.js';
import { ClientTransaction } from '@lami/x-client-transaction-id';
import { parseHTML } from 'linkedom';

const operationName = process.env.OPERATION;
if (!operationName) throw new Error('Set OPERATION to the X GraphQL operation name.');
const storePath = process.env.OPERATION_STORE_PATH || 'sessions/x-operations.json';
const store = JSON.parse(await readFile(storePath, 'utf8'));
const template = (store.operations || store).find(item => item.operationName === operationName);
if (!template) throw new Error(`${operationName} is not in ${storePath}.`);

async function loadAccount() {
  if (process.env.ACCOUNT_STORE_PATH) {
    const accounts = JSON.parse(await readFile(process.env.ACCOUNT_STORE_PATH, 'utf8')).accounts || [];
    const account = accounts[Math.max(0, Number(process.env.ACCOUNT_INDEX || 1) - 1)];
    if (account) return account;
  }
  const dir = process.env.CAPTURE_DIR;
  if (!dir) throw new Error('Set CAPTURE_DIR or ACCOUNT_STORE_PATH to a session source.');
  const files = (await readdir(dir)).filter(name => /^account-\d+\.json$/.test(name)).sort();
  const raw = JSON.parse(await readFile(`${dir}/${files[0]}`, 'utf8'));
  return raw.accounts?.length ? raw.accounts[0] : (raw.account || raw);
}

const account = await loadAccount();

// The transaction generator needs an authenticated document: X's logged-out
// shell no longer carries the ondemand script it reads.
const dispatcher = accountDispatcher(account);
const shell = await request('https://x.com/home', {
  dispatcher,
  headers: {
    accept: 'text/html', cookie: account.cookieString,
    'user-agent': account.userAgent || 'Mozilla/5.0',
    'accept-language': account.acceptLanguage || 'en-US,en;q=0.9'
  },
  headersTimeout: 25000, bodyTimeout: 25000
});
const document = parseHTML(await shell.body.text()).window.document;
if (!document.documentElement.outerHTML.includes('ondemand.s')) {
  throw new Error('X document lacks the ondemand script; the session may be signed out.');
}
const transaction = await ClientTransaction.create(document);

const overrides = process.env.VARIABLES ? JSON.parse(process.env.VARIABLES) : {};
const candidates = [template.queryId,
  ...(process.env.CANDIDATE_QUERY_IDS || '').split(',').map(item => item.trim()).filter(Boolean)];

async function attempt(queryId, withTransaction) {
  const url = new URL(`https://x.com/i/api/graphql/${queryId}/${operationName}`);
  const variables = { ...template.variables, ...overrides };
  delete variables.cursor;
  url.searchParams.set('variables', JSON.stringify(variables));
  if (template.features) url.searchParams.set('features', JSON.stringify(template.features));
  if (template.fieldToggles) url.searchParams.set('fieldToggles', JSON.stringify(template.fieldToggles));
  const headers = {
    authorization: account.authorization, cookie: account.cookieString,
    'x-csrf-token': account.csrfToken, 'user-agent': account.userAgent || 'Mozilla/5.0',
    'x-twitter-active-user': 'yes', 'x-twitter-auth-type': account.authType || 'OAuth2Session',
    'x-twitter-client-language': account.clientLanguage || 'en',
    'content-type': 'application/json', referer: 'https://x.com/'
  };
  if (withTransaction) {
    headers['x-client-transaction-id'] = await transaction.generateTransactionId('GET', url.pathname);
  }
  const row = { operationName, queryId, transactionId: withTransaction ? 'present' : 'absent' };
  try {
    const response = await request(url, { method: 'GET', dispatcher, headers, headersTimeout: 25000, bodyTimeout: 25000 });
    const body = await response.body.text();
    row.status = response.statusCode;
    row.bodyBytes = body.length;
    let payload = {};
    try { payload = JSON.parse(body); } catch { /* an HTML interstitial */ }
    row.hasData = Boolean(payload?.data && Object.keys(payload.data).length);
    row.errors = (payload.errors || []).map(error => String(error.message || '').slice(0, 90));
    row.challenged = /Attention Required|cloudflare/i.test(body.slice(0, 300));
  } catch (error) {
    row.error = error.code || error.message?.slice(0, 80);
  }
  console.log(JSON.stringify(row));
  return row;
}

const results = [];
for (const queryId of candidates) {
  results.push(await attempt(queryId, true));
  results.push(await attempt(queryId, false));
}

const working = results.filter(row => row.hasData);
const onlyWithTransaction = working.length > 0
  && working.every(row => row.transactionId === 'present');
console.log(JSON.stringify({
  type: 'verdict',
  operationName,
  workingQueryIds: [...new Set(working.map(row => row.queryId))],
  diagnosis: !working.length
    ? 'no query id returned data; the template or the operation itself is wrong'
    : onlyWithTransaction
      ? 'the query id was fine; the request was missing a valid transaction header'
      : 'works with or without a transaction header'
}));
