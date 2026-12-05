// Run inside the production container. Never prints session secrets, actor IDs, or response data.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { request } from 'undici';

const source = (file) => import(pathToFileURL(resolve('src', file)).href);
const { loadStoredOperations } = await source('services/operationStore.js');
const { firstUser } = await source('services/normalizer.js');
const stagedPath = process.env.ONBOARDING_STORE_PATH;
if (!stagedPath) throw new Error('ONBOARDING_STORE_PATH is required.');

const staged = JSON.parse(await readFile(stagedPath, 'utf8')).accounts;
const operation = (await loadStoredOperations()).find((item) => item.operationName === 'UserByScreenName');
if (!operation || !Array.isArray(staged) || staged.length === 0) {
  throw new Error('Missing UserByScreenName operation or staged accounts.');
}

const actorIds = staged.map((account) => actorIdFromCookie(account.cookieString));
const distinctActors = actorIds.every(Boolean) && new Set(actorIds).size === staged.length;
const results = [];

for (let index = 0; index < staged.length; index += 1) {
  const account = staged[index];
  const url = new URL(`https://x.com/i/api/graphql/${operation.queryId}/UserByScreenName`);
  const variables = { ...(operation.variables || {}), screen_name: 'NASA' };
  delete variables.cursor;
  url.searchParams.set('variables', JSON.stringify(variables));
  if (operation.features) url.searchParams.set('features', JSON.stringify(operation.features));
  if (operation.fieldToggles) url.searchParams.set('fieldToggles', JSON.stringify(operation.fieldToggles));

  const response = await request(url, {
    headers: {
      authorization: account.authorization,
      cookie: account.cookieString,
      'x-csrf-token': account.csrfToken,
      'user-agent': account.userAgent,
      'x-twitter-active-user': 'yes',
      'x-twitter-auth-type': account.authType || 'OAuth2Session',
      'x-twitter-client-language': account.clientLanguage || 'en',
      referer: 'https://x.com/NASA'
    },
    headersTimeout: 15000,
    bodyTimeout: 15000
  });
  let payload;
  try { payload = JSON.parse(await response.body.text()); } catch { payload = {}; }
  const user = firstUser(payload);
  const graphqlErrors = Array.isArray(payload.errors) ? payload.errors.length : 0;
  const passed = response.statusCode === 200
    && graphqlErrors === 0
    && user?.username?.toLowerCase() === 'nasa';
  results.push({ index: index + 1, status: response.statusCode, graphqlErrors, realUser: Boolean(user), passed });
}

const passed = distinctActors && results.every((item) => item.passed);
console.log(JSON.stringify({ stagedAccounts: staged.length, distinctActors, results, passed }));
process.exit(passed ? 0 : 1);

function actorIdFromCookie(cookieString = '') {
  const raw = /(?:^|;\s*)twid=([^;]+)/.exec(cookieString)?.[1];
  if (!raw) return null;
  try {
    const value = decodeURIComponent(raw).replace(/^"?u=/, '').replace(/"$/, '');
    return /^\d{1,19}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}
