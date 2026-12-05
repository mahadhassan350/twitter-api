import { randomBytes } from 'node:crypto';

import { acquireAccount, accountStats, loadPersistedAccounts, markAccountFailure,
  markAccountSuccess, recordAccountRateLimit } from './accountPool.js';
import { freshTransactionHeaders } from '../browser/transactionHeaderPool.js';
import { loadStoredOperations } from './operationStore.js';
import { queryIdFromBundle } from './xWebBundle.js';
import { mainBundleText, noteActivity, transactionIdFor } from './accountBrowserSession.js';
import { browserRequest } from './browserClient.js';
import { incrementMetric, observeLatency } from './metrics.js';
import { recordRawUpstreamResponse } from './upstreamTransferMetrics.js';
import { apiError, validId } from './batchX.js';
import { createBatchThrottle, rateLimitTiming } from './batchThrottle.js';
import { batchStateStore, readBatchProfile, writeBatchProfile } from './batchStateStore.js';
import { responseCachingEnabled } from './responseCachePolicy.js';
import { apiHeaderList } from './browserHeaders.js';

const requestCosts = new WeakMap();
const requestCost = (payload) => requestCosts.get(payload) || 1;
const collectionOperation = operation => ['Followers', 'Following'].includes(operation);
const collectionThrottle = createBatchThrottle({ readState: batchStateStore.get, writeState: batchStateStore.set,
  intervalMs: Math.max(250, Number(process.env.BATCH_X_PAGE_INTERVAL_MS || 1000)) });

// Separate from the existing 55 route implementations. Only real membership
// entries and requested profile IDs are accepted; recommendation modules are ignored.
export function parseWebFollowPage(payload, userId) {
  if (payload?.errors?.length) throw apiError(502, 'x_partial_response', 'X reported an error while collecting IDs.');
  const subject = payload?.data?.user?.result;
  if (subject?.rest_id && subject.rest_id !== userId) {
    throw apiError(502, 'x_collection_unverified', 'X did not return the requested account timeline.');
  }
  if (['UserUnavailable','UserTombstone'].includes(subject?.__typename)) {
    throw apiError(404, 'x_user_unavailable', 'X reports that the requested account is unavailable. Check the user ID and account availability.');
  }
  if (!subject) {
    const user = payload?.data?.user;
    const unresolvedUser = user && typeof user === 'object' && !Array.isArray(user) && Object.keys(user).length === 0;
    throw apiError(502, 'x_collection_unverified', 'X did not return the requested account timeline.',
      { userResolutionRequired: Boolean(unresolvedUser) });
  }
  const instructions = subject.timeline?.timeline?.instructions
    || subject.timeline_v2?.timeline?.instructions || subject.timeline?.instructions;
  if (!Array.isArray(instructions)) throw apiError(502, 'x_collection_unverified', 'X did not return a verifiable account timeline.');
  const entries = instructions.flatMap((item) => Array.isArray(item.entries) ? item.entries : item.entry ? [item.entry] : []);
  const ids = [];
  let nextCursor = null;
  for (const entry of entries) {
    if (entry.content?.cursorType === 'Bottom' && typeof entry.content.value === 'string') nextCursor = entry.content.value;
    const match = /^user-([0-9]{1,19})$/.exec(entry.entryId || '');
    if (!match || entry.content?.itemContent?.promotedMetadata) continue;
    const item = entry.content?.itemContent;
    const result = item?.user_results?.result;
    const explicitUnavailableMember = item?.itemType === 'TimelineUser'
      && item.user_results && typeof item.user_results === 'object';
    if ((!result && !explicitUnavailableMember) || (result?.rest_id && result.rest_id !== match[1])) {
      throw apiError(502, 'x_member_unverified', 'X returned an inconsistent account membership entry.', {
        membershipEntryState: { has_result: Boolean(result), item_type: entry.content?.itemContent?.itemType || null,
          result_type: result?.__typename || null, id_matches: result?.rest_id ? result.rest_id === match[1] : null,
          item_keys: Object.keys(entry.content?.itemContent || {}),
          user_results_keys: Object.keys(entry.content?.itemContent?.user_results || {}) }
      });
    }
    ids.push(match[1]);
  }
  // A verified empty final page can retain a zero-boundary cursor. Confirm it
  // with an empty membership page rather than treating any short/empty page as EOF.
  const emptyBoundary = ids.length === 0 && typeof nextCursor === 'string'
    && (nextCursor === '0' || nextCursor === '-1' || nextCursor.startsWith('0|'));
  // Termination instructions can accompany the initial populated page and a
  // valid continuation; they must not override that continuation.
  if (emptyBoundary) nextCursor = null;
  return { ids: [...new Set(ids)], nextCursor };
}

