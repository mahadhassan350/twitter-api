import assert from 'node:assert/strict';
import test from 'node:test';

import {
  communitiesFromGraphQL,
  firstSpace,
  firstUser,
  jobsFromGraphQL,
  listsFromGraphQL,
  locationsFromGraphQL,
  normalizeLiveVideoStatus,
  normalizeResponse,
  searchTimelineItems,
  tweetsFromGraphQL
} from '../src/services/normalizer.js';

const fixture = {
  data: {
    user: {
      result: {
        rest_id: '101',
        legacy: {
          id_str: '101',
          screen_name: 'demo',
          name: 'Demo User',
          followers_count: 10,
          friends_count: 3,
          statuses_count: 7
        }
      }
    },
    tweet: {
      result: {
        rest_id: 't1',
        core: {
          user_results: {
            result: {
              rest_id: '101',
              legacy: {
                id_str: '101',
                screen_name: 'demo',
                name: 'Demo User',
                followers_count: 10,
                friends_count: 3
              }
            }
          }
        },
        legacy: {
          id_str: 't1',
          full_text: 'hello world',
          created_at: 'Wed Apr 29 00:00:00 +0000 2026',
          favorite_count: 5,
          reply_count: 1,
          retweet_count: 2,
          quote_count: 0,
          entities: {
            urls: [{ url: 'https://t.co/x', expanded_url: 'https://example.com', display_url: 'example.com' }]
          }
        }
      }
    }
  }
};

test('normalizer extracts tweets into stable objects', () => {
  const tweets = tweetsFromGraphQL(fixture);

  assert.equal(tweets.length, 1);
  assert.equal(tweets[0].id, 't1');
  assert.equal(tweets[0].text, 'hello world');
  assert.equal(tweets[0].author.username, 'demo');
  assert.equal(tweets[0].metrics.likes, 5);
  assert.equal(tweets[0].urls[0].expanded_url, 'https://example.com');
});

test('normalizer extracts user profile', () => {
  const user = firstUser(fixture);

  assert.equal(user.id, '101');
  assert.equal(user.username, 'demo');
  assert.equal(user.metrics.followers, 10);
});

test('normalizeResponse maps timeline endpoint', () => {
  const page={data:{user:{result:{}}}};
  page.data.user.result.timeline={timeline:{instructions:[{entries:[{content:{itemContent:{tweet_results:fixture.data.tweet}}}]}]}};
  const normalized = normalizeResponse('user', 'timeline', {}, 'x_graphql', page);

  assert.equal(normalized.source, 'x_graphql');
  assert.equal(normalized.items[0].id, 't1');
  assert.equal(normalized.raw, undefined);
});

test('search only returns actual timeline entries, not embedded authors', () => {
  const response = {
    data: {
      search_by_raw_query: {
        search_timeline: {
          timeline: {
            instructions: [{
              type: 'TimelineAddEntries',
              entries: [{
                entryId: 'tweet-t1',
                content: { itemContent: { tweet_results: { result: fixture.data.tweet.result } } }
              }]
            }]
          }
        }
      }
    }
  };

  const items = searchTimelineItems(response);
  assert.equal(items.length, 1);
  assert.equal(items[0].type, 'tweet');
  assert.equal(items[0].id, 't1');
  assert.equal(items[0].author.username, 'demo');
  assert.equal(normalizeResponse('search', 'search', {}, 'x_graphql', response).items.length, 1);
});

test('search rejects upstream errors or missing timelines', () => {
  assert.throws(
    () => normalizeResponse('search', 'search', {}, 'x_graphql', { errors: [{ code: 88, message: 'blocked' }] }),
    (error) => error.statusCode === 502 && error.code === 'upstream_graphql_error'
      && error.upstreamErrorCode === '88'
  );
  assert.throws(
    () => normalizeResponse('search', 'search', {}, 'x_graphql', { data: {} }),
    (error) => error.statusCode === 502 && error.code === 'upstream_invalid_search_response'
  );
});

