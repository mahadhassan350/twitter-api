import { readThrough } from '../readThrough.js';

export default async function searchRoutes(fastify) {
  fastify.addHook('onRequest', async (req, reply) => {
    if (req.url.split('?')[0] === '/search' || req.url.startsWith('/explore/search-twitter')
      || req.url.split('?')[0] === '/explore/autocomplete') {
      reply.header('cache-control', 'no-store, max-age=0');
    }
  });

  fastify.get('/search', async (req) => {
    return readThrough('search', 'search', req.query, { cache: false, liveData: false, required: ['q'] });
  });

  fastify.get('/explore/search-twitter', async (req) => {
    return readThrough('search', 'search', req.query, { cache: false, liveData: false, required: ['q'] });
  });

  fastify.get('/explore/search-twitter-v2', async (req) => {
    return readThrough('search', 'search', { product: 'Latest', ...req.query }, { cache: false, liveData: false, required: ['q'] });
  });

  fastify.get('/explore/search-twitter-v3', async (req) => {
    return readThrough('search', 'search', { product: 'People', ...req.query }, { cache: false, liveData: false, required: ['q'] });
  });

  fastify.get('/explore/autocomplete', async (req) => {
    return readThrough('search', 'autocomplete', req.query, { cache: false, liveData: false, required: ['q'] });
  });

  fastify.get('/trends', async (req) => {
    return readThrough('search', 'trends', req.query, { ttlSeconds: 60 });
  });

  fastify.get('/trends/by-location', async (req) => {
    return readThrough('search', 'trends', req.query, { ttlSeconds: 60 });
  });

  fastify.get('/trends/locations', async (req) => {
    return readThrough('search', 'trend_locations', req.query, { ttlSeconds: 86400 });
  });
}
