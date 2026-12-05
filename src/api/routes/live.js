import { endpointStrategyCatalog, endpointStrategyFor } from '../../services/endpointRegistry.js';
import { getMaterializedView, liveSourceStatus, subscribeToLiveView } from '../../services/liveData.js';

export default async function liveRoutes(fastify) {
  fastify.get('/live/capabilities', async () => ({
    endpoints: endpointStrategyCatalog(),
    source: await liveSourceStatus()
  }));

  fastify.get('/live/stream', async (req, reply) => {
    const { domain, endpoint, ...params } = req.query || {};
    if (!domain || !endpoint) {
      return reply.code(400).send({
        error: { code: 'bad_request', message: 'domain and endpoint are required.' }
      });
    }

    const strategy = endpointStrategyFor(domain, endpoint);
    if (strategy.mode === 'personal') {
      return reply.code(403).send({
        error: {
          code: 'personal_endpoint_not_streamable',
          message: 'Personalized endpoints require a customer-authorized provider.'
        }
      });
    }

    reply.hijack();
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive'
    });

    const write = (event, payload) => {
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    };
    const current = await getMaterializedView(domain, endpoint, params, strategy);
    write('ready', { domain, endpoint, params, mode: strategy.mode, current });

    const unsubscribe = await subscribeToLiveView(domain, endpoint, params, (event) => write('update', event));
    const heartbeat = setInterval(() => reply.raw.write(': keepalive\n\n'), 20_000);
    req.raw.on('close', async () => {
      clearInterval(heartbeat);
      await unsubscribe();
    });
  });
}
