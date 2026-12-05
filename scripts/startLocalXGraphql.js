import { buildServer } from '../src/api/server.js';
import { validateStartupConfig } from '../src/services/configValidation.js';

const defaults = {
  PORT: '3000',
  UPSTREAM_PROVIDER: 'x_graphql',
  API_AUTH_ENABLED: 'false',
  ACCOUNT_STORE_PATH: 'sessions/accounts.json',
  OPERATION_STORE_PATH: 'sessions/x-operations.json',
  X_OPERATION_DISCOVERY_ENABLED: 'true',
  X_TRANSACTION_HEADER_REFRESH_ENABLED: 'true',
  X_TRANSACTION_HEADER_OPERATIONS: 'SearchTimeline',
  X_TRANSACTION_HEADER_PREFETCH_ENABLED: 'true',
  X_TRANSACTION_HEADER_PREFETCH_INTERVAL_MS: '2000',
  X_TRANSACTION_HEADER_PREFETCH_CONCURRENCY: '2',
  X_TRANSACTION_HEADER_QUEUE_TARGET_SIZE: '10',
  ADMIN_API_TOKEN: 'local-admin-token-change-before-server'
};

for (const [name, value] of Object.entries(defaults)) {
  process.env[name] ||= value;
}

const config = validateStartupConfig();
for (const warning of config.warnings) {
  console.warn(`startup warning: ${warning}`);
}

const app = buildServer();
const port = Number(process.env.PORT || 3000);
app.listen({ port, host: '0.0.0.0' });
