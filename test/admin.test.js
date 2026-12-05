import assert from 'node:assert/strict';
import test from 'node:test';

import { buildServer } from '../src/api/server.js';

test('admin routes require admin token', async () => {
  process.env.ADMIN_API_TOKEN = 'admin-test-token';

  const app = buildServer();
  const res = await app.inject({ method: 'GET', url: '/admin/customers' });

  assert.equal(res.statusCode, 401);
  assert.equal(res.json().error.code, 'unauthorized');
  await app.close();
  delete process.env.ADMIN_API_TOKEN;
});

test('admin routes reject when database is not configured', async () => {
  process.env.ADMIN_API_TOKEN = 'admin-test-token';
  delete process.env.POSTGRES_DSN;

  const app = buildServer();
  const res = await app.inject({
    method: 'GET',
    url: '/admin/customers',
    headers: { 'x-admin-token': 'admin-test-token' }
  });

  assert.equal(res.statusCode, 500);
  assert.equal(res.json().error.code, 'internal_error');
  await app.close();
  delete process.env.ADMIN_API_TOKEN;
});

test('admin routes bypass customer API auth but still require admin token', async () => {
  process.env.API_AUTH_ENABLED = 'true';
  process.env.API_KEYS = 'customer-admin:test-key:basic';
  process.env.ADMIN_API_TOKEN = 'admin-test-token';
  delete process.env.POSTGRES_DSN;

  const app = buildServer();
  const res = await app.inject({
    method: 'GET',
    url: '/admin/customers',
    headers: { 'x-admin-token': 'admin-test-token' }
  });

  assert.equal(res.statusCode, 500);
  assert.equal(res.json().error.code, 'internal_error');
  await app.close();
  delete process.env.API_AUTH_ENABLED;
  delete process.env.API_KEYS;
  delete process.env.ADMIN_API_TOKEN;
});