function usersById(payload) {
  const users = new Map();
  const visit = (value) => {
    if (!value || typeof value !== 'object') return;
    if ((value.__typename === 'User' || value.legacy?.screen_name) && validId(value.rest_id)) {
      const previous = users.get(value.rest_id);
      const score = (user) => Object.keys(user.legacy || {}).length
        + Object.keys(user.relationship_counts || {}).length * 5 + Object.keys(user.tweet_counts || {}).length * 2;
      if (!previous || score(value) > score(previous)) users.set(value.rest_id, value);
    }
    for (const child of Object.values(value)) if (child && typeof child === 'object') visit(child);
  };
  visit(payload);
  return users;
}

function publicProfile(raw, id, username) {
  const legacy = raw.legacy || {};
  const returnedName = raw.core?.screen_name || legacy.screen_name;
  if (raw.rest_id !== id || typeof returnedName !== 'string' || returnedName.toLowerCase() !== username.toLowerCase()) {
    throw apiError(502, 'x_profile_identity_unverified', 'X returned a profile whose ID and username could not both be verified.');
  }
  // Preserve public data supplied by X while excluding state relative to the
  // provider's upstream session (which is not the customer's X account).
  const user = { ...legacy, id, username: returnedName,
    name: raw.core?.name || legacy.name };
  for (const key of ['following', 'followed_by', 'follow_request_sent', 'notifications',
    'blocking', 'blocked_by', 'muting', 'want_retweets', 'can_dm', 'can_media_tag']) delete user[key];
  if (typeof raw.is_blue_verified === 'boolean') user.is_blue_verified = raw.is_blue_verified;
  if (raw.avatar?.image_url) user.profile_image_url_https = raw.avatar.image_url;
  for (const [name, values] of Object.entries({
    followers_count: [legacy.followers_count, raw.relationship_counts?.followers],
    friends_count: [legacy.friends_count, raw.relationship_counts?.following],
    statuses_count: [legacy.statuses_count, raw.tweet_counts?.tweets],
    media_count: [legacy.media_count, raw.tweet_counts?.media_tweets],
    listed_count: [legacy.listed_count, raw.listed_count],
    favourites_count: [legacy.favourites_count, raw.favourites_count, raw.action_counts?.favorites_count]
  })) {
    const value = values.find((item) => typeof item === 'number' && Number.isFinite(item));
    if (value !== undefined) user[name] = value;
  }
  if (typeof raw.core?.created_at === 'string') user.created_at = raw.core.created_at;
  if (typeof raw.profile_bio?.description === 'string') user.description = raw.profile_bio.description;
  if (typeof raw.privacy?.protected === 'boolean') user.protected = raw.privacy.protected;
  if (typeof raw.location?.location === 'string') user.location = raw.location.location;
  for (const name of ['avatar', 'core', 'privacy', 'relationship_counts', 'tweet_counts',
    'verification_info', 'profile_bio', 'professional']) {
    if (raw[name] && typeof raw[name] === 'object') user[name] = raw[name];
  }
  return user;
}

async function mapLimited(items, run) {
  const results = new Array(items.length);
  let next = 0;
  let failure;
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, async () => {
    while (next < items.length && !failure) {
      const index = next++;
      try { results[index] = await run(items[index], index); }
      catch (error) { failure ||= error; }
    }
  }));
  if (failure) throw failure;
  return results;
}

function fullProfile(user) {
  return user && validId(user.id) && typeof user.username === 'string'
    && typeof user.followers_count === 'number' && typeof user.friends_count === 'number';
}

