// Bounded, read-only discovery using one existing healthy session. Run inside
// the API container. No session store, production code, or customer data is written.
import { readFile } from 'node:fs/promises';
import { request } from 'undici';
import { ClientTransaction } from '@lami/x-client-transaction-id';
import { parseHTML } from 'linkedom';

const mode = process.env.BATCH_DISCOVERY_MODE || 'rest';
if (!['rest', 'graphql', 'profiles', 'profileAlternative', 'screenNameBatch', 'pagination', 'collect5000'].includes(mode)) throw new Error('Unsupported discovery mode.');
const stored = JSON.parse(await readFile(process.env.ACCOUNT_STORE_PATH || 'sessions/accounts.json', 'utf8'));
const snapshot = await fetch('http://127.0.0.1:3000/accounts/stats', {
  headers: { 'x-rapidapi-proxy-secret': process.env.RAPIDAPI_PROXY_SECRET,
    'x-rapidapi-user': 'internal-batch-discovery' }, signal: AbortSignal.timeout(10000)
}).then((response) => response.json());
const healthy = snapshot.accounts?.find((item) => !(item.globalCooldownUntil > Date.now())
  && item.failCount < 5 && !(item.cooldownUntil > Date.now()));
const account = stored.accounts?.find((item) => item.accountKey === healthy?.accountKey);
if (!account?.authorization || !account?.cookieString) throw new Error('No eligible session for a bounded discovery probe.');
const baseHeaders = {
  accept: 'application/json', authorization: account.authorization,
  cookie: account.cookieString, 'x-csrf-token': account.csrfToken,
  'user-agent': account.userAgent || 'Mozilla/5.0',
  'accept-language': account.acceptLanguage || 'en-US,en;q=0.9',
  'x-twitter-active-user': 'yes', 'x-twitter-auth-type': account.authType || 'OAuth2Session',
  'x-twitter-client-language': account.clientLanguage || 'en', referer: 'https://x.com/'
};
const publicSubject = process.env.BATCH_DISCOVERY_SUBJECT || '2244994945';
if (!['2244994945', '44196397', '34743251'].includes(publicSubject)) throw new Error('Unsupported public smoke subject.');
const results = [];
let limited = false;
async function probe(label, url, extraHeaders = {}, chosenAccount = account) {
  if (limited) return null;
  const started = performance.now();
  try {
    const response = await request(url, { method: 'GET', headers: { ...baseHeaders,
      authorization: chosenAccount.authorization, cookie: chosenAccount.cookieString,
      'x-csrf-token': chosenAccount.csrfToken, 'user-agent': chosenAccount.userAgent || baseHeaders['user-agent'], ...extraHeaders },
      headersTimeout: 8000, bodyTimeout: 8000, maxRedirections: 0 });
    const text = await response.body.text();
    let payload;
    try { payload = JSON.parse(text); } catch { payload = null; }
    const row = {
      operation: label, status: response.statusCode,
      duration_ms: Math.round(performance.now() - started), bytes: Buffer.byteLength(text),
      content_type: response.headers['content-type'] || null,
      server: response.headers.server || null,
      ...(response.statusCode === 403 && !payload ? {
        denial_title: (/<title>([^<]{0,120})<\/title>/i.exec(text)?.[1] || '').replace(/[^A-Za-z0-9 .,!|:-]/g, '')
      } : {}),
      error_codes: Array.isArray(payload?.errors) ? payload.errors.map((item) => item.code).filter((value) => typeof value === 'number') : [],
      limit: Number(response.headers['x-rate-limit-limit']) || null,
      remaining: response.headers['x-rate-limit-remaining'] === undefined ? null : Number(response.headers['x-rate-limit-remaining']),
      reset_epoch_seconds: Number(response.headers['x-rate-limit-reset']) || null
    };
    results.push(row);
    if (response.statusCode === 429) limited = true;
    if (mode !== 'collect5000') await new Promise((resolve) => setTimeout(resolve, 1000));
    return { payload, row };
  } catch (error) {
    results.push({ operation: label, error: error.code || error.name,
      duration_ms: Math.round(performance.now() - started) });
    return null;
  }
}
function restUrl(path, params, origin = 'https://x.com/i/api/1.1/') {
  const url = new URL(path, origin);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url;
}
if (mode === 'rest') {
  let sampleIds = [publicSubject, '44196397'];
  for (const [label, path] of [['legacy_followers_ids_5000', 'followers/ids.json'], ['legacy_following_ids_5000', 'friends/ids.json']]) {
    const result = await probe(label, restUrl(path, { user_id: publicSubject, count: '5000', stringify_ids: 'true', cursor: '-1' }));
    if (result) {
      result.row.id_count = Array.isArray(result.payload?.ids) ? result.payload.ids.length : null;
      result.row.has_next_cursor = Boolean(result.payload?.next_cursor_str && result.payload.next_cursor_str !== '0');
      if (result.payload?.ids?.length >= 100) sampleIds = result.payload.ids.slice(0, 100).map(String);
    }
  }
  const profiles = await probe('legacy_users_lookup', restUrl('users/lookup.json', { user_id: sampleIds.join(','), include_entities: 'false' }));
  if (profiles) profiles.row.user_count = Array.isArray(profiles.payload) ? profiles.payload.length : null;
  const relationships = await probe('legacy_friendships_lookup', restUrl('friendships/lookup.json', { user_id: sampleIds.join(',') }));
  if (relationships) {
    relationships.row.relationship_count = Array.isArray(relationships.payload) ? relationships.payload.length : null;
    relationships.row.explicit_connections = Array.isArray(relationships.payload)
      && relationships.payload.every((item) => Array.isArray(item.connections));
  }
  const pair = await probe('legacy_friendship_show', restUrl('friendships/show.json', { source_id: publicSubject, target_id: '44196397' }));
  if (pair) pair.row.explicit_pair_state = typeof pair.payload?.relationship?.source?.following === 'boolean';
  const official = await probe('official_legacy_followers_ids', restUrl('followers/ids.json', { user_id: publicSubject, count: '5000', stringify_ids: 'true', cursor: '-1' }, 'https://api.x.com/1.1/'));
  if (official) official.row.id_count = Array.isArray(official.payload?.ids) ? official.payload.ids.length : null;
} else {
  const operations = JSON.parse(await readFile(process.env.OPERATION_STORE_PATH || 'sessions/x-operations.json', 'utf8')).operations || [];
  const relevant = ['Followers', 'Following', 'UserResultsByRestIds', 'UsersByRestIds', 'UsersByScreenNames', 'UserByRestId', 'FriendshipsLookup', 'CreateFriendship', 'DestroyFriendship'];
  const home = await fetch('https://x.com/home', { headers: { accept: 'text/html', cookie: account.cookieString,
    'user-agent': baseHeaders['user-agent'] }, signal: AbortSignal.timeout(10000) });
  const html = await home.text();
  const match = /<script\b[^>]*\bsrc=["']([^"']*\/responsive-web\/client-web\/main\.[^"']+\.js)["']/i.exec(html);
  let bundle = '';
  if (match) {
    const bundleUrl = new URL(match[1], 'https://x.com');
    if (bundleUrl.origin === 'https://abs.twimg.com') bundle = await fetch(bundleUrl, { signal: AbortSignal.timeout(10000) }).then((response) => response.text());
  }
  const discovered = new Map();
  for (const item of bundle.matchAll(/queryId:"([A-Za-z0-9_-]+)",operationName:"([A-Za-z0-9_]+)"/g)) discovered.set(item[2], item[1]);
  results.push({ operation: 'current_web_bundle', status: home.status,
    relevant_operations: relevant.map((name) => ({ name, captured: operations.some((item) => item.operationName === name), current_bundle: discovered.has(name) })) });
  let generator;
  try { generator = await ClientTransaction.create(parseHTML(html).window.document); }
  catch { results.push({ operation: 'transaction_header_generation', available: false }); }
  async function graphqlProbe(name, template, variables, label, chosenAccount = account) {
    if (!template) return null;
    const queryIds = [template.queryId, discovered.get(name)].filter((value, index, values) => value && values.indexOf(value) === index);
    for (const queryId of queryIds) {
      const url = new URL(`https://x.com/i/api/graphql/${queryId}/${name}`);
      url.searchParams.set('variables', JSON.stringify(variables));
      if (template.features) url.searchParams.set('features', JSON.stringify(template.features));
      if (template.fieldToggles) url.searchParams.set('fieldToggles', JSON.stringify(template.fieldToggles));
      const headers = Object.fromEntries(Object.entries(template.headers || {}).filter(([key]) =>
        ['x-client-transaction-id', 'sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform'].includes(key)));
      if (generator) headers['x-client-transaction-id'] = await generator.generateTransactionId('GET', url.pathname);
      const result = await probe(label, url, headers, chosenAccount);
      if (!result || result.row.status !== 404) return result;
    }
    return null;
  }
  function inspectUsers(payload) {
    const users = new Map();
    const entryIds = new Set();
    const bottoms = [];
    const visit = (value) => {
      if (!value || typeof value !== 'object') return;
      if ((value.__typename === 'User' || value.legacy?.screen_name) && /^[0-9]+$/.test(value.rest_id || '')) {
        const previous = users.get(value.rest_id);
        if (!previous || Object.keys(value.legacy || {}).length > Object.keys(previous.legacy || {}).length) users.set(value.rest_id, value);
      }
      const entryId = /^user-([0-9]+)$/.exec(value.entryId || '');
      if (entryId) entryIds.add(entryId[1]);
      if (value.cursorType === 'Bottom' && typeof value.value === 'string') bottoms.push(value.value);
      for (const child of Object.values(value)) if (child && typeof child === 'object') visit(child);
    };
    visit(payload);
    return { users, entryIds, cursor: bottoms.at(-1) };
  }
  const template = operations.find((item) => item.operationName === 'Followers');
  const allIds = new Set();
  let cursor;
  if (template && mode === 'collect5000') {
    const slotLimit = Number(process.env.BATCH_DISCOVERY_SLOTS || 8);
    const slotOffset = Number(process.env.BATCH_DISCOVERY_ACCOUNT_OFFSET || 0);
    const targetCount = Number(process.env.BATCH_DISCOVERY_TARGET || 5000);
    if (![1, 8].includes(slotLimit) || ![1000, 5000].includes(targetCount) || ![0, 8].includes(slotOffset)) throw new Error('Unsupported bounded collection settings.');
    const eligible = snapshot.accounts.filter((state) => !(state.globalCooldownUntil > Date.now())
      && !(state.operationCooldowns?.Followers > Date.now()) && state.failCount < 5
      && (!(state.operationRateLimits?.Followers?.reset_at > Date.now())
        || state.operationRateLimits.Followers.remaining >= 30))
      .map((state) => stored.accounts.find((item) => item.accountKey === state.accountKey)).filter(Boolean).slice(slotOffset, slotOffset + slotLimit);
    const lastUsed = new Map();
    const spent = new Map();
    const used = new Set();
    const cursors = new Set();
    const began = performance.now();
    let stopReason = 'page_budget';
    let pages = 0;
    let emptyPages = 0;
    const perSlotBudget = slotLimit === 1 ? 25 : 15;
    for (; pages < 120 && allIds.size < targetCount; pages += 1) {
      if (performance.now() - began > 150000) { stopReason = 'deadline'; break; }
      const chosen = eligible.find((item, index) => index >= pages % Math.max(1, eligible.length)
        && (spent.get(item.accountKey) || 0) < perSlotBudget)
        || eligible.find((item) => (spent.get(item.accountKey) || 0) < perSlotBudget);
      if (!chosen) { stopReason = 'reserved_capacity'; break; }
      const wait = 1000 - (Date.now() - (lastUsed.get(chosen.accountKey) || 0));
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      const variables = { ...template.variables, userId: publicSubject, count: 200 };
      delete variables.cursor;
      if (cursor) variables.cursor = cursor;
      lastUsed.set(chosen.accountKey, Date.now());
      spent.set(chosen.accountKey, (spent.get(chosen.accountKey) || 0) + 1);
      used.add(chosen.accountKey);
      const result = await graphqlProbe('Followers', template, variables, `collection_page_${pages + 1}`, chosen);
      if (!result || result.row.status !== 200 || result.payload?.errors?.length) { stopReason = 'upstream_error'; break; }
      const parsed = inspectUsers(result.payload);
      emptyPages = parsed.entryIds.size ? 0 : emptyPages + 1;
      if (emptyPages >= 3 && parsed.cursor) { stopReason = 'repeated_empty_pages_with_cursor'; break; }
      for (const id of parsed.entryIds) allIds.add(id);
      if (result.row.remaining !== null && result.row.remaining <= 15) spent.set(chosen.accountKey, perSlotBudget);
      cursor = parsed.cursor;
      if (allIds.size >= targetCount) { stopReason = 'target_reached'; pages += 1; break; }
      if (!cursor) { stopReason = 'collection_complete'; pages += 1; break; }
      if (cursors.has(cursor)) { stopReason = 'repeated_cursor'; break; }
      cursors.add(cursor);
      if ((pages + 1) % 20 === 0) process.stdout.write(`${JSON.stringify({ progress_pages: pages + 1,
        unique_member_ids: allIds.size, duration_ms: Math.round(performance.now() - began) })}\n`);
    }
    const rows = results.filter((row) => row.operation.startsWith('collection_page_'));
    const latencies = rows.map((row) => row.duration_ms).sort((a, b) => a - b);
    const summary = { operation: 'web_follower_5000_collection_proof', stop_reason: stopReason,
      verified_unique_member_ids: allIds.size, requested_ids: targetCount,
      upstream_requests: rows.length, account_slots_used: used.size,
      duration_ms: Math.round(performance.now() - began),
      page_p50_ms: latencies[Math.floor(latencies.length * 0.5)] || null,
      page_p95_ms: latencies[Math.min(latencies.length - 1, Math.ceil(latencies.length * 0.95) - 1)] || null,
      response_bytes: rows.reduce((sum, row) => sum + (row.bytes || 0), 0),
      minimum_observed_remaining: Math.min(...rows.map((row) => row.remaining).filter((value) => value !== null)),
      last_http_status: rows.at(-1)?.status || null };
    for (let index = results.length - 1; index >= 0; index -= 1) if (results[index].operation.startsWith('collection_page_')) results.splice(index, 1);
    results.push(summary);
  }
  if (template && ['graphql', 'pagination', 'screenNameBatch'].includes(mode)) for (let page = 0; page < 2; page += 1) {
    const variables = { ...template.variables, userId: publicSubject, count: mode === 'pagination' ? 200 : 100 };
    delete variables.cursor;
    if (cursor) variables.cursor = cursor;
    const result = await graphqlProbe('Followers', template, variables, `web_followers_page_${page + 1}`);
    if (!result || result.row.status !== 200) break;
    const { users, entryIds, cursor: nextCursor } = inspectUsers(result.payload);
    const before = allIds.size;
    for (const id of entryIds) allIds.add(id);
    cursor = nextCursor;
    Object.assign(result.row, { page_user_count: users.size, new_unique_ids: allIds.size - before,
      user_entry_id_count: entryIds.size, total_unique_ids: allIds.size, has_bottom_cursor: Boolean(cursor) });
    if (!cursor) break;
  }
  const sampleIds = allIds.size >= 100 ? [...allIds].slice(0, 100) : [publicSubject, '44196397'];
  const batchTemplate = operations.find((item) => item.operationName === 'UsersByRestIds');
  if (batchTemplate && !['pagination', 'collect5000', 'profileAlternative', 'screenNameBatch'].includes(mode)) {
    results.push({ operation: 'batch_template_metadata',
      variable_keys: Object.keys(batchTemplate.variables || {}), feature_count: Object.keys(batchTemplate.features || {}).length,
      bundle_operation_type: /operationName:"UsersByRestIds",operationType:"([A-Za-z]+)"/.exec(bundle)?.[1] || null });
    const variables = { ...batchTemplate.variables, userIds: sampleIds };
    const result = await graphqlProbe('UsersByRestIds', batchTemplate, variables, 'web_users_batch_lookup');
    if (result) Object.assign(result.row, { requested_users: sampleIds.length,
      returned_unique_users: inspectUsers(result.payload).users.size,
      explicit_user_collection: Array.isArray(result.payload?.data?.users) });
  }
  if (mode === 'profiles') {
    const single = operations.find((item) => item.operationName === 'UserByRestId');
    const result = await graphqlProbe('UserByRestId', single, { ...single?.variables, userId: publicSubject }, 'web_single_profile_lookup');
    if (result) result.row.returned_unique_users = inspectUsers(result.payload).users.size;
    const officialUrl = new URL('https://api.x.com/2/users');
    officialUrl.searchParams.set('ids', sampleIds.join(','));
    const official = await probe('official_v2_profile_auth_compatibility', officialUrl);
    if (official) official.row.user_count = Array.isArray(official.payload?.data) ? official.payload.data.length : null;
  }
  if (mode === 'profileAlternative') {
    results.push({ operation: 'profile_operation_names', names: [...discovered.keys()].filter((name) => /UsersBy|UserBy|Friendship|Followers|Following/.test(name)) });
    const show = await probe('legacy_single_user_show', restUrl('users/show.json', { user_id: publicSubject, include_entities: 'false' }));
    if (show) Object.assign(show.row, { verified_id_match: show.payload?.id_str === publicSubject,
      full_profile_fields_present: ['screen_name', 'description', 'followers_count', 'friends_count'].every((key) => Object.hasOwn(show.payload || {}, key)) });
    const map = await probe('id_to_username_relationship_lookup', restUrl('friendships/lookup.json', { user_id: [publicSubject, '44196397'].join(',') }));
    const handle = Array.isArray(map?.payload) ? map.payload.find((item) => item.id_str === publicSubject)?.screen_name : null;
    if (map) map.row.verified_handle_mapping = typeof handle === 'string' && /^[A-Za-z0-9_]{1,15}$/.test(handle);
    if (handle && /^[A-Za-z0-9_]{1,15}$/.test(handle)) {
      const byName = operations.find((item) => item.operationName === 'UserByScreenName');
      const result = await graphqlProbe('UserByScreenName', byName, { ...byName?.variables, screen_name: handle }, 'profile_via_verified_username');
      if (result) {
        const users = inspectUsers(result.payload).users;
        const user = users.get(publicSubject);
        Object.assign(result.row, { verified_id_match: Boolean(user),
          full_profile_fields_present: Boolean(user) && ['description', 'followers_count', 'friends_count'].every((key) => Object.hasOwn(user.legacy || {}, key)) });
      }
    }
  }
  if (mode === 'screenNameBatch') {
    const mapped = await probe('map_real_ids_to_handles', restUrl('friendships/lookup.json', { user_id: sampleIds.join(',') }));
    const records = Array.isArray(mapped?.payload) ? mapped.payload : [];
    const verified = records.filter((item) => sampleIds.includes(item.id_str) && /^[A-Za-z0-9_]{1,15}$/.test(item.screen_name || ''));
    if (mapped) mapped.row.verified_mappings = verified.length;
    const batchName = 'UsersByScreenNames';
    const offset = bundle.indexOf(`operationName:"${batchName}"`);
    const metadata = offset >= 0 ? bundle.slice(offset, offset + 7000) : '';
    const switchText = /featureSwitches:\[([^\]]*)\]/.exec(metadata)?.[1];
    let switches = [];
    try { switches = JSON.parse(`[${switchText || ''}]`); } catch {}
    const nameTemplate = operations.find((item) => item.operationName === 'UserByScreenName');
    const knownFeatures = { ...batchTemplate?.features, ...nameTemplate?.features };
    const featureValues = Object.fromEntries(switches.filter((key) => Object.hasOwn(knownFeatures, key)).map((key) => [key, knownFeatures[key]]));
    results.push({ operation: 'screen_name_batch_metadata', feature_keys: switches,
      missing_known_features: switches.filter((key) => !Object.hasOwn(knownFeatures, key)) });
    const newTemplate = { operationName: batchName, queryId: discovered.get(batchName),
      features: featureValues, headers: nameTemplate?.headers || {} };
    if (newTemplate.queryId && verified.length) {
      const result = await graphqlProbe(batchName, newTemplate, {
        screen_names: verified.map((item) => item.screen_name), withSafetyModeUserFields: true
      }, 'web_profiles_by_screen_names_batch');
      if (result) {
        const profiles = inspectUsers(result.payload).users;
        Object.assign(result.row, { requested_users: verified.length, returned_unique_users: profiles.size,
          all_requested_ids_verified: verified.every((item) => profiles.has(item.id_str)),
          full_profiles: [...profiles.values()].every((item) => item.legacy && Object.hasOwn(item.legacy, 'followers_count')),
          requested_full_profiles: verified.filter((item) => Object.hasOwn(profiles.get(item.id_str)?.legacy || {}, 'followers_count')).length,
          response_data_keys: Object.keys(result.payload?.data || {}),
          schema_error_variables: (result.payload?.errors || []).flatMap((error) =>
            [...String(error.message || '').matchAll(/\$([A-Za-z_][A-Za-z0-9_]*)/g)].map((match) => match[1])) });
      }
    }
  }
  if (mode === 'pagination') {
    const following = operations.find((item) => item.operationName === 'Following');
    const variables = { ...following?.variables, userId: publicSubject, count: 200 };
    delete variables.cursor;
    const result = await graphqlProbe('Following', following, variables, 'web_following_page_200');
    if (result) Object.assign(result.row, { returned_unique_users: inspectUsers(result.payload).users.size,
      has_bottom_cursor: Boolean(inspectUsers(result.payload).cursor) });
  }
  const relationships = mode === 'graphql' ? await probe('legacy_friendships_lookup_real_ids', restUrl('friendships/lookup.json', { user_id: sampleIds.join(',') })) : null;
  if (relationships) Object.assign(relationships.row, { requested_targets: sampleIds.length,
    relationship_count: Array.isArray(relationships.payload) ? relationships.payload.length : null,
    explicit_connections: Array.isArray(relationships.payload)
      && relationships.payload.every((item) => Array.isArray(item.connections)) });
}
process.stdout.write(`${JSON.stringify({ measured_at: new Date().toISOString(), mode,
  account_slots_used: mode === 'collect5000' ? results.find((row) => row.operation === 'web_follower_5000_collection_proof')?.account_slots_used : 1,
  results, stopped_on_rate_limit: limited })}\n`);
