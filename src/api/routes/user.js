import { readThrough } from '../readThrough.js';

const ttl = {
  info: 600,
  timeline: 30,
  followers: 120,
  following: 120,
  replies: 30
};

export default async function userRoutes(fastify) {
  fastify.get('/user/info', async (req) => {
    return readThrough('user', 'info', req.query, { ttlSeconds: ttl.info, required: ['username'] });
  });

  fastify.get('/user/by-username', async (req) => {
    return readThrough('user', 'info', req.query, { ttlSeconds: ttl.info, required: ['username'] });
  });

  fastify.get('/user/about', async (req) => {
    return readThrough('user', 'info', req.query, { ttlSeconds: ttl.info, required: ['username'] });
  });

  fastify.get('/users/by-ids', async (req) => {
    return readThrough('user', 'by_ids', req.query, { ttlSeconds: ttl.info, required: ['user_ids'] });
  });

  fastify.get('/user/timeline', async (req) => {
    return readThrough('user', 'timeline', req.query, { ttlSeconds: ttl.timeline, required: ['user_id'] });
  });

  fastify.get('/user/tweets', async (req) => {
    return readThrough('user', 'timeline', req.query, { ttlSeconds: ttl.timeline, required: ['user_id'] });
  });

  fastify.get('/user/followers', async (req) => {
    return readThrough('user', 'followers', req.query, { ttlSeconds: ttl.followers, required: ['user_id'] });
  });

  fastify.get('/user/verified-followers', async (req) => {
    return readThrough('user', 'verified_followers', req.query, { ttlSeconds: ttl.followers, required: ['user_id'] });
  });

  fastify.get('/user/followers-ids', async (req) => {
    return readUserIds('followers', 'followers_ids', req.query, ttl.followers);
  });

  fastify.get('/user/following', async (req) => {
    return readThrough('user', 'following', req.query, { ttlSeconds: ttl.following, required: ['user_id'] });
  });

  fastify.get('/user/followings', async (req) => {
    return readThrough('user', 'following', req.query, { ttlSeconds: ttl.following, required: ['user_id'] });
  });

  fastify.get('/user/replies', async (req) => {
    return readThrough('user', 'replies', req.query, { ttlSeconds: ttl.replies, required: ['user_id'] });
  });

  fastify.get('/user/replies-v2', async (req) => {
    return readThrough('user', 'replies', req.query, { ttlSeconds: ttl.replies, required: ['user_id'] });
  });

  fastify.get('/user/media', async (req, reply) => {
    reply.header('cache-control', 'no-store, max-age=0');
    return readThrough('user', 'media', req.query, { cache: false, liveData: false, required: ['user_id'] });
  });

  fastify.get('/user/highlights', async (req) => {
    return readThrough('user', 'highlights', req.query, { ttlSeconds: ttl.timeline, required: ['user_id'] });
  });
}

export function readFollowingIds(params) {
  return readUserIds('following', 'following_ids', params, ttl.following);
}

async function readUserIds(collectionEndpoint, endpoint, params, ttlSeconds) {
  let response;
  try {
    response = await readThrough('user', collectionEndpoint, params, {
      ttlSeconds,
      required: ['user_id']
    });
  } catch (error) {
    if (error.statusCode !== 404 || !params.count) throw error;
    response = await readThrough('user', collectionEndpoint, { user_id: params.user_id }, {
      ttlSeconds,
      required: ['user_id']
    });
  }

  const users = Array.isArray(response?.data?.users)
    ? response.data.users
    : response?.data?.user
      ? [response.data.user]
      : [];
  const requestedCount = Number.parseInt(params.count, 10);
  const limitedUsers = Number.isInteger(requestedCount) && requestedCount > 0
    ? users.slice(0, requestedCount)
    : users;
  return {
    ...response,
    data: {
      ids: limitedUsers.map((user) => user?.id).filter(Boolean),
      users: limitedUsers,
      source: response?.data?.source
    },
    meta: {
      ...response.meta,
      endpoint,
      result_count: limitedUsers.length,
      empty: limitedUsers.length === 0
    }
  };
}