export function createWebBatchService({ graphql, rest, readCursor, writeCursor,
  readProfile = async () => null, writeProfile = async () => {}, now = Date.now }) {
  return {
    async collectIds({ userId, kind, limit, cursor, customerId }) {
      let state = { started: false, upstreamCursor: null, buffer: [] };
      if (cursor) {
        if (!/^[A-Za-z0-9_-]{32}$/.test(cursor)) throw apiError(400, 'invalid_batch_cursor', 'The batch cursor is invalid or expired.');
        state = await readCursor(cursor);
        if (!state || state.userId !== userId || state.kind !== kind || state.customerId !== customerId) {
          throw apiError(400, 'invalid_batch_cursor', 'The batch cursor is invalid or expired.');
        }
      }
      const ids = [];
      const seen = new Set();
      const add = (values) => { for (const id of values) if (!seen.has(id)) { seen.add(id); ids.push(id); } };
      add(state.buffer || []);
      let next = state.upstreamCursor;
      let started = state.started;
      let calls = 0;
      let emptyPages = 0;
      const cursors = new Set(next ? [next] : []);
      const began = now();
      const checkpoint = async error => {
        if (ids.length && [429, 503, 504].includes(error.statusCode)) {
          const unchanged = cursor && next === state.upstreamCursor && ids.length === state.buffer.length;
          const resumeCursor = unchanged ? cursor : randomBytes(24).toString('base64url');
          if (!unchanged) await writeCursor(resumeCursor, { userId, kind, customerId, started,
            upstreamCursor: next, buffer: [...ids] });
          Object.assign(error, { resumeCursor, collectedCount: ids.length, requestedCount: limit,
            progressSaved: true, upstreamRequests: calls });
        }
        throw error;
      };
      while (ids.length < limit && (!started || next)) {
        if (calls >= 150 || now() - began > Number(process.env.BATCH_X_TOTAL_TIMEOUT_MS || 150000)) {
          await checkpoint(apiError(429, 'x_collection_budget_exceeded',
            'The collection paused at its request budget. Resume using the saved cursor.', { retryAfterSeconds: 5 }));
        }
        let payload;
        try {
          payload = await graphql(kind === 'followers' ? 'Followers' : 'Following', {
            userId, count: 200, ...(next ? { cursor: next } : {})
          });
        } catch (error) {
          calls += Number.isInteger(error.upstreamRequests) ? error.upstreamRequests : 0;
          await checkpoint(error);
        }
        calls += requestCost(payload);
        let page;
        try { page = parseWebFollowPage(payload, userId); }
        catch (error) {
          error.upstreamRequests = calls;
          // A recognized empty user envelope alone is inconclusive. Only the
          // first page can be checked against a separate identity operation.
          if (!started && error.userResolutionRequired === true) {
            let identity;
            try { identity = await rest('friendships/lookup.json', { user_id: userId }, 'FriendshipsLookup'); }
            catch (cause) {
              cause.upstreamRequests = calls + (Number.isInteger(cause.upstreamRequests) ? cause.upstreamRequests : cause.upstreamStatus ? 1 : 0);
              throw cause;
            }
            calls += requestCost(identity);
            if (!Array.isArray(identity) || identity.some(item => item?.id_str !== userId)) {
              throw apiError(502, 'x_identity_unverified', 'X returned an inconsistent identity lookup.', { upstreamRequests: calls });
            }
            if (identity.length === 0) {
              throw apiError(404, 'x_user_unavailable',
                'X did not return an accessible account for this user_id. Check the user ID and account availability.',
                { upstreamRequests: calls });
            }
            error.upstreamRequests = calls;
          }
          throw error;
        }
        // Collect IDs only. Profile lookups populate their own bounded cache.
        const before = ids.length;
        add(page.ids);
        emptyPages = before === ids.length ? emptyPages + 1 : 0;
        started = true;
        next = page.nextCursor;
        if (next && (cursors.has(next) || emptyPages >= 3)) {
          throw apiError(502, 'x_pagination_stalled', 'X stopped advancing the ID collection.');
        }
        if (next) cursors.add(next);
      }
      const buffer = ids.slice(limit);
      const returned = ids.slice(0, limit);
      let nextCursor = null;
      if (buffer.length || next) {
        nextCursor = randomBytes(24).toString('base64url');
        await writeCursor(nextCursor, { userId, kind, customerId, started,
          upstreamCursor: next, buffer });
      }
      return { ids: returned, count: returned.length, next_cursor: nextCursor,
        complete: nextCursor === null, upstream_requests: calls,
        billing_units: Math.max(1, calls), source: 'x_graphql' };
    },

    async lookupProfiles(ids, { detail = 'full' } = {}) {
      const cacheEnabled=responseCachingEnabled();
      const cached = new Map();
      if(cacheEnabled)await Promise.all(ids.map(async (id) => {
        const record = await readProfile(id);
        if (record?.user?.id === id && fullProfile(record.user)) cached.set(id, record);
      }));
      const missing = ids.filter((id) => !cached.has(id));
      if (!missing.length) return { results: ids.map((id) => ({ id, status: 'ok', ...cached.get(id) })),
        returned: ids.length, failed: 0, upstream_requests: 0, billing_units: 1,
        cache: 'hit', detail, source: 'x_graphql' };
      const mappings = await rest('friendships/lookup.json', { user_id: missing.join(',') }, 'FriendshipsLookup');
      if (!Array.isArray(mappings)) throw apiError(502, 'x_identity_unverified', 'X did not return ID-to-username mappings.');
      const byId = new Map(mappings.filter((item) => validId(item.id_str)
        && /^[A-Za-z0-9_]{1,15}$/.test(item.screen_name || '')).map((item) => [item.id_str, item.screen_name]));
      if (missing.some((id) => !byId.has(id))) throw apiError(502, 'x_identity_unverified', 'X omitted a requested ID from the identity lookup.');
      let calls = requestCost(mappings);
      const fetched = new Map();
      const payload = await graphql('UsersByScreenNames', {
        screen_names: missing.map((id) => byId.get(id)), withSafetyModeUserFields: true
      });
      calls += requestCost(payload);
      if (payload?.errors?.length) throw apiError(502, 'x_partial_response', 'X reported an error in the profile batch.');
      const profiles = usersById(payload);
      const incomplete = [];
      for (const id of missing) {
        const raw = profiles.get(id);
        if (!raw) throw apiError(502, 'x_incomplete_response', 'X omitted a requested profile without an explanation.');
        const user = publicProfile(raw, id, byId.get(id));
        const record = { user, retrieved_at: new Date(now()).toISOString() };
        fetched.set(id, record);
        if (fullProfile(user)) { if(cacheEnabled)await writeProfile(id, record); }
        else if (detail === 'full') incomplete.push(id);
      }
      if (incomplete.length) {
        await mapLimited(incomplete, async (id) => {
          const payload = await graphql('UserByScreenName', { screen_name: byId.get(id), withSafetyModeUserFields: true });
          calls += requestCost(payload);
          if (payload?.errors?.length) throw apiError(502, 'x_partial_response', 'X reported an error in a full profile lookup.');
          const raw = usersById(payload).get(id);
          if (!raw) throw apiError(502, 'x_incomplete_response', 'X omitted a requested full profile without an explanation.');
          const user = publicProfile(raw, id, byId.get(id));
          if (!fullProfile(user)) throw apiError(502, 'x_profile_detail_unverified', 'X did not return the required full public profile fields.');
          const record = { user, retrieved_at: new Date(now()).toISOString() };
          fetched.set(id, record);
          if(cacheEnabled)await writeProfile(id, record);
        });
      }
      const results = ids.map((id) => ({ id, status: 'ok', ...(cached.get(id) || fetched.get(id)) }));
      return { results, returned: results.length, failed: 0,
        upstream_requests: calls, billing_units: Math.max(1, calls),
        cache: !cacheEnabled ? 'bypass' : cached.size ? 'partial' : 'miss', detail, source: 'x_graphql' };
    },

    async lookupRelationships(sourceId, targetIds) {
      const relationships = new Array(targetIds.length);
      let index = 0;
      let calls = 0;
      let failure;
      await Promise.all(Array.from({ length: Math.min(4, targetIds.length) }, async () => {
        while (index < targetIds.length && !failure) {
          const current = index++;
          const targetId = targetIds[current];
          try {
            const payload = await rest('friendships/show.json', { source_id: sourceId, target_id: targetId }, 'FriendshipShow');
            calls += requestCost(payload);
            const source = payload?.relationship?.source;
            const target = payload?.relationship?.target;
            if (source?.id_str !== sourceId || target?.id_str !== targetId
              || typeof source.following !== 'boolean' || typeof source.followed_by !== 'boolean') {
              throw apiError(502, 'x_relationship_unverified', 'X did not explicitly verify both sides of a requested relationship.');
            }
            relationships[current] = { target_user_id: targetId, following: source.following,
              followed_by: source.followed_by, relationship: source.following
                ? source.followed_by ? 'mutual' : 'following' : source.followed_by ? 'followed_by' : 'none' };
          } catch (error) { failure ||= error; }
        }
      }));
      if (failure) throw failure;
      return { source_user_id: sourceId, relationships, count: relationships.length,
        upstream_requests: calls, billing_units: calls, source: 'x_rest' };
    }
  };
}

