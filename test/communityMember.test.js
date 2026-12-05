import assert from 'node:assert/strict';
import test from 'node:test';

import { verifyCommunityUsername } from '../src/api/routes/community.js';

test('community membership preserves a missing account as resource_not_found', async () => {
  const missing = Object.assign(new Error('The requested account was not found.'), {
    statusCode: 404,
    code: 'resource_not_found',
    publicMessage: true
  });

  await assert.rejects(
    verifyCommunityUsername('zzqq_no_user_x9', async () => { throw missing; }),
    error => error === missing && error.statusCode === 404 && error.code === 'resource_not_found'
  );
});

test('community membership accepts only the requested resolved identity', async () => {
  const resolved = await verifyCommunityUsername('getdomino', async () => ({
    data: { user: { id: '123', username: 'GetDomino' } }
  }));
  assert.equal(resolved.id, '123');

  await assert.rejects(
    verifyCommunityUsername('getdomino', async () => ({
      data: { user: { id: '999', username: 'someone_else' } }
    })),
    error => error.statusCode === 502 && error.code === 'upstream_identity_mismatch'
  );
});
