import { readThrough } from '../readThrough.js';

export default async function listRoutes(fastify) {
  fastify.get('/list/search', async (req) => {
    return readThrough('list', 'search', req.query, { ttlSeconds: 120, required: ['q'] });
  });

  fastify.get('/list/details', async (req) => {
    return readThrough('list', 'details', req.query, { ttlSeconds: 600, required: ['list_id'] });
  });

  fastify.get('/list/timeline', async (req) => {
    return readThrough('list', 'timeline', req.query, { ttlSeconds: 60, required: ['list_id'] });
  });

  fastify.get('/list/members', async (req) => {
    return readThrough('list', 'members', req.query, { ttlSeconds: 300, required: ['list_id'] });
  });

  fastify.get('/list/followers', async (req) => {
    return readThrough('list', 'followers', req.query, { ttlSeconds: 300, required: ['list_id'] });
  });
}
