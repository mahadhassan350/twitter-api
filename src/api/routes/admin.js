import { timingSafeEqual } from 'node:crypto';

import {
  createCustomer,
  issueApiKey,
  listCustomers,
  revokeApiKey,
  usageSnapshot
} from '../../services/customerStore.js';
import { endpointStrategyFor } from '../../services/endpointRegistry.js';
import { publishMaterializedView } from '../../services/liveData.js';

export default async function adminRoutes(fastify) {
  fastify.addHook('onRequest', async (req, reply) => {
    if (!adminAuthorized(req)) {
      return reply.code(401).send({
        error: {
          code: 'unauthorized',
          message: 'Missing or invalid admin token.'
        }
      });
    }
  });

  fastify.get('/admin/customers', async () => ({ customers: await listCustomers() }));

  fastify.post('/admin/customers', async (req, reply) => {
    const customer = await createCustomer(req.body || {});
    return reply.code(201).send({ customer });
  });

  fastify.post('/admin/customers/:customer_id/keys', async (req, reply) => {
    const key = await issueApiKey({
      customerId: req.params.customer_id,
      label: req.body?.label || 'Default',
      prefix: req.body?.prefix || 'sda'
    });
    return reply.code(201).send({
      key,
      warning: 'Store api_key now. It is not recoverable later.'
    });
  });

  fastify.delete('/admin/keys/:api_key_id', async (req, reply) => {
    const key = await revokeApiKey(req.params.api_key_id);
    if (!key) {
      return reply.code(404).send({
        error: {
          code: 'not_found',
          message: 'API key not found.'
        }
      });
    }
    return { key };
  });

  fastify.get('/admin/customers/:customer_id/usage', async (req, reply) => {
    const usage = await usageSnapshot(req.params.customer_id);
    if (!usage) {
      return reply.code(404).send({
        error: {
          code: 'not_found',
          message: 'Customer not found.'
        }
      });
    }
    return usage;
  });

  fastify.post('/admin/live-events', async (req, reply) => {
    const { domain, endpoint, params = {}, data, source_event_at: sourceEventAt } = req.body || {};
    if (!domain || !endpoint || data === undefined) {
      return reply.code(400).send({
        error: {
          code: 'bad_request',
          message: 'domain, endpoint, and data are required.'
        }
      });
    }

    const strategy = endpointStrategyFor(domain, endpoint);
    if (strategy.mode === 'personal') {
      return reply.code(400).send({
        error: {
          code: 'personal_endpoint_not_materializable',
          message: 'Personalized endpoint data cannot be shared globally.'
        }
      });
    }

    const view = await publishMaterializedView({
      domain,
      endpoint,
      params,
      data,
      sourceEventAt,
      strategy
    });
    return reply.code(202).send({ view });
  });
}

function adminAuthorized(req) {
  const expected = process.env.ADMIN_API_TOKEN;
  if (!expected) return false;

  const provided = req.headers['x-admin-token'] || bearerFromAuthHeader(req.headers.authorization);
  if (!provided) return false;

  const left = Buffer.from(String(provided));
  const right = Buffer.from(String(expected));
  return left.length === right.length && timingSafeEqual(left, right);
}

function bearerFromAuthHeader(header) {
  if (!header) return null;
  const match = String(header).match(/^Bearer\s+(.+)$/i);
  return match?.[1] || null;
}