// The page, bundle and transaction key all come from this account's own tab,
// loaded through its own browser client. One shared copy used to serve every
// account, so all of them sent IDs derived from another account's page.
async function currentDefinitions(account, forceRefresh = false) {
  const operations = await loadStoredOperations();
  let bundle;
  try {
    bundle = await mainBundleText(account, { force: forceRefresh });
  } catch (cause) {
    throw apiError(503, 'x_web_bundle_unavailable', 'The current X application bundle is unavailable.',
      { cause, upstreamStatus: cause.upstreamStatus });
  }
  return { operations, bundle };
}

async function eligibleAccount(operation) {
  await loadPersistedAccounts();
  const attempts = Math.max(1, accountStats().length);
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const account = await acquireAccount({ operationName: operation });
    const rate = account.operationRateLimits?.[operation];
    if (!rate || rate.reset_at <= Date.now() || rate.remaining > Number(process.env.BATCH_X_RATE_RESERVE || 10)) return account;
  }
  throw apiError(429, 'batch_upstream_capacity_exhausted', 'X batch capacity is reserved or exhausted for this rate window. Retry after the window resets.');
}

// X requires x-client-transaction-id on every GraphQL operation — a signed-in
// browser sends one on all 21 operations captured in
// reports/browser-templates-2026-11-29.json — and answers a request without one
// with an empty-bodied 404 that reads exactly like a retired query ID. This
// service never sent one, which is why every /batch/users-by-ids call failed
// and why that single endpoint produced three quarters of all customer errors.
//
// Best-effort on purpose: if the generator is unavailable the request still
// goes, because a batch route degrading is better than it disappearing.
async function transactionHeaderFor(account, operation, url) {
  try {
    const headers = await freshTransactionHeaders(operation, 'https://x.com/', new URL(url).pathname, account);
    const id = headers?.['x-client-transaction-id'];
    return id ? { 'x-client-transaction-id': id } : {};
  } catch {
    return {};
  }
}

