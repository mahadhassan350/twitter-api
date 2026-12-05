// Resolve one X username and compare its ID with saved upstream identities.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { request } from 'undici';

const username = String(process.env.LOOKUP_USERNAME || '').replace(/^@/, '');
if (!/^[A-Za-z0-9_]{1,15}$/.test(username)) throw new Error('LOOKUP_USERNAME is invalid.');
const source = file => import(pathToFileURL(resolve('src', file)).href);
const { loadStoredOperations } = await source('services/operationStore.js');
const { firstUser } = await source('services/normalizer.js');
const { accounts } = JSON.parse(await readFile(process.env.ACCOUNT_STORE_PATH || '/data/accounts.json', 'utf8'));
const operation = (await loadStoredOperations()).find(item => item.operationName === 'UserByScreenName');
if (!operation || !Array.isArray(accounts) || accounts.length === 0) throw new Error('Required data unavailable.');

const observer = accounts[0];
const url = new URL(`https://x.com/i/api/graphql/${operation.queryId}/UserByScreenName`);
url.searchParams.set('variables', JSON.stringify({ ...operation.variables, screen_name: username }));
if (operation.features) url.searchParams.set('features', JSON.stringify(operation.features));
if (operation.fieldToggles) url.searchParams.set('fieldToggles', JSON.stringify(operation.fieldToggles));
const response = await request(url, { headers: {
  authorization: observer.authorization, cookie: observer.cookieString,
  'x-csrf-token': observer.csrfToken, 'user-agent': observer.userAgent || 'Mozilla/5.0',
  'x-twitter-active-user': 'yes', 'x-twitter-auth-type': observer.authType || 'OAuth2Session',
  'x-twitter-client-language': observer.clientLanguage || 'en', referer: `https://x.com/${username}`
}, headersTimeout: 12000, bodyTimeout: 12000, maxRedirections: 0 });
let payload;
try { payload = JSON.parse(await response.body.text()); } catch { payload = {}; }
const user = firstUser(payload);
const resolvedId = String(user?.id || '');
const slots = [];
for (let index = 0; index < accounts.length; index += 1) {
  const raw = /(?:^|;\s*)twid=([^;]+)/.exec(accounts[index].cookieString || '')?.[1];
  let id = '';
  try { id = decodeURIComponent(raw || '').replace(/^"?u=/, '').replace(/"$/, ''); } catch {}
  if (resolvedId && id === resolvedId) slots.push(index + 1);
}
console.log(JSON.stringify({ username: user?.username || username, resolvedId: resolvedId || null,
  httpStatus: response.statusCode, isUpstreamAccount: slots.length > 0, slots, poolSize: accounts.length }));
