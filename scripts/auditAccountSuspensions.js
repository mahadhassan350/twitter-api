// Which accounts has X actually suspended?
//
// This is not visible from anything the service already measures. A suspended
// account still authenticates, still passes /readiness, and still serves most
// read endpoints — profile lookups, timelines, followers all keep working. The
// one thing it cannot do is search. So "the session works" says nothing about
// whether the account is alive, and a fleet can be almost entirely suspended
// while every health check reports green.
//
// The reliable signal is to look the account up by handle and read the
// restriction reason X states outright: a live account resolves to
// __typename "User", a suspended one to "UserUnavailable" with reason
// "Suspended".
//
//   ACCOUNT_STORE_PATH=/data/accounts.json node scripts/auditAccountSuspensions.js
//
// Needs one live account to read with; it picks the first that can build a
// transaction generator. Handles come from each session's own settings call,
// falling back to a friendships lookup.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { request, Agent } from 'undici';
import { accountDispatcher } from '../src/services/accountEgress.js';
import { ClientTransaction } from '@lami/x-client-transaction-id';
import { parseHTML } from 'linkedom';

const storePath = resolve(process.env.ACCOUNT_STORE_PATH || '/data/accounts.json');
const operationsPath = resolve(process.env.OPERATION_STORE_PATH || '/data/x-operations.json');
const outPath = process.env.OUT || null;

const accounts = JSON.parse(await readFile(storePath, 'utf8')).accounts || [];
const operations = JSON.parse(await readFile(operationsPath, 'utf8'));
const template = (operations.operations || operations).find(item => item.operationName === 'UserByScreenName');
if (!template) throw new Error('UserByScreenName is not in the operation store.');

const floating = process.env.X_FLOATING_EGRESS_LOCAL_IPV4
  ? new Agent({ localAddress: process.env.X_FLOATING_EGRESS_LOCAL_IPV4 })
  : undefined;
// The same routing the live service uses, including per-account proxies and
// bound addresses. This used to know only the shared floating route, so an
// account on its own proxy would have been audited from the server's IP.
const dispatcherFor = account => accountDispatcher(account);

function authHeaders(account, extra = {}) {
  return {
    authorization: account.authorization,
    cookie: account.cookieString,
    'x-csrf-token': account.csrfToken,
    'user-agent': account.userAgent || 'Mozilla/5.0',
    'x-twitter-active-user': 'yes',
    'x-twitter-auth-type': account.authType || 'OAuth2Session',
    'x-twitter-client-language': account.clientLanguage || 'en',
    ...extra
  };
}

// account/settings.json 404s for most sessions, so handles come from the id in
// the twid cookie resolved through friendships/lookup.json — the one by-id
// route X still answers (200, 100 ids per call).
function twidOf(account) {
  const match = /(?:^|;\s*)twid=([^;]+)/.exec(account.cookieString || '');
  if (!match) return null;
  try {
    const value = decodeURIComponent(match[1]).replace(/^"?u=/, '').replace(/"$/, '');
    return /^\d{1,20}$/.test(value) ? value : null;
  } catch { return null; }
}

async function handlesByTwid(reader, accounts) {
  const resolved = new Map();
  const ids = accounts.map(twidOf).filter(Boolean);
  for (let offset = 0; offset < ids.length; offset += 100) {
    const url = new URL('https://api.x.com/1.1/friendships/lookup.json');
    url.searchParams.set('user_id', ids.slice(offset, offset + 100).join(','));
    try {
      const response = await request(url, {
        dispatcher: dispatcherFor(reader), headers: authHeaders(reader),
        headersTimeout: 20000, bodyTimeout: 20000
      });
      const payload = JSON.parse(await response.body.text());
      for (const entry of Array.isArray(payload) ? payload : []) {
        const id = String(entry.id_str || entry.id || '');
        if (id && entry.screen_name) resolved.set(id, entry.screen_name);
      }
    } catch { /* an unresolvable batch is reported per account below */ }
  }
  return resolved;
}

async function readerWithTransaction() {
  for (const account of accounts) {
    try {
      const response = await request('https://x.com/home', {
        dispatcher: dispatcherFor(account),
        headers: { accept: 'text/html', cookie: account.cookieString, 'user-agent': account.userAgent || 'Mozilla/5.0' },
        headersTimeout: 20000, bodyTimeout: 20000
      });
      const html = await response.body.text();
      if (!html.includes('ondemand.s')) continue;
      return { account, transaction: await ClientTransaction.create(parseHTML(html).window.document) };
    } catch { /* try the next session */ }
  }
  throw new Error('No session could build a transaction generator.');
}

const { account: reader, transaction } = await readerWithTransaction();

async function stateOf(handle) {
  const url = new URL(`https://x.com/i/api/graphql/${template.queryId}/UserByScreenName`);
  const variables = { ...template.variables, screen_name: handle };
  delete variables.cursor;
  url.searchParams.set('variables', JSON.stringify(variables));
  if (template.features) url.searchParams.set('features', JSON.stringify(template.features));
  const response = await request(url, {
    method: 'GET', dispatcher: dispatcherFor(reader),
    headers: authHeaders(reader, {
      'content-type': 'application/json',
      referer: `https://x.com/${handle}`,
      'x-client-transaction-id': await transaction.generateTransactionId('GET', url.pathname)
    }),
    headersTimeout: 25000, bodyTimeout: 25000
  });
  const payload = JSON.parse(await response.body.text());
  const result = payload?.data?.user?.result || {};
  return {
    typename: result.__typename || null,
    reason: result.unavailable_message?.text || result.reason || null,
    createdAt: result.legacy?.created_at || result.core?.created_at || null
  };
}

// A suspended account is simply absent from the lookup, which is itself a
// signal — but it is reported as unresolved rather than guessed at.
const resolvedHandles = await handlesByTwid(reader, accounts);

const rows = [];
for (const [index, account] of accounts.entries()) {
  const handle = account.screenName || resolvedHandles.get(String(twidOf(account) || '')) || null;
  const row = { slot: index + 1, accountKey: account.accountKey, tier: account.protectionTier || 'protected', handle };
  if (!handle) {
    row.state = 'unknown';
    row.note = 'X did not return this id from the identity lookup, which usually means the account is gone';
  } else {
    try {
      const state = await stateOf(handle);
      row.state = state.typename === 'User' ? 'active' : (state.reason || state.typename || 'unavailable');
      row.createdAt = state.createdAt;
    } catch (error) { row.state = 'error'; row.note = error.message?.slice(0, 60); }
  }
  rows.push(row);
  console.log(JSON.stringify(row));
}

const tally = {};
for (const row of rows) tally[row.state] = (tally[row.state] || 0) + 1;
const active = rows.filter(row => row.state === 'active');
console.log(JSON.stringify({
  type: 'summary',
  total: rows.length,
  tally,
  activeAccounts: active.map(row => row.handle),
  warning: active.length < rows.length
    ? 'Suspended accounts still pass /readiness and still serve non-search endpoints.'
    : null
}));
if (outPath) await writeFile(resolve(outPath), `${JSON.stringify(rows, null, 1)}\n`);