test('search returns a real empty timeline without the 503 safeguard', () => {
  const response = { data: { search_by_raw_query: { search_timeline: { timeline: {
    instructions: [
      { type: 'TimelineAddEntries', entries: [
        { entryId: 'cursor-top-1' },
        { entryId: 'cursor-bottom-1' }
      ] },
      { type: 'TimelineTerminateTimeline' }
    ]
  } } } } };
  const result = normalizeResponse('search', 'search', {}, 'x_graphql', response);
  assert.deepEqual(result.items, []);

  response.data.search_by_raw_query.search_timeline.timeline.instructions[0].entries
    .push({ entryId: 'tweet-unparsed' });
  assert.throws(() => normalizeResponse('search', 'search', {}, 'x_graphql', response),
    (error) => error.code === 'upstream_invalid_search_response');
});

test('autocomplete accepts an empty X suggestion response but rejects malformed data', () => {
  const response = normalizeResponse('search', 'autocomplete', {}, 'x_graphql', {
    users: [], topics: [], lists: [], events: [], hashtags: [], cashtags: []
  });
  assert.deepEqual(response.items, []);
  assert.throws(() => normalizeResponse('search', 'autocomplete', {}, 'x_graphql', {}),
    (error) => error.statusCode === 502 && error.code === 'upstream_invalid_search_response');
});

test('search reads current core-only People results with real account metrics', () => {
  const user = {
    __typename: 'User',
    rest_id: '102',
    core: { screen_name: 'current_user', name: 'Current User' },
    relationship_counts: { followers: 12, following: 3 },
    tweet_counts: { tweets: 7, media_tweets: 2 }
  };
  const entries = [{ content: { itemContent: { user_results: { result: user } } } }];
  const response = { data: { search_by_raw_query: { search_timeline: {
    timeline: { instructions: [{ type: 'TimelineAddEntries', entries }] }
  } } } };
  const items = searchTimelineItems(response);
  assert.equal(items.length, 1);
  assert.equal(items[0].type, 'user');
  assert.equal(items[0].username, 'current_user');
  assert.equal(items[0].metrics.followers, 12);
  assert.equal(items[0].metrics.tweets, 7);
});

test('normalizer merges richer user records for tweet authors', () => {
  const mixedFixture = {
    data: {
      timeline: {
        tweet: {
          result: {
            rest_id: 't2',
            core: {
              user_results: {
                result: {
                  rest_id: '102',
                  legacy: {
                    id_str: '102',
                    description: 'Commentator',
                    followers_count: 100,
                    friends_count: 10
                  }
                }
              }
            },
            legacy: {
              id_str: 't2',
              user_id_str: '102',
              full_text: 'mixed user shape',
              favorite_count: 1,
              retweet_count: 0
            }
          }
        },
        richUser: {
          rest_id: '102',
          legacy: {
            id_str: '102',
            screen_name: 'richuser',
            name: 'Rich User',
            profile_image_url_https: 'https://example.com/avatar.jpg'
          }
        }
      }
    }
  };

  const tweets = tweetsFromGraphQL(mixedFixture);

  assert.equal(tweets[0].author.username, 'richuser');
  assert.equal(tweets[0].author.name, 'Rich User');
  assert.equal(tweets[0].author.description, 'Commentator');
  assert.equal(tweets[0].author.metrics.followers, 100);
});

test('normalizeResponse maps ids and quotes endpoints', () => {
  const page={data:{user:{result:{}}}};
  page.data.user.result.timeline={timeline:{instructions:[{entries:[{content:{itemContent:{user_results:fixture.data.user}}}]}]}};
  const users = normalizeResponse('user', 'followers_ids', {}, 'x_graphql', page);
  const quotes = normalizeResponse('tweet', 'quotes', { tweet_id: 'source' }, 'x_graphql', fixture);

  assert.deepEqual(users.ids, ['101']);
  assert.equal(quotes.quotes[0].id, 't1');
});

test('normalizer extracts lightweight locations, jobs, and spaces', () => {
  const mixed = {
    data: {
      location: { id: 'loc1', name: 'Remote', country: 'Global' },
      job: { id: 'job1', title: 'Engineer', company: 'Example', location: 'Remote' },
      space: { id: 'space1', title: 'Launch talk', state: 'Running', participant_count: 12 }
    }
  };

  assert.equal(locationsFromGraphQL(mixed)[0].name, 'Remote');
  assert.equal(jobsFromGraphQL(mixed)[0].id, 'job1');
  assert.equal(firstSpace(mixed).title, 'Launch talk');
});

