import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { timingSafeEqual } from 'node:crypto';

import {
  dashboardCustomerKey,
  invalidateDashboardCustomerKey
} from '../../services/dashboardCustomer.js';
import {
  dashboardProxyAllowed,
  dashboardProxyRequiresAdmin
} from '../../services/configValidation.js';

const publicDir = join(process.cwd(), 'src', 'public');

export default async function dashboardRoutes(fastify) {
  fastify.get('/dashboard', async (req, reply) => {
    const html = await readFile(join(publicDir, 'dashboard.html'), 'utf8');
    return reply.type('text/html; charset=utf-8').send(html);
  });

  fastify.get('/dashboard/app.css', async (req, reply) => {
    const css = await readFile(join(publicDir, 'dashboard.css'), 'utf8');
    return reply.type('text/css; charset=utf-8').send(css);
  });

  fastify.get('/dashboard/app.js', async (req, reply) => {
    const js = await readFile(join(publicDir, 'dashboard.js'), 'utf8');
    return reply.type('application/javascript; charset=utf-8').send(js);
  });

  fastify.get('/dashboard/proxy', async (req, reply) => {
    if (!dashboardProxyAllowed()) {
      return reply.code(404).send({
        error: {
          code: 'not_found',
          message: 'Dashboard proxy is disabled.'
        }
      });
    }

    if (dashboardProxyRequiresAdmin() && !adminAuthorized(req)) {
      return reply.code(401).send({
        error: {
          code: 'unauthorized',
          message: 'Missing or invalid admin token.'
        }
      });
    }

    const target = String(req.query.target || '');
    if (!target.startsWith('/')) {
      return reply.code(400).send({
        error: {
          code: 'bad_request',
          message: 'target must be a relative API path.'
        }
      });
    }

    const baseUrl = `http://${req.headers.host}`;
    let response = await proxyWithDashboardKey(baseUrl, target);
    if (response.status === 401) {
      invalidateDashboardCustomerKey();
      response = await proxyWithDashboardKey(baseUrl, target, { forceRefresh: true });
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (location) {
        reply.header('x-dashboard-proxy', 'true');
        return reply.redirect(location, response.status);
      }
    }

    const text = await response.text();
    reply.code(response.status);
    reply.header('x-dashboard-proxy', 'true');
    return reply.type(response.headers.get('content-type') || 'application/json').send(text);
  });
}

async function proxyWithDashboardKey(baseUrl, target, options = {}) {
  if (process.env.API_AUTH_ENABLED !== 'true') {
    return fetch(`${baseUrl}${target}`, { redirect: 'manual' });
  }

  const apiKey = await dashboardCustomerKey(options);
  return fetch(`${baseUrl}${target}`, {
    redirect: 'manual',
    headers: {
      'x-api-key': apiKey
    }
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
