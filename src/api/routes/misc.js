import { readThrough } from '../readThrough.js';

export default async function miscRoutes(fastify) {
  fastify.get('/spaces/info', async (req) => {
    return readThrough('spaces', 'info', req.query, { ttlSeconds: 120, required: ['space_id'] });
  });

  fastify.get('/spaces/live-video-status', async (req) => {
    return readThrough('spaces', 'live_video_status', req.query, { ttlSeconds: 15, required: ['video_id'] });
  });

  fastify.get('/live-video/status', async (req) => {
    return readThrough('spaces', 'live_video_status', req.query, { ttlSeconds: 15, required: ['video_id'] });
  });

  fastify.get('/organization/affiliates', async (req) => {
    return readThrough('organization', 'affiliates', req.query, { ttlSeconds: 300 });
  });

  fastify.get('/jobs/locations', async (req) => {
    return readThrough('jobs', 'locations', req.query, { ttlSeconds: 3600, required: ['q'] });
  });

  fastify.get('/jobs/search', async (req) => {
    return readThrough('jobs', 'search', req.query, { ttlSeconds: 120, required: ['q'] });
  });

  fastify.get('/jobs/details', async (req) => {
    return readThrough('jobs', 'details', req.query, { ttlSeconds: 600, required: ['job_id'] });
  });
}
