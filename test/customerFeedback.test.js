import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeResponse, tweetsFromGraphQL } from '../src/services/normalizer.js';

test('missing lookup fixtures are distinct from a mismatched or malformed response', () => {
  const missing = error => error.statusCode === 404 && error.code === 'resource_not_found';
  assert.throws(() => normalizeResponse('user', 'info', { username: 'missing' }, 'x_graphql', { data: {} }), missing);
  const instructions = [{ entries: [{ entryId: 'tweet-1', content: { itemContent: { tweet_results: {} } } }] }];
  const result = { data: { threaded_conversation_with_injections_v2: { instructions } } };
  assert.throws(() => normalizeResponse('tweet', 'info', { tweet_id: '1' }, 'x_graphql', result), missing);
  assert.throws(() => normalizeResponse('tweet', 'info', { tweet_id: '2' }, 'x_graphql', result), { statusCode: 502 });
});

test('normalizes top-level views and structured retweet and quote details', () => {
  const quote = { rest_id: '2', legacy: { full_text: 'Quote', user_id_str: '20' } };
  const retweet = { rest_id: '3', legacy: { full_text: 'Short…', user_id_str: '30' },
    note_tweet: { note_tweet_results: { result: { text: 'Original full text' } } } };
  const [tweet] = tweetsFromGraphQL({ rest_id: '1', views: { count: '0' },
    quoted_status_result: { result: quote },
    legacy: { full_text: 'Text', display_text_range: [0, 4], retweeted_status_result: { result: retweet } } });
  assert.equal(tweet.metrics.views, 0);
  assert.equal(tweet.quoted_tweet_id, '2');
  assert.equal(tweet.quoted_user_id, '20');
  assert.equal(tweet.retweeted_tweet_id, '3');
  assert.equal(tweet.retweeted_user_id, '30');
  assert.equal(tweet.retweeted_text, 'Original full text');
  assert.deepEqual(tweet.display_text_range, [0, 4]);
});

test('recomputes display range when note tweet replaces a truncated reply preview', () => {
  const text = 'At SpaceX ' + 'a'.repeat(279) + 'Starlink.';
  const [tweet] = tweetsFromGraphQL({
    rest_id: '2120097663794483601',
    note_tweet: { note_tweet_results: { result: { text } } },
    legacy: {
      id_str: '2120097663794483601',
      full_text: `@tetsuoai ${text.slice(0, 278)}`,
      display_text_range: [10, 288]
    }
  });

  assert.equal(tweet.text, text);
  assert.deepEqual(tweet.display_text_range, [0, Array.from(text).length]);
});