async function sessionRequest(account, operation, url, extraHeaders = {}) {
  const began = performance.now();
  const transactionId = extraHeaders['x-client-transaction-id']
    || (await transactionHeaderFor(account, operation, url))['x-client-transaction-id'];
  let response;
  let text;
  try {
    // Every batch call carries the account's session, so it goes out through
    // the account's own browser client, exactly as the main path does.
    response = await browserRequest(account, url, { timeoutMs: 10000,
      headers: apiHeaderList(account, { referer: 'https://x.com/', transactionId }) });
    text = response.body;
    noteActivity(account);
  } catch (cause) {
    incrementMetric('batch_x_web_requests_total', { operation, status: 'network_error' });
    throw apiError(504, 'x_upstream_timeout', 'The X batch operation did not finish in time.', { cause });
  }
  recordRawUpstreamResponse({ provider: 'x_web_batch', domain: 'batch', endpoint: operation,
    status: response.statusCode, body: text });
  incrementMetric('batch_x_web_requests_total', { operation, status: response.statusCode });
  observeLatency('batch_x_web_duration_ms', { operation, status: response.statusCode }, performance.now() - began);
  recordAccountRateLimit(account, operation, response.headers);
  if (response.statusCode === 429) {
    let timing = rateLimitTiming(response.headers);
    if (collectionOperation(operation)) timing = await collectionThrottle.block(operation, timing);
    await markAccountFailure(account, { statusCode: 429, operationName: operation, rateLimitResetAt: timing.until });
    throw apiError(429, 'x_rate_limited', 'X temporarily throttled this batch operation. Retry after the indicated time.', {
      upstreamStatus: 429, retryAt: timing.retryAt, retryAfterSeconds: timing.retryAfterSeconds, upstreamRequests: 1 });
  }
  if (response.statusCode >= 400) throw apiError(503, 'x_operation_rejected', `X rejected the batch operation (HTTP ${response.statusCode}).`, { upstreamStatus: response.statusCode });
  let payload;
  try { payload = JSON.parse(text); } catch { throw apiError(502, 'x_invalid_response', 'X returned an invalid batch response.'); }
  if (!payload || typeof payload !== 'object') throw apiError(502, 'x_invalid_response', 'X returned an invalid batch response.');
  requestCosts.set(payload, 1);
  markAccountSuccess(account);
  return payload;
}

