// Read-only own-profile status check through X's users/show endpoint.
// Emits slot numbers and status classifications only; never credentials.
import { readFile } from 'node:fs/promises';
import { request } from 'undici';

const { accounts } = JSON.parse(await readFile(process.env.ACCOUNT_STORE_PATH || '/data/accounts.json', 'utf8'));
if (!Array.isArray(accounts) || accounts.length === 0) throw new Error('No saved accounts.');
const observer = accounts[0];
const headers = {
  authorization: observer.authorization,
  cookie: observer.cookieString,
  'x-csrf-token': observer.csrfToken,
  'user-agent': observer.userAgent || 'Mozilla/5.0',
  'x-twitter-active-user': 'yes',
  'x-twitter-auth-type': observer.authType || 'OAuth2Session',
  'x-twitter-client-language': observer.clientLanguage || 'en',
  referer: 'https://x.com/'
};

const counts = {};
for (let index = 0; index < accounts.length; index += 1) {
  const raw = /(?:^|;\s*)twid=([^;]+)/.exec(accounts[index].cookieString || '')?.[1];
  let id = '';
  try { id = decodeURIComponent(raw || '').replace(/^"?u=/, '').replace(/"$/, ''); } catch {}
  const result = { slot: index + 1, classification: 'identity_unavailable' };
  if (/^\d{1,20}$/.test(id)) {
    const url = new URL('https://api.twitter.com/1.1/users/show.json');
    url.searchParams.set('user_id', id);
    url.searchParams.set('include_entities', 'false');
    const response = await request(url, {
      headers, headersTimeout: 12000, bodyTimeout: 12000, maxRedirections: 0
    });
    let payload;
    try { payload = JSON.parse(await response.body.text()); } catch { payload = {}; }
    const errors = Array.isArray(payload.errors) ? payload.errors : [];
    const codes = errors.map(error => Number(error.code));
    result.httpStatus = response.statusCode;
    result.errorCodes = codes;
    result.classification = codes.includes(63) ? 'explicit_profile_suspension'
      : codes.includes(50) ? 'profile_not_found'
      : response.statusCode === 200 && String(payload.id_str || payload.id) === id ? 'profile_available'
      : [401, 403, 429].includes(response.statusCode) ? 'observer_denied'
      : 'inconclusive';
  }
  counts[result.classification] = (counts[result.classification] || 0) + 1;
  console.log(JSON.stringify(result));
  if (result.classification === 'observer_denied') process.exit(1);
  await new Promise(resolve => setTimeout(resolve, 1000));
}
console.log(JSON.stringify({ type: 'summary', checkedAt: new Date().toISOString(), total: accounts.length,
  classifications: counts }));
