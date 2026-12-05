import { readThrough } from '../readThrough.js';
import { mediaMetadataFromTweet, selectMediaDownload } from '../../services/media.js';
import { tweetIdsQuery } from '../../services/tweetBatchLookup.js';

const ttl = {
  info: 300,
  thread: 180,
  retweets: 120,
  media: 600
};

export default async function tweetRoutes(fastify) {
  fastify.get('/tweet/info', async (req) => {
    return readThrough('tweet', 'info', req.query, { ttlSeconds: ttl.info, required: ['tweet_id'] });
  });

  fastify.get('/post/details-v2', async (req) => {
    return readThrough('tweet', 'info', req.query, { ttlSeconds: ttl.info, required: ['tweet_id'] });
  });

  fastify.get('/posts/details-by-ids', async (req) => {
    return readThrough('tweet', 'details_by_ids', tweetIdsQuery(req.query), { ttlSeconds: ttl.info, required: ['tweet_ids'] });
  });

  fastify.get('/posts/details-by-ids-v2', async (req) => {
    return readThrough('tweet', 'details_by_ids', tweetIdsQuery(req.query), { ttlSeconds: ttl.info, required: ['tweet_ids'] });
  });

  fastify.get('/tweet/thread', async (req) => {
    return readThrough('tweet', 'thread', req.query, { ttlSeconds: ttl.thread, required: ['tweet_id'] });
  });

  fastify.get('/post/comments', async (req) => {
    return readThrough('tweet', 'thread', req.query, { ttlSeconds: ttl.thread, required: ['tweet_id'] });
  });

  fastify.get('/post/comments-v2', async (req) => {
    return readThrough('tweet', 'thread', req.query, { ttlSeconds: ttl.thread, required: ['tweet_id'] });
  });

  fastify.get('/post/quotes', async (req) => {
    return readThrough('tweet', 'quotes', req.query, { ttlSeconds: ttl.thread, required: ['tweet_id'] });
  });

  fastify.get('/tweet/retweets', async (req) => {
    return readThrough('tweet', 'retweets', req.query, { ttlSeconds: ttl.retweets, required: ['tweet_id'] });
  });

  fastify.get('/post/retweets', async (req) => {
    return readThrough('tweet', 'retweets', req.query, { ttlSeconds: ttl.retweets, required: ['tweet_id'] });
  });

  fastify.get('/tweet/media', async (req) => {
    const result = await readThrough('tweet', 'info', req.query, {
      ttlSeconds: ttl.media,
      required: ['tweet_id']
    });
    return {
      data: mediaMetadataFromTweet(result.data?.tweet, req.query.tweet_id),
      meta: result.meta
    };
  });

  fastify.get('/posts/media', async (req) => {
    const result = await readThrough('tweet', 'info', req.query, {
      ttlSeconds: ttl.media,
      required: ['tweet_id']
    });
    return {
      data: mediaMetadataFromTweet(result.data?.tweet, req.query.tweet_id),
      meta: result.meta
    };
  });

  fastify.get('/media/download', async (req, reply) => {
    const result = await readThrough('tweet', 'info', req.query, {
      ttlSeconds: ttl.media,
      required: ['tweet_id']
    });
    const selected = selectMediaDownload(result.data?.tweet, req.query);
    reply.header('cache-control', 'private, max-age=60');
    reply.header('x-media-type', selected.type || 'unknown');
    return reply.redirect(selected.url);
  });
}
