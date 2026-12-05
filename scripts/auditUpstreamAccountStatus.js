// Read-only, one captured profile lookup per saved account, without retries.
// Run inside the production container; credentials never leave its memory/output.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { request } from 'undici';

const source = file => import(pathToFileURL(resolve('src', file)).href);
const { loadStoredOperations } = await source('services/operationStore.js');
const { firstUser } = await source('services/normalizer.js');
const { accounts } = JSON.parse(await readFile(process.env.ACCOUNT_STORE_PATH || '/data/accounts.json', 'utf8'));
const operation = (await loadStoredOperations()).find(item => item.operationName === 'UserByScreenName');
if (!operation?.queryId || !Array.isArray(accounts)) throw new Error('Missing saved profile operation or accounts.');
const startedAt = new Date().toISOString();
const results = [];
for (let index = 0; index < accounts.length; index += 1) {
  const account = accounts[index];
  const result = { slot: index + 1, checkedAt: new Date().toISOString() };
  try {
    const url = new URL(`https://x.com/i/api/graphql/${operation.queryId}/UserByScreenName`);
    const variables = { ...operation.variables, screen_name: 'NASA' };
    delete variables.cursor;
    url.searchParams.set('variables', JSON.stringify(variables));
    if (operation.features) url.searchParams.set('features', JSON.stringify(operation.features));
    if (operation.fieldToggles) url.searchParams.set('fieldToggles', JSON.stringify(operation.fieldToggles));
    const response = await request(url, {
      headers: {
        authorization: account.authorization, cookie: account.cookieString,
        'x-csrf-token': account.csrfToken, 'user-agent': account.userAgent || 'Mozilla/5.0',
        'x-twitter-active-user': 'yes', 'x-twitter-auth-type': account.authType || 'OAuth2Session',
        'x-twitter-client-language': account.clientLanguage || 'en', referer: 'https://x.com/NASA'
      }, headersTimeout: 12000, bodyTimeout: 12000, maxRedirections: 0
    });
    const text = await response.body.text();
    let payload;
    try { payload = JSON.parse(text); } catch { payload = {}; }
    const errors = Array.isArray(payload.errors) ? payload.errors : [];
    result.httpStatus = response.statusCode;
    result.errors = errors.map(error => ({ code: error.code ?? null, message: String(error.message || '').slice(0, 250) }));
    const codes = errors.map(error => Number(error.code));
    result.rateLimitRemaining = response.headers['x-rate-limit-remaining'] ?? null;
    result.rateLimitReset = response.headers['x-rate-limit-reset'] ?? null;
    result.classification = codes.includes(64) ? 'explicit_sender_suspension'
      : codes.includes(326) ? 'locked_or_restricted'
      : response.statusCode === 429 || codes.includes(88) ? 'rate_limited'
      : codes.some(code => [32, 89, 215].includes(code)) || response.statusCode === 401 ? 'authentication_rejected'
      : response.statusCode === 200 && !errors.length && firstUser(payload)?.username?.toLowerCase() === 'nasa' ? 'authenticated_profile_lookup_passed'
      : 'inconclusive';
    result.challengeResponse = !errors.length && /captcha|cloudflare|challenge-platform/i.test(text);
  } catch (error) {
    result.classification = 'network_error';
    result.error = error.code || error.cause?.code || error.name;
  }
  results.push(result);
  console.log(JSON.stringify({ type: 'account', ...result }));
  await new Promise(resolve => setTimeout(resolve, 1000));
}
console.log(JSON.stringify({ type: 'summary', startedAt, completedAt: new Date().toISOString(), total: results.length,
  classifications: results.reduce((counts, item) => ({ ...counts, [item.classification]: (counts[item.classification] || 0) + 1 }), {}) }));
