import assert from 'node:assert/strict';
import test from 'node:test';

import { parseCurlCaptures, redactCapture } from '../src/utils/curlCapture.js';

test('parseCurlCaptures extracts operation templates and account material', () => {
  const captures = parseCurlCaptures(`
curl 'https://x.com/i/api/graphql/query123/SearchTimeline?variables=%7B%22rawQuery%22%3A%22demo%22%2C%22count%22%3A20%7D&features=%7B%22flag%22%3Atrue%7D' \\
  -H 'authorization: Bearer test-bearer' \\
  -H 'x-csrf-token: csrf-token' \\
  -H 'user-agent: TestAgent' \\
  -b 'auth_token=secret-auth; ct0=csrf-token; twid=u%3D123'
curl 'https://x.com/i/api/graphql/query456/TweetDetail?variables=%7B%22focalTweetId%22%3A%22123%22%7D' \\
  -H 'authorization: Bearer test-bearer' \\
  -H 'x-csrf-token: csrf-token' \\
  -b 'auth_token=secret-auth; ct0=csrf-token; twid=u%3D123'
`);

  assert.equal(captures.length, 2);
  assert.equal(captures[0].operationName, 'SearchTimeline');
  assert.equal(captures[0].queryId, 'query123');
  assert.equal(captures[0].variables.rawQuery, 'demo');
  assert.equal(captures[0].features.flag, true);
  assert.equal(captures[0].cookies.ct0, 'csrf-token');
  assert.equal(captures[0].accountKey, captures[1].accountKey);

  const redacted = redactCapture(captures[0]);
  assert.equal(redacted.hasAuth, true);
  assert.equal(redacted.hasCsrf, true);
  assert.ok(!JSON.stringify(redacted).includes('secret-auth'));
});
