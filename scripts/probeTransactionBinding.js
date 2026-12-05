// Is a generated x-client-transaction-id bound to the session whose document
// produced it? The pool builds one generator from a single account's document
// and then uses it for every account, so if the id is session-bound most
// requests get an empty 404 that looks like a retired query id.
import { readFile, readdir } from 'node:fs/promises';
import { request } from 'undici';
import { ClientTransaction } from '@lami/x-client-transaction-id';
import { parseHTML } from 'linkedom';

const dir = process.env.CAPTURE_DIR;
const files = (await readdir(dir)).filter(name => /^account-\d+\.json$/.test(name)).sort();
async function sessionOf(file) {
  const raw = JSON.parse(await readFile(`${dir}/${file}`, 'utf8'));
  return raw.accounts?.length ? raw.accounts[0] : (raw.account || raw);
}
const a = await sessionOf(files[0]);
const b = await sessionOf(files[1]);

const store = JSON.parse(await readFile(process.env.OPERATION_STORE_PATH || 'sessions/x-operations.json', 'utf8'));
const tpl = (store.operations || store).find(item => item.operationName === 'SearchTimeline');

async function generatorFor(account) {
  const shell = await request('https://x.com/home', {
    headers: {
      accept: 'text/html', cookie: account.cookieString,
      'user-agent': account.userAgent || 'Mozilla/5.0',
      'accept-language': account.acceptLanguage || 'en-US,en;q=0.9'
    },
    headersTimeout: 25000, bodyTimeout: 25000
  });
  const document = parseHTML(await shell.body.text()).window.document;
  if (!document.documentElement.outerHTML.includes('ondemand.s')) throw new Error('no ondemand script');
  return ClientTransaction.create(document);
}

async function search(account, transaction, label) {
  const url = new URL(`https://x.com/i/api/graphql/${tpl.queryId}/SearchTimeline`);
  const variables = { ...tpl.variables, rawQuery: 'openai', count: 5 };
  delete variables.cursor;
  url.searchParams.set('variables', JSON.stringify(variables));
  url.searchParams.set('features', JSON.stringify(tpl.features));
  const headers = {
    authorization: account.authorization, cookie: account.cookieString,
    'x-csrf-token': account.csrfToken, 'user-agent': account.userAgent || 'Mozilla/5.0',
    'x-twitter-active-user': 'yes', 'x-twitter-auth-type': account.authType || 'OAuth2Session',
    'x-twitter-client-language': account.clientLanguage || 'en',
    'content-type': 'application/json', referer: 'https://x.com/search?q=openai&src=typed_query',
    'x-client-transaction-id': await transaction.generateTransactionId('GET', url.pathname)
  };
  const response = await request(url, { method: 'GET', headers, headersTimeout: 25000, bodyTimeout: 25000 });
  const body = await response.body.text();
  let payload = {}; try { payload = JSON.parse(body); } catch { /* html */ }
  console.log(JSON.stringify({
    label, status: response.statusCode, bodyBytes: body.length,
    hasData: Boolean(payload?.data && Object.keys(payload.data).length)
  }));
}

const generatorA = await generatorFor(a);
// Same session that produced the document:
await search(a, generatorA, 'document=A request=A');
// A different session, exactly what the pool does today:
await search(b, generatorA, 'document=A request=B');
// And again with A, to rule out single-use ids:
await search(a, generatorA, 'document=A request=A (second id)');
const generatorB = await generatorFor(b);
await search(b, generatorB, 'document=B request=B');