test('job location search extracts dedicated location suggestion nodes', () => {
  const response = normalizeResponse('jobs', 'locations', { q: 'istanbul' }, 'x_graphql', {
    data: {
      location_type_ahead: [
        { location_id: 'ist', display_name: 'Istanbul, Türkiye' },
        { location_id: 'remote-us', display_name: 'Remote - United States' }
      ]
    }
  });

  assert.deepEqual(response.locations.map((location) => location.name), [
    'Istanbul, Türkiye',
    'Remote - United States'
  ]);
  assert.equal(response.locations[1].remote, true);
});

test('job details report a missing resource instead of returning job null', () => {
  assert.throws(
    () => normalizeResponse('jobs', 'details', { job_id: 'missing' }, 'x_graphql', {}),
    (error) => error.statusCode === 404 && error.code === 'resource_not_found'
  );
});

test('retweets expose a result count and prefer numeric user rest IDs', () => {
  const response = normalizeResponse('tweet', 'retweets', {}, 'x_graphql', {
    data: {
      user: {
        id: 'VXNlcjoxMjM=',
        rest_id: '123',
        legacy: { screen_name: 'example', name: 'Example' }
      }
    }
  });

  assert.equal(response.count, 1);
  assert.equal(response.users[0].id, '123');
});

test('normalizer keeps list and community entities from generic timelines', () => {
  const mixed = {
    data: {
      list: {
        result: {
          __typename: 'List',
          rest_id: 'list1',
          name: 'News',
          description: 'Breaking news',
          member_count: 12,
          subscriber_count: 34
        }
      },
      community: {
        result: {
          __typename: 'Community',
          rest_id: 'comm1',
          name: 'Football',
          description: 'Match talk',
          member_count: 99,
          join_policy: 'Open'
        }
      }
    }
  };

  const lists = listsFromGraphQL(mixed);
  const communities = communitiesFromGraphQL(mixed);
  const normalized = normalizeResponse('community', 'explore', {}, 'x_graphql', mixed);

  assert.equal(lists[0].name, 'News');
  assert.equal(lists[0].metrics.members, 12);
  assert.equal(communities[0].name, 'Football');
  assert.equal(communities[0].metrics.members, 99);
  assert.equal(normalized.items.some((item) => item.type === 'list' && item.id === 'list1'), true);
  assert.equal(normalized.items.some((item) => item.type === 'community' && item.id === 'comm1'), true);
  assert.equal(normalized.communities[0].join_policy, 'Open');
});

test('normalizer enriches tweets with cards, places, and cashtags', () => {
  const richTweet = {
    data: {
      tweet: {
        result: {
          rest_id: 't3',
          card: {
            name: 'summary',
            binding_values: {
              title: { string_value: 'Article title' },
              description: { string_value: 'Article summary' },
              card_url: { string_value: 'https://example.com/article' }
            }
          },
          legacy: {
            id_str: 't3',
            full_text: 'read $TWTR',
            favorite_count: 1,
            retweet_count: 0,
            entities: {
              symbols: [{ text: 'TWTR' }]
            },
            place: {
              id: 'place1',
              full_name: 'San Francisco, CA',
              country: 'United States',
              country_code: 'US',
              place_type: 'city'
            }
          }
        }
      }
    }
  };

  const tweet = tweetsFromGraphQL(richTweet)[0];

  assert.equal(tweet.card.title, 'Article title');
  assert.equal(tweet.card.url, 'https://example.com/article');
  assert.deepEqual(tweet.cashtags, ['TWTR']);
  assert.equal(tweet.place.country_code, 'US');
});

test('normalizer prefers complete note tweet text and falls back to legacy text', () => {
  const preview = 'A'.repeat(280);
  const fullText = `${preview}\nThe rest of the post 📝`;
  const result = {
    rest_id: 'long-post',
    legacy: { id_str: 'long-post', full_text: preview },
    note_tweet: { note_tweet_results: { result: { text: fullText } } }
  };
  const response = { data: { tweet: { result } } };

  assert.equal(tweetsFromGraphQL(response)[0].text, fullText);

  delete result.note_tweet;
  assert.equal(tweetsFromGraphQL(response)[0].text, preview);
});

test('normalizer extracts live video status', () => {
  const status = normalizeLiveVideoStatus({
    live_video_stream: {
      id: '28_1',
      status: { state: 'Running' },
      playback_url: 'https://example.com/stream.m3u8'
    }
  });

  assert.equal(status.id, '28_1');
  assert.equal(status.state, 'Running');
  assert.equal(status.playback_url, 'https://example.com/stream.m3u8');
});
