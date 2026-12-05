const UNSAFE_VALUES = new Set([
  '',
  'change-me',
  'change-me-in-production',
  'dev-only-change-me',
  'admin-test-token'
]);

export function validateStartupConfig(env = process.env) {
  if (env.NODE_ENV !== 'production') {
    return {
      mode: env.NODE_ENV || 'development',
      warnings: localWarnings(env)
    };
  }

  const errors = [];

  requireValue(errors, env, 'REDIS_URL');
  validateDatabaseConfig(errors, env);
  requireValue(errors, env, 'ADMIN_API_TOKEN');
  requireValue(errors, env, 'API_KEY_HASH_SALT');

  if (env.API_AUTH_ENABLED !== 'true') {
    errors.push('API_AUTH_ENABLED must be true in production.');
  }

  if (env.RAPIDAPI_MODE === 'true') {
    requireValue(errors, env, 'RAPIDAPI_PROXY_SECRET');
  }

  if (isUnsafeSecret(env.ADMIN_API_TOKEN)) {
    errors.push('ADMIN_API_TOKEN must be changed from the default value.');
  }

  if (isUnsafeSecret(env.API_KEY_HASH_SALT)) {
    errors.push('API_KEY_HASH_SALT must be changed from the default value.');
  }

  if (env.RETURN_RAW_PROVIDER_DATA === 'true') {
    errors.push('RETURN_RAW_PROVIDER_DATA must not be true in production.');
  }

  if (!env.UPSTREAM_PROVIDER || env.UPSTREAM_PROVIDER === 'demo') {
    errors.push('UPSTREAM_PROVIDER must be a live provider in production; demo data is not customer data.');
  }

  if ((env.UPSTREAM_PROVIDER || 'demo') === 'x_graphql') {
    const hasAccountSource = Boolean(env.ACCOUNT_STORE_PATH || env.X_CURL_CAPTURE_PATH || env.X_CURL_CAPTURE_DIR || env.X_BROWSER_PROFILE_DIRS);
    if (!hasAccountSource) {
      errors.push('x_graphql production mode needs ACCOUNT_STORE_PATH, X_CURL_CAPTURE_PATH, X_CURL_CAPTURE_DIR, or X_BROWSER_PROFILE_DIRS.');
    }
  }

  if (errors.length > 0) {
    const error = new Error(`Unsafe production configuration:\n- ${errors.join('\n- ')}`);
    error.code = 'unsafe_production_config';
    throw error;
  }

  return { mode: 'production', warnings: [] };
}

export function dashboardProxyAllowed(env = process.env) {
  if (env.NODE_ENV === 'production') {
    return env.DASHBOARD_PROXY_ENABLED === 'true';
  }
  return env.DASHBOARD_PROXY_ENABLED !== 'false';
}

export function dashboardProxyRequiresAdmin(env = process.env) {
  return env.NODE_ENV === 'production' || env.DASHBOARD_PROXY_REQUIRE_ADMIN === 'true';
}

function localWarnings(env) {
  const warnings = [];
  if (env.API_AUTH_ENABLED !== 'true') {
    warnings.push('API_AUTH_ENABLED is not true; customer endpoints are open for local development.');
  }
  if (isUnsafeSecret(env.ADMIN_API_TOKEN)) {
    warnings.push('ADMIN_API_TOKEN is unset or default; admin APIs will reject requests unless configured.');
  }
  return warnings;
}

function requireValue(errors, env, name) {
  if (!env[name]) {
    errors.push(`${name} is required in production.`);
  }
}

function validateDatabaseConfig(errors, env) {
  const hasPostgres = Boolean(env.POSTGRES_DSN);
  const hasSupabaseUrl = Boolean(env.SUPABASE_URL);
  const hasSupabaseSecret = Boolean(env.SUPABASE_SECRET_KEY);

  if (!hasPostgres && !(hasSupabaseUrl && hasSupabaseSecret)) {
    errors.push('Configure POSTGRES_DSN or both SUPABASE_URL and SUPABASE_SECRET_KEY.');
  }

  if (hasSupabaseUrl !== hasSupabaseSecret) {
    errors.push('SUPABASE_URL and SUPABASE_SECRET_KEY must be configured together.');
  }

  if (String(env.SUPABASE_SECRET_KEY || '').startsWith('sbp_')) {
    errors.push('SUPABASE_SECRET_KEY must be a project secret/service-role key, not a personal access token (sbp_...).');
  }
}

function isUnsafeSecret(value) {
  return !value || UNSAFE_VALUES.has(String(value).trim());
}
