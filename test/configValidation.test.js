import assert from 'node:assert/strict';
import test from 'node:test';

import {
  dashboardProxyAllowed,
  dashboardProxyRequiresAdmin,
  validateStartupConfig
} from '../src/services/configValidation.js';

test('production startup validation rejects unsafe defaults', () => {
  assert.throws(() => validateStartupConfig({
    NODE_ENV: 'production',
    API_AUTH_ENABLED: 'false',
    API_KEY_HASH_SALT: 'change-me-in-production',
    ADMIN_API_TOKEN: 'change-me'
  }), /Unsafe production configuration/);
});

test('production startup validation accepts required safe values', () => {
  const result = validateStartupConfig({
    NODE_ENV: 'production',
    API_AUTH_ENABLED: 'true',
    API_KEY_HASH_SALT: 'strong-local-test-salt',
    ADMIN_API_TOKEN: 'strong-local-test-admin-token',
    REDIS_URL: 'redis://127.0.0.1:6379/0',
    POSTGRES_DSN: 'postgresql://user:pass@127.0.0.1:5432/social_api',
    RETURN_RAW_PROVIDER_DATA: 'false',
    UPSTREAM_PROVIDER: 'graphql'
  });

  assert.equal(result.mode, 'production');
});

test('production startup validation accepts Supabase instead of a Postgres DSN', () => {
  const result = validateStartupConfig({
    NODE_ENV: 'production',
    REDIS_URL: 'redis://127.0.0.1:6379/0',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SECRET_KEY: 'sb_secret_example',
    ADMIN_API_TOKEN: 'a-secure-admin-token',
    API_KEY_HASH_SALT: 'a-secure-hash-salt',
    API_AUTH_ENABLED: 'true',
    UPSTREAM_PROVIDER: 'graphql'
  });

  assert.equal(result.mode, 'production');
});

test('production startup validation rejects a Supabase personal access token as an app key', () => {
  assert.throws(() => validateStartupConfig({
    NODE_ENV: 'production',
    REDIS_URL: 'redis://127.0.0.1:6379/0',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SECRET_KEY: 'sbp_not-an-app-key',
    ADMIN_API_TOKEN: 'a-secure-admin-token',
    API_KEY_HASH_SALT: 'a-secure-hash-salt',
    API_AUTH_ENABLED: 'true',
    UPSTREAM_PROVIDER: 'demo'
  }), /personal access token/);
});

test('production startup validation rejects demo customer data', () => {
  assert.throws(() => validateStartupConfig({
    NODE_ENV: 'production',
    API_AUTH_ENABLED: 'true',
    API_KEY_HASH_SALT: 'strong-local-test-salt',
    ADMIN_API_TOKEN: 'strong-local-test-admin-token',
    REDIS_URL: 'redis://127.0.0.1:6379/0',
    POSTGRES_DSN: 'postgresql://user:pass@127.0.0.1:5432/social_api',
    UPSTREAM_PROVIDER: 'demo'
  }), /demo data is not customer data/);
});

test('production RapidAPI mode requires proxy secret', () => {
  assert.throws(() => validateStartupConfig({
    NODE_ENV: 'production',
    API_AUTH_ENABLED: 'true',
    API_KEY_HASH_SALT: 'strong-local-test-salt',
    ADMIN_API_TOKEN: 'strong-local-test-admin-token',
    REDIS_URL: 'redis://127.0.0.1:6379/0',
    POSTGRES_DSN: 'postgresql://user:pass@127.0.0.1:5432/social_api',
    RETURN_RAW_PROVIDER_DATA: 'false',
    UPSTREAM_PROVIDER: 'demo',
    RAPIDAPI_MODE: 'true'
  }), /RAPIDAPI_PROXY_SECRET/);
});

test('dashboard proxy is disabled by default in production', () => {
  assert.equal(dashboardProxyAllowed({ NODE_ENV: 'production' }), false);
  assert.equal(dashboardProxyAllowed({ NODE_ENV: 'production', DASHBOARD_PROXY_ENABLED: 'true' }), true);
  assert.equal(dashboardProxyRequiresAdmin({ NODE_ENV: 'production' }), true);
});
