import { randomBytes } from 'node:crypto';
import { readThrough } from '../readThrough.js';
import { batchStateStore } from '../../services/batchStateStore.js';

export async function verifyCommunityUsername(username, lookup = readThrough) {
  const profile = await lookup('user', 'info', { username }, { cache: false, liveData: false });
  const resolved = profile?.data?.user;
  if (typeof resolved?.username !== 'string'
    || resolved.username.toLowerCase() !== username.toLowerCase()) {
    throw Object.assign(new Error('X returned an inconsistent account lookup.'),
      { statusCode: 502, code: 'upstream_identity_mismatch', publicMessage: true });
  }
  return resolved;
}

export default async function communityRoutes(fastify) {
  fastify.get('/community/member', async (req, reply) => {
    reply.header('cache-control', 'no-store, max-age=0');
    const { community_id, username, cursor: continuation } = req.query;
    if (typeof community_id !== 'string' || !/^\d{1,20}$/.test(community_id)
      || typeof username !== 'string' || !/^[a-z0-9_]{1,15}$/i.test(username)) {
      throw Object.assign(new Error('Provide a numeric community_id and an X username.'),
        { statusCode: 400, code: 'bad_request' });
    }
    const options = { cache: false, liveData: false };
    const subject = { communityId: community_id, username: username.toLowerCase(), customerId: req.customer?.id ?? null };
    if (continuation === undefined) {
      const lookup = await readThrough('community', 'members', { community_id, membership_lookup: true, membership_prefix: username }, options)
        .catch(error => {
          if (error.statusCode === 429) throw error;
          req.log.warn({ code: error.code }, 'community relationship lookup unavailable');
          return null;
        });
      if (typeof lookup?.data?.member === 'boolean') {
        return { data: { member: lookup.data.member, user_id: lookup.data.user_id } };
      }
      // Before scanning a potentially large roster, establish that the subject
      // account exists. A recognized empty account lookup propagates the same
      // 404 resource_not_found contract used by /user/info.
      await verifyCommunityUsername(username);
    }
    let state;
    if (continuation !== undefined) {
      if (typeof continuation === 'string' && /^[A-Za-z0-9_-]{32}$/.test(continuation)) {
        state = await batchStateStore.get(`community-roster:${continuation}`);
      }
      if (!state || Object.keys(subject).some(key => subject[key] !== state[key])) {
        throw Object.assign(new Error('The membership cursor is invalid or expired.'),
          { statusCode: 400, code: 'invalid_cursor' });
      }
    }
    const seen = new Set(state?.seen || []);
    let cursor = state?.cursor;
    for (let attempt = 0; attempt < 3; attempt++) {
      const page = await readThrough('community', 'members', { community_id, cursor, membership_lookup: true }, options);
      const match = page.data.users?.find(user => user.username?.toLowerCase() === subject.username);
      if (match) return { data: { member: true, user_id: match.id } };
      if (page.data.page_verified !== true) break;
      if (page.data.complete) return { data: { member: false } };
      cursor = page.meta.next_cursor;
      if (!cursor || seen.has(cursor)) break;
      seen.add(cursor);
      if (attempt === 2) {
        const next = randomBytes(24).toString('base64url');
        await batchStateStore.set(`community-roster:${next}`, { ...subject, cursor, seen: [...seen].slice(-64) }, 3600);
        return reply.code(202).send({ data: { member: null }, meta: { next_cursor: next } });
      }
    }
    throw Object.assign(new Error('X did not provide enough roster data to determine membership.'),
      { statusCode: 503, code: 'community_membership_unverified', publicMessage: true });
  });
  fastify.get('/community/explore', async (req) => {
    return readThrough('community', 'explore', req.query, { ttlSeconds: 120 });
  });

  fastify.get('/community/popular', async (req) => {
    return readThrough('community', 'explore', req.query, { ttlSeconds: 120 });
  });

  fastify.get('/community/posts', async (req) => {
    return readThrough('community', 'posts', req.query, { ttlSeconds: 60, required: ['community_id'] });
  });

  fastify.get('/community/timeline', async (req) => {
    return readThrough('community', 'posts', req.query, { ttlSeconds: 60, required: ['community_id'] });
  });

  fastify.get('/community/tweets', async (req) => {
    return readThrough('community', 'posts', req.query, { ttlSeconds: 60, required: ['community_id'] });
  });

  fastify.get('/community/search', async (req, reply) => {
    reply.header('cache-control', 'no-store, max-age=0');
    return readThrough('community', 'search', req.query, { cache: false, liveData: false, required: ['q'] });
  });

  fastify.get('/community/topics', async (req, reply) => {
    return reply.code(410).send({
      error: {
        code: 'endpoint_retired',
        message: 'X no longer exposes CommunityTopicsTimeline. Use /community/about for current community metadata.'
      }
    });
  });

  fastify.get('/community/members', async (req) => {
    return readThrough('community', 'members', req.query, { ttlSeconds: 300, required: ['community_id'] });
  });

  fastify.get('/community/members-v2', async (req) => {
    return readThrough('community', 'members', req.query, { ttlSeconds: 300, required: ['community_id'] });
  });

  fastify.get('/community/moderators', async (req) => {
    return readThrough('community', 'moderators', req.query, { ttlSeconds: 300, required: ['community_id'] });
  });

  fastify.get('/community/about', async (req) => {
    return readThrough('community', 'details', req.query, { ttlSeconds: 600, required: ['community_id'] });
  });

  fastify.get('/community/details', async (req) => {
    return readThrough('community', 'details', req.query, { ttlSeconds: 600, required: ['community_id'] });
  });
}