async function sendGraphql(operation, variables, onRequest, forceRefresh = false) {
  const account = await eligibleAccount(operation);
  const { operations, bundle } = await currentDefinitions(account, forceRefresh);
  const captured = operations.find((item) => item.operationName === operation);
  const queryId = queryIdFromBundle(bundle, operation) || captured?.queryId;
  if (!queryId) throw apiError(503, 'x_definition_unavailable', 'The required X batch operation was not found.');
  const known = Object.assign({}, ...operations.map((item) => item.features || {}),
    operations.find((item) => item.operationName === 'UsersByRestIds')?.features || {},
    operations.find((item) => item.operationName === 'UserByScreenName')?.features || {}, captured?.features || {});
  const offset = bundle.indexOf(`operationName:"${operation}"`);
  const featureText = offset >= 0 ? /featureSwitches:\[([^\]]*)\]/.exec(bundle.slice(offset, offset + 7000))?.[1] : undefined;
  const required = featureText === undefined ? Object.keys(captured?.features || {}) : JSON.parse(`[${featureText}]`);
  // Bundle metadata lists feature switches consulted by the query, including
  // optional switches. Reuse the captured working feature values for known
  // operations; new operations receive only values actually captured elsewhere.
  const features = captured?.features || Object.fromEntries(required
    .filter((key) => Object.hasOwn(known, key)).map((key) => [key, known[key]]));
  const url = new URL(`https://x.com/i/api/graphql/${queryId}/${operation}`);
  const values = { ...(captured?.variables || {}), ...variables };
  if (!Object.hasOwn(variables, 'cursor')) delete values.cursor;
  url.searchParams.set('variables', JSON.stringify(values));
  url.searchParams.set('features', JSON.stringify(features));
  if (captured?.fieldToggles) url.searchParams.set('fieldToggles', JSON.stringify(captured.fieldToggles));
  const transaction = await transactionIdFor(account, 'GET', url.pathname);
  onRequest();
  return sessionRequest(account, operation, url, { 'x-client-transaction-id': transaction });
}

export async function retryBatchGraphql(operation, variables, {
  send = sendGraphql,
  schedule = (name, work) => collectionOperation(name) ? collectionThrottle.run(name, work) : work(),
  attempts = Math.min(3, Math.max(1, Number(process.env.BATCH_X_WEB_ATTEMPTS || 2)))
} = {}) {
  let calls = 0;
  let forceRefresh = false;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (attempt) {
      incrementMetric('batch_x_web_retries_total', { operation });
    }
    try {
      // Acquire the account only after pacing/cooldown admission, not while queued.
      const work = () => send(operation, variables, () => { calls += 1; }, forceRefresh);
      const payload = await schedule(operation, work);
      requestCosts.set(payload, calls);
      return payload;
    } catch (error) {
      error.upstreamRequests = calls;
      // A 404 can mean X has replaced the web query definition. Rotating an
      // account while reusing the same cached query ID repeats that failure.
      if (error.upstreamStatus === 404) forceRefresh = true;
      const retryable = error.upstreamStatus === 404 || error.upstreamStatus >= 500 || error.statusCode === 504;
      if (!retryable || attempt + 1 === attempts) throw error;
    }
  }
}

async function graphql(operation, variables) {
  return retryBatchGraphql(operation, variables);
}

async function rest(path, params, operation) {
  const account = await eligibleAccount(operation);
  const url = new URL(path, 'https://x.com/i/api/1.1/');
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return sessionRequest(account, operation, url);
}

export function createLiveWebBatchService({
  readCursor = (cursor) => batchStateStore.get(`batch-x-cursor:v2:${cursor}`),
  writeCursor = (cursor, state) => batchStateStore.set(`batch-x-cursor:v2:${cursor}`, state, 3600),
  readProfile = readBatchProfile,
  writeProfile = writeBatchProfile
} = {}) {
  return createWebBatchService({ graphql, rest, readCursor, writeCursor, readProfile, writeProfile });
}

export const webBatchService = createLiveWebBatchService();
