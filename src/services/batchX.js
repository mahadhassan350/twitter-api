import { createHash } from 'node:crypto';
import { incrementMetric, observeLatency } from './metrics.js';
import { recordRawUpstreamResponse } from './upstreamTransferMetrics.js';

const X_ORIGIN = 'https://api.x.com';
const ID = /^[0-9]{1,19}$/;
const actorChecks = new Map();

export function publicReadAccount(env = process.env) {
  const accessToken = env.X_API_READ_BEARER_TOKEN;
  if (!accessToken) {
    throw apiError(503, 'x_read_access_unconfigured', 'Batch read access is not configured.');
  }
  return { accessToken };
}

export function customerXAccount(customerId, env = process.env) {
  if (!customerId || customerId === 'anonymous') {
    throw apiError(401, 'customer_identity_required', 'An authenticated API customer is required.');
  }
  let accounts;
  try {
    accounts = JSON.parse(env.X_CUSTOMER_ACCOUNTS_JSON || '{}');
  } catch {
    throw apiError(503, 'x_customer_config_invalid', 'X account configuration is invalid.');
  }
  if (!accounts || Array.isArray(accounts) || typeof accounts !== 'object') {
    throw apiError(503, 'x_customer_config_invalid', 'X account configuration is invalid.');
  }
  const account = Object.hasOwn(accounts, customerId) ? accounts[customerId] : null;
  if (!account) {
    throw apiError(409, 'x_account_not_connected', 'Connect and authorize an X account before using this operation.');
  }
  if (!validId(account.user_id) || typeof account.access_token !== 'string' || !account.access_token) {
    throw apiError(503, 'x_account_unconfigured', 'This customer has no valid X authorization.');
  }
  return { customerId, userId: account.user_id, accessToken: account.access_token };
}

export function validId(value) {
  return typeof value === 'string' && ID.test(value);
}

export function apiError(statusCode, code, message, extras = {}) {
  return Object.assign(new Error(message), { statusCode, code, publicMessage: true, ...extras });
}

export async function xRequest(account, method, path, query, body, env = process.env) {
  const origin = env.NODE_ENV === 'production' ? X_ORIGIN : (env.BATCH_X_API_BASE_URL || X_ORIGIN);
  const url = new URL(path, origin);
  for (const [key, value] of Object.entries(query || {})) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  }
  let response;
  const started = performance.now();
  const operation = metricOperation(method, path);
  try {
    response = await fetch(url, {
      method,
      redirect: 'error',
      headers: {
        authorization: `Bearer ${account.accessToken}`,
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' })
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(Number(env.BATCH_X_TIMEOUT_MS || 20000))
    });
  } catch (cause) {
    const timedOut = cause?.name === 'TimeoutError' || cause?.name === 'AbortError';
    incrementMetric('batch_x_upstream_requests_total', { operation, status: timedOut ? 'timeout' : 'network_error' });
    observeLatency('batch_x_upstream_duration_ms', { operation, status: timedOut ? 'timeout' : 'network_error' }, performance.now() - started);
    throw apiError(timedOut ? 504 : 502,
      timedOut ? 'x_upstream_timeout' : 'x_network_error',
      timedOut ? 'X did not respond in time.' : 'The service could not reach X.',
      { cause });
  }
  incrementMetric('batch_x_upstream_requests_total', { operation, status: response.status });
  observeLatency('batch_x_upstream_duration_ms', { operation, status: response.status }, performance.now() - started);

  let payload;
  let rawBody;
  try {
    rawBody = await response.text();
    recordRawUpstreamResponse({ provider: 'x_official', domain: 'batch', endpoint: operation,
      status: response.status, body: rawBody });
    payload = JSON.parse(rawBody);
  } catch (cause) {
    if (cause?.name === 'TimeoutError' || cause?.name === 'AbortError') {
      throw apiError(504, 'x_upstream_timeout', 'X did not finish the response in time.', { cause });
    }
    if (response.ok) throw apiError(502, 'x_invalid_response', 'X returned an invalid JSON response.', { cause });
    payload = null;
  }

  if (!response.ok) {
    const statusCode = response.status === 429 ? 429
      : response.status === 401 || response.status === 403 ? 502
        : response.status >= 500 ? 503 : 502;
    const code = response.status === 429 ? 'x_rate_limited'
      : response.status === 401 ? 'x_authentication_failed'
        : response.status === 403 ? 'x_access_denied'
          : response.status >= 500 ? 'x_unavailable' : 'x_request_failed';
    const resetSeconds = Number(response.headers.get('x-rate-limit-reset'));
    throw apiError(statusCode, code, `X rejected the request (HTTP ${response.status}).`, {
      upstreamStatus: response.status,
      ...(response.status === 429 && Number.isFinite(resetSeconds) && resetSeconds > 0
        ? { retryAt: new Date(resetSeconds * 1000).toISOString() } : {})
    });
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw apiError(502, 'x_invalid_response', 'X returned an invalid response body.');
  }
  return payload;
}

function metricOperation(method, path) {
  if (path === '/2/users/me') return 'identity';
  if (path === '/2/users') return 'users';
  if (/^\/2\/users\/[0-9]+\/followers$/.test(path)) return 'followers';
  if (/^\/2\/users\/[0-9]+\/following$/.test(path)) return method === 'POST' ? 'follow' : 'following';
  if (/^\/2\/users\/[0-9]+\/following\/[0-9]+$/.test(path)) return 'unfollow';
  return 'other';
}

