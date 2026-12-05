import {
  apiError,
  changeFollow,
  collectFollowIds,
  customerXAccount,
  lookupRelationships,
  lookupUsers,
  publicReadAccount,
  validId,
  verifyCustomerActor
} from '../../services/batchX.js';
import { webBatchService } from '../../services/batchWebX.js';
import { readFollowingIds } from './user.js';

function useWebReads() {
  const provider = process.env.BATCH_X_READ_PROVIDER
    || (process.env.UPSTREAM_PROVIDER === 'x_graphql' ? 'web' : 'official');
  if (!['web', 'official'].includes(provider)) throw apiError(503, 'batch_provider_invalid', 'The batch read provider is not configured correctly.');
  return provider === 'web';
}

function idsFrom(value, name) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100
    || !value.every(validId) || new Set(value).size !== value.length) {
    throw apiError(400, 'bad_request', `${name} must contain 1 to 100 distinct X user IDs.`);
  }
  return value;
}

async function readFollowCollection(req, options) {
  const result = useWebReads()
    ? await webBatchService.collectIds({ ...options, customerId: req.customer?.id })
    : await collectFollowIds(publicReadAccount(), options);
  req.batchXBillingUnits = result.billing_units || Math.max(1, result.upstream_requests);
  return result;
}

export default async function batchXRoutes(fastify) {
  let active = 0;
  let collections = 0;
  fastify.setErrorHandler((error, req, reply) => {
    const status = error.statusCode || 500;
    const source = typeof error.stack === 'string' ? error.stack.split('\n').slice(1)
      .find(line => /\/app\/(src|node_modules)\//.test(line))?.trim() : undefined;
    req.log.warn({ code: error.code, error_name: error.name, source, status, request_id: req.id }, 'batch request failed');
    if (error.retryAfterSeconds) reply.header('Retry-After', error.retryAfterSeconds);
    const progress = error.progressSaved === true && /^[A-Za-z0-9_-]{32}$/.test(error.resumeCursor || '');
    return reply.code(status).send({ error: {
      code: error.code || 'internal_error',
      message: error.publicMessage === true || status < 500 ? error.message : 'Internal server error',
      request_id: req.id,
      ...(error.upstreamStatus ? { upstream_status: error.upstreamStatus } : {}),
      ...(error.retryAt ? { retry_at: error.retryAt } : {}),
      ...(error.retryAfterSeconds ? { retry_after_seconds: error.retryAfterSeconds } : {}),
      ...(progress ? { progress_saved: true, resume_cursor: error.resumeCursor,
        collected_count: error.collectedCount, requested_count: error.requestedCount } : {})
    }, ...(Number.isInteger(error.upstreamRequests) ? { upstream_requests: error.upstreamRequests,
      billing_units: status >= 500 ? 0 : 1 } : {}) });
  });
  fastify.addHook('preHandler', async (req, reply) => {
    reply.header('cache-control', 'no-store, max-age=0');
    if (req.routeOptions.url === '/user/following-ids' && req.query.count === undefined && req.query.cursor === undefined) return;
    const collectsIds = ['/batch/follow-ids', '/user/following-ids'].includes(req.routeOptions.url);
    if (collectsIds && collections >= 1) {
      return reply.header('Retry-After', 5).code(429).send({ error: {
        code: 'batch_collection_busy', message: 'Another ID collection is running. Retry in five seconds.', retry_after_seconds: 5
      } });
    }
    const maxConcurrent = Math.max(1, Number(process.env.BATCH_X_MAX_CONCURRENT || 4));
    if (active >= maxConcurrent) {
      return reply.code(429).send({ error: {
        code: 'batch_capacity_exceeded',
        message: 'Batch capacity is temporarily full. Retry shortly.'
      } });
    }
    active += 1;
    req.batchXSlot = true;
    if (collectsIds) { collections += 1; req.batchCollectionSlot = true; }
  });

  fastify.get('/user/following-ids', async (req) => {
    const { user_id: userId, count, cursor } = req.query;
    if (count === undefined && cursor === undefined) return readFollowingIds(req.query);
    const limit = count === undefined ? 5000 : Number(count);
    if (!validId(userId) || (count !== undefined && (typeof count !== 'string' || !/^\d+$/.test(count)))
      || !Number.isInteger(limit) || limit < 1 || limit > 5000
      || (cursor !== undefined && (typeof cursor !== 'string' || !cursor || cursor.length > 1024))) {
      throw apiError(400, 'bad_request', 'Provide user_id, count (1–5000), and an optional cursor from the previous page.');
    }
    const result = await readFollowCollection(req, { userId, kind: 'following', limit, cursor });
    return {
      data: { ids: result.ids, source: result.source },
      meta: { cache: 'bypass', domain: 'user', endpoint: 'following_ids', result_count: result.count,
        empty: result.count === 0, next_cursor: result.next_cursor, complete: result.complete,
        upstream_requests: result.upstream_requests, billing_units: req.batchXBillingUnits }
    };
  });
  fastify.addHook('onResponse', async (req) => {
    if (req.batchCollectionSlot) { collections -= 1; req.batchCollectionSlot = false; }
    if (req.batchXSlot) {
      active -= 1;
      req.batchXSlot = false;
    }
  });
  fastify.addHook('onSend', async (req, reply, payload) => {
    // RapidAPI ignores a zero override on 4xx responses in the live gateway.
    // Preserve truthful HTTP statuses and expose its observed minimum charge.
    const units = reply.statusCode >= 500 ? 0 : reply.statusCode >= 400 ? 1 : (req.batchXBillingUnits || 1);
    reply.header('X-Billing-Units', units);
    if (req.customer?.source === 'rapidapi') {
      reply.header('X-RapidAPI-Billing', `Requests=${units}`);
    }
    return payload;
  });

  fastify.post('/batch/follow-ids', async (req) => {
    const { user_id: userId, kind, limit = 5000, cursor } = req.body || {};
    if (!validId(userId) || !['followers', 'following'].includes(kind)
      || !Number.isInteger(limit) || limit < 1 || limit > 5000
      || (cursor !== undefined && (typeof cursor !== 'string' || cursor.length > 1024))) {
      throw apiError(400, 'bad_request', 'Provide user_id, kind (followers or following), limit (1–5000), and optional cursor.');
    }
    return readFollowCollection(req, { userId, kind, limit, cursor });
  });

  fastify.post('/batch/users-by-ids', async (req, reply) => {
    const ids = idsFrom(req.body?.user_ids, 'user_ids');
    const detail = req.body?.detail || 'full';
    if (!['full', 'basic'].includes(detail)) throw apiError(400, 'bad_request', 'detail must be full or basic.');
    const result = useWebReads()
      ? await webBatchService.lookupProfiles(ids, { detail })
      : await lookupUsers(publicReadAccount(), ids);
    req.batchXBillingUnits = result.billing_units || 1;
    if (result.failed) reply.code(207);
    return result;
  });

  fastify.post('/batch/relationships', async (req) => {
    const targetIds = idsFrom(req.body?.target_user_ids, 'target_user_ids');
    if (!validId(req.body?.source_user_id)) throw apiError(400, 'bad_request', 'source_user_id must be a numeric X user ID.');
    if (useWebReads()) {
      const result = await webBatchService.lookupRelationships(req.body.source_user_id, targetIds);
      req.batchXBillingUnits = result.billing_units;
      return result;
    }
    const account = customerXAccount(req.customer?.id);
    if (req.body?.source_user_id !== account.userId) {
      throw apiError(400, 'source_not_authorized', 'source_user_id must be the X account authorized for this customer.');
    }
    const identityCalls = await verifyCustomerActor(account);
    const result = await lookupRelationships(account, targetIds);
    result.upstream_requests += identityCalls;
    result.billing_units = Math.max(1, result.upstream_requests);
    req.batchXBillingUnits = result.billing_units;
    return result;
  });

  fastify.post('/account/follow-action', async (req) => {
    const { action, target_user_id: targetUserId } = req.body || {};
    if (!['follow', 'unfollow'].includes(action) || !validId(targetUserId)) {
      throw apiError(400, 'bad_request', 'Provide action (follow or unfollow) and a different target_user_id.');
    }
    const account = customerXAccount(req.customer?.id);
    if (targetUserId === account.userId) {
      throw apiError(400, 'bad_request', 'The account cannot follow itself.');
    }
    const identityCalls = await verifyCustomerActor(account);
    const result = await changeFollow(account, action, targetUserId);
    result.upstream_requests += identityCalls;
    result.billing_units = Math.max(1, result.upstream_requests);
    req.batchXBillingUnits = result.billing_units;
    return result;
  });
}
