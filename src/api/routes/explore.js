import { readThrough } from '../readThrough.js';

export default async function exploreRoutes(fastify) {
  fastify.get('/explore/page', async (req) => {
    return readThrough('explore', 'page', req.query, { ttlSeconds: 60 });
  });

  fastify.get('/timeline/home', async (req) => {
    return readThrough('timeline', 'home', req.query, { ttlSeconds: 30 });
  });

  fastify.get('/timeline/pinned', async (req) => {
    return readThrough('timeline', 'pinned', req.query, { ttlSeconds: 300 });
  });

  fastify.get('/timeline/generic', async (req) => {
    return readThrough('timeline', 'generic', req.query, { ttlSeconds: 60, required: ['timeline_id'] });
  });
}