export async function verifyCustomerActor(account) {
  const key = `${account.customerId}:${account.userId}:${createHash('sha256').update(account.accessToken).digest('hex')}`;
  const reused = actorChecks.has(key);
  if (!actorChecks.has(key)) {
    const check = xRequest(account, 'GET', '/2/users/me').then((payload) => {
      if (payload.data?.id !== account.userId) {
        throw apiError(503, 'x_actor_mismatch', 'The X token is not authorized for the configured account.');
      }
    }).catch((error) => {
      actorChecks.delete(key);
      throw error;
    });
    actorChecks.set(key, check);
  }
  await actorChecks.get(key);
  return reused ? 0 : 1;
}

export async function collectFollowIds(account, { userId, kind, limit = 5000, cursor }) {
  const ids = [];
  const seenIds = new Set();
  const seenCursors = new Set();
  let nextCursor = cursor || null;
  let pages = 0;
  do {
    if (nextCursor && seenCursors.has(nextCursor)) {
      throw apiError(502, 'x_pagination_stalled', 'X repeated a pagination cursor.');
    }
    if (nextCursor) seenCursors.add(nextCursor);
    const payload = await xRequest(account, 'GET', `/2/users/${userId}/${kind}`, {
      max_results: Math.min(1000, limit - ids.length),
      ...(nextCursor ? { pagination_token: nextCursor } : {}),
      'user.fields': 'id'
    });
    if (payload.errors?.length) throw apiError(502, 'x_partial_response', 'X reported an error while loading the ID list.');
    if (!payload.meta || !Array.isArray(payload.data || [])) {
      throw apiError(502, 'x_invalid_response', 'X returned an unverified ID-list response.');
    }
    for (const user of payload.data || []) {
      if (!validId(user?.id)) throw apiError(502, 'x_invalid_response', 'X returned an invalid user ID.');
      if (!seenIds.has(user.id)) {
        seenIds.add(user.id);
        ids.push(user.id);
      }
    }
    nextCursor = payload.meta.next_token || null;
    pages += 1;
    if (nextCursor && pages >= 50) throw apiError(503, 'x_page_limit', 'The ID-list request exceeded its safe page limit.');
    if (nextCursor && (payload.data || []).length === 0) {
      throw apiError(502, 'x_pagination_stalled', 'X returned an empty page with a continuation token.');
    }
  } while (nextCursor && ids.length < limit);
  return { ids, count: ids.length, next_cursor: nextCursor, complete: nextCursor === null,
    upstream_requests: pages, billing_units: Math.max(1, pages), source: 'x_official' };
}

export async function lookupUsers(account, ids, fields = 'id,username,name,description,profile_image_url,protected,verified,public_metrics') {
  const payload = await xRequest(account, 'GET', '/2/users', {
    ids: ids.join(','),
    'user.fields': fields
  });
  if (!Array.isArray(payload.data || []) || !Array.isArray(payload.errors || [])) {
    throw apiError(502, 'x_invalid_response', 'X returned an unverified user lookup response.');
  }
  const users = new Map((payload.data || []).map((user) => [user?.id, user]));
  const failures = new Map((payload.errors || []).map((error) => [error?.resource_id || error?.value, error]));
  const results = ids.map((id) => {
    if (users.has(id)) return { id, status: 'ok', user: users.get(id) };
    if (failures.has(id)) return { id, status: 'unavailable', reason: failures.get(id).detail || failures.get(id).title || 'X did not return this user.' };
    throw apiError(502, 'x_incomplete_response', 'X omitted a requested user without an explanation.');
  });
  return { results, returned: users.size, failed: results.filter((item) => item.status !== 'ok').length,
    upstream_requests: 1, billing_units: 1, source: 'x_official' };
}

export async function lookupRelationships(account, targetIds) {
  const lookup = await lookupUsers(account, targetIds, 'id,connection_status');
  if (lookup.failed) {
    throw apiError(502, 'x_relationship_unverified', 'X could not verify every requested relationship.');
  }
  const relationships = lookup.results.map(({ id, user }) => {
    if (!Array.isArray(user.connection_status)) {
      throw apiError(502, 'x_relationship_unverified', 'X did not provide relationship status for every user.');
    }
    const following = user.connection_status.includes('following');
    const followedBy = user.connection_status.includes('followed_by');
    return {
      target_user_id: id,
      following,
      followed_by: followedBy,
      relationship: following && followedBy ? 'mutual' : following ? 'following' : followedBy ? 'followed_by' : 'none'
    };
  });
  return { source_user_id: account.userId, relationships, count: relationships.length,
    upstream_requests: lookup.upstream_requests, billing_units: lookup.billing_units, source: 'x_official' };
}

export async function changeFollow(account, action, targetUserId) {
  const path = `/2/users/${account.userId}/following`;
  const payload = action === 'follow'
    ? await xRequest(account, 'POST', path, null, { target_user_id: targetUserId })
    : await xRequest(account, 'DELETE', `${path}/${targetUserId}`);
  if (typeof payload.data?.following !== 'boolean') {
    throw apiError(502, 'x_unverified_write', 'X did not confirm the follow action.');
  }
  if (payload.errors?.length) throw apiError(502, 'x_partial_response', 'X reported an error for the follow action.');
  return {
    actor_user_id: account.userId,
    target_user_id: targetUserId,
    following: payload.data.following,
    pending_follow: payload.data.pending_follow === true,
    upstream_requests: 1,
    billing_units: 1,
    source: 'x_official'
  };
}
