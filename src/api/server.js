import Fastify from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import searchRoutes from './routes/search.js';
import tweetRoutes from './routes/tweet.js';
import userRoutes from './routes/user.js';
import adminRoutes from './routes/admin.js';
import communityRoutes from './routes/community.js';
import dashboardRoutes from './routes/dashboard.js';
import batchXRoutes from './routes/batchX.js';
import exploreRoutes from './routes/explore.js';
import listRoutes from './routes/list.js';
import miscRoutes from './routes/misc.js';
import liveRoutes from './routes/live.js';
import businessControls from './plugins/businessControls.js';
import { registerBrowserRefill } from '../browser/registerRefill.js';
import {
  registerTransactionHeaderPrefetch,
  transactionHeaderStats
} from '../browser/transactionHeaderPool.js';
import { accountStats } from '../services/accountPool.js';
import { apiKeyStats, customerUsage } from '../services/apiKeys.js';
import { metricsSnapshot } from '../services/metrics.js';
import { planStats } from '../services/plans.js';
import { readinessSnapshot, startWarmup } from '../services/readiness.js';
import { tokenStats } from '../services/tokenPool.js';
import { validateStartupConfig } from '../services/configValidation.js';
import { responseCachingEnabled } from '../services/responseCachePolicy.js';
import { endpointCapabilityStats, operationStats } from '../services/xGraphqlProvider.js';
import { browserClientStats } from '../services/browserClient.js';
import { browserSessionStats } from '../services/accountBrowserSession.js';

export function buildServer() {
  registerBrowserRefill();
  registerTransactionHeaderPrefetch();
  startWarmup();
  const app = Fastify({ logger: process.env.LOG_ENABLED !== 'false' });
  app.addHook('onSend',async (_req,reply,payload)=>{
    if(!responseCachingEnabled())reply.header('cache-control','no-store, max-age=0');
    return payload;
  });

  app.register(businessControls);
  app.register(rateLimit, {
    max: Number(process.env.RATE_LIMIT_MAX || 100),
    timeWindow: process.env.RATE_LIMIT_WINDOW || '1 minute',
    keyGenerator: (req) => req.customer?.id || req.ip
  });

  app.get('/health', async () => ({ status: 'ok' }));
  app.get('/readiness', async (req, reply) => {
    const snapshot = await readinessSnapshot();
    if (snapshot.status !== 'ready') {
      return reply.code(503).send(snapshot);
    }
    return snapshot;
  });
  app.get('/metrics', async () => metricsSnapshot());
  app.get('/tokens/stats', async () => ({ tokens: tokenStats() }));
  app.get('/accounts/stats', async () => ({ accounts: accountStats() }));
  app.get('/keys/stats', async () => ({ keys: apiKeyStats() }));
  app.get('/plans', async () => ({ plans: planStats() }));
  app.get('/usage/me', async (req) => {
    const usage = await customerUsage(req.customer?.id);
    return usage || {
      customer: req.customer?.id || 'anonymous',
      plan: req.customer?.plan || 'internal',
      quota: req.customer?.quota || null,
      burst: req.customer?.burst || null
    };
  });
  app.get('/operations/stats', async () => ({ operations: operationStats() }));
  app.get('/capabilities', async () => ({
    provider: process.env.UPSTREAM_PROVIDER || 'demo',
    endpoints: endpointCapabilityStats()
  }));
  app.get('/endpoint-readiness', async () => {
    const endpoints = endpointCapabilityStats();
    return {
      provider: process.env.UPSTREAM_PROVIDER || 'demo',
      summary: {
        total: endpoints.length,
        ready: endpoints.filter((item) => item.status === 'ready').length,
        degraded: endpoints.filter((item) => item.status === 'degraded').length,
        blocked: endpoints.filter((item) => item.status === 'blocked').length,
        retired: endpoints.filter((item) => item.status === 'retired').length,
        not_checked: endpoints.filter((item) => item.status === 'not_checked').length,
        definition_available: endpoints.filter((item) => item.available).length
      },
      endpoints
    };
  });
  app.get('/transaction-headers/stats', async () => ({ transaction_headers: await transactionHeaderStats() }));
  app.get('/browser-session/stats', async () => ({ client: browserClientStats(), sessions: browserSessionStats() }));

  app.setErrorHandler((error, req, reply) => {
    const statusCode = error.statusCode || 500;
    req.log.error({ err: error }, 'request failed');
    const retryAt=error.retryAt ? Date.parse(error.retryAt) : Number(error.rateLimitResetAt);
    if((statusCode===503||statusCode===429) && Number.isFinite(retryAt) && retryAt>0){
      error.retryAt=new Date(retryAt).toISOString();
      reply.header('retry-after',String(Math.max(1,Math.ceil((retryAt-Date.now())/1000))));
    }
    reply.code(statusCode).send({
      error: {
        code: error.code || (statusCode >= 500 ? 'internal_error' : 'bad_request'),
        message: statusCode >= 500 && process.env.NODE_ENV === 'production' && error.publicMessage !== true
          ? ({
            upstream_invalid_search_response: 'Search is temporarily unavailable because the upstream response could not be verified.'
          }[error.code] || 'Internal server error')
          : error.message,
        operation: error.operationName,
        request_id: req.id,
        ...(error.upstreamStatus ? { upstream_status: error.upstreamStatus } : {}),
        ...(error.upstreamErrorCode ? { upstream_error_code: error.upstreamErrorCode } : {}),
        ...(error.retryAt ? { retry_at: error.retryAt } : {})
      }
    });
  });

  app.register(userRoutes);
  app.register(tweetRoutes);
  app.register(searchRoutes);
  app.register(communityRoutes);
  app.register(listRoutes);
  app.register(exploreRoutes);
  app.register(miscRoutes);
  app.register(liveRoutes);
  app.register(adminRoutes);
  app.register(dashboardRoutes);
  app.register(batchXRoutes);

  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const config = validateStartupConfig();
  for (const warning of config.warnings) {
    console.warn(`startup warning: ${warning}`);
  }

  const app = buildServer();
  const port = Number(process.env.PORT || 3000);
  app.listen({ port, host: '0.0.0.0' });
}
