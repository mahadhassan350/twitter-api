// Read-only profile visibility check. Uses one session; stops on any denial.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { request } from 'undici';
const { loadStoredOperations } = await import(pathToFileURL(resolve('src/services/operationStore.js')).href);
const { accounts } = JSON.parse(await readFile(process.env.ACCOUNT_STORE_PATH || '/data/accounts.json', 'utf8'));
const actors = accounts.map((account, index) => {
  const raw = /(?:^|;\s*)twid=([^;]+)/.exec(account.cookieString || '')?.[1];
  let id;
  try { id = decodeURIComponent(raw || '').replace(/^"?u=/, '').replace(/"$/, ''); } catch { id = ''; }
  return { slot: index + 1, id: /^\d{1,20}$/.test(id) ? id : null };
});
const account = accounts[0];
const headers = { authorization: account.authorization, cookie: account.cookieString,
  'x-csrf-token': account.csrfToken, 'user-agent': account.userAgent || 'Mozilla/5.0',
  'x-twitter-active-user': 'yes', 'x-twitter-auth-type': account.authType || 'OAuth2Session',
  'x-twitter-client-language': 'en', referer: 'https://x.com/' };
async function read(url) {
  const response = await request(url, { headers, headersTimeout: 12000, bodyTimeout: 12000, maxRedirections: 0 });
  let payload;
  try { payload = JSON.parse(await response.body.text()); } catch { payload = {}; }
  if ([401, 403, 429].includes(response.statusCode)) {
    console.log(JSON.stringify({ type: 'stopped', httpStatus: response.statusCode,
      errors: (payload.errors || []).map(error => ({ code: error.code, message: error.message })) }));
    process.exit(1);
  }
  return { status: response.statusCode, payload };
}
const allTimelines = process.env.AUDIT_ALL_TIMELINES === '1';
const timelineMode = allTimelines || process.argv.includes('--unresolved-timelines');
if (timelineMode) {
  const operation = (await loadStoredOperations()).find(item => item.operationName === 'UserTweets');
  if (!operation?.queryId) throw new Error('Missing captured UserTweets operation.');
  const counts = {};
  for (const actor of actors.filter(actor => allTimelines || [5, 12, 13, 15, 19, 20, 22].includes(actor.slot))) {
    if (!actor.id) throw new Error(`Missing actor ID for slot ${actor.slot}`);
    const url = new URL(`https://x.com/i/api/graphql/${operation.queryId}/UserTweets`);
    const variables = { ...operation.variables, userId: actor.id, count: 1 };
    delete variables.cursor;
    url.searchParams.set('variables', JSON.stringify(variables));
    if (operation.features) url.searchParams.set('features', JSON.stringify(operation.features));
    if (operation.fieldToggles) url.searchParams.set('fieldToggles', JSON.stringify(operation.fieldToggles));
    const { status, payload } = await read(url);
    const user = payload.data?.user?.result;
    const unavailableMessage = user?.unavailable_message?.text || user?.message || user?.tombstone?.text?.text || null;
    const result = { slot: actor.slot, httpStatus: status, type: user?.__typename || null,
      reason: user?.reason || null, unavailableMessage, returnedStatusFields: Object.keys(user || {}),
      errors: (payload.errors || []).map(error => ({ code: error.code, message: error.message })) };
    result.classification = user?.__typename === 'UserUnavailable' && /suspend/i.test([user.reason, unavailableMessage].join(' ')) ? 'explicit_profile_suspension'
      : user?.__typename === 'User' ? 'profile_returned' : 'inconclusive';
    counts[result.classification] = (counts[result.classification] || 0) + 1;
    console.log(JSON.stringify(result));
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  console.log(JSON.stringify({ type: 'summary', checkedAt: new Date().toISOString(), classifications: counts }));
  process.exit();
}
const url = new URL('https://x.com/i/api/1.1/friendships/lookup.json');
url.searchParams.set('user_id', actors.filter(actor => actor.id).map(actor => actor.id).join(','));
const mapping = await read(url);
if (!Array.isArray(mapping.payload)) {
  console.log(JSON.stringify({ type: 'mapping_unavailable', httpStatus: mapping.status }));
  process.exit(1);
}
const operation = (await loadStoredOperations()).find(item => item.operationName === 'UserByScreenName');
const counts = {};
for (const actor of actors) {
  const username = mapping.payload.find(item => item.id_str === actor.id)?.screen_name;
  const result = { slot: actor.slot, username: username || null, classification: 'identity_unavailable' };
  if (/^[A-Za-z0-9_]{1,15}$/.test(username || '')) {
    const url = new URL(`https://x.com/i/api/graphql/${operation.queryId}/UserByScreenName`);
    url.searchParams.set('variables', JSON.stringify({ ...operation.variables, screen_name: username }));
    if (operation.features) url.searchParams.set('features', JSON.stringify(operation.features));
    if (operation.fieldToggles) url.searchParams.set('fieldToggles', JSON.stringify(operation.fieldToggles));
    const { status, payload } = await read(url);
    const user = payload.data?.user?.result;
    result.httpStatus = status;
    result.type = user?.__typename || null;
    result.reason = user?.reason || null;
    result.errors = (payload.errors || []).map(error => ({ code: error.code, message: error.message }));
    result.classification = user?.__typename === 'UserUnavailable' && /suspend/i.test(user.reason || '') ? 'explicit_profile_suspension'
      : user?.__typename === 'User' && user.rest_id === actor.id ? 'own_profile_available'
      : 'profile_status_inconclusive';
  }
  counts[result.classification] = (counts[result.classification] || 0) + 1;
  console.log(JSON.stringify(result));
  await new Promise(resolve => setTimeout(resolve, 1000));
}
console.log(JSON.stringify({ type: 'summary', checkedAt: new Date().toISOString(), total: actors.length, classifications: counts }));
