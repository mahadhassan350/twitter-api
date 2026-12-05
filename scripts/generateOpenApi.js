import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const DEMO = {
  elonTweet: '2081803897883046220',
  elonTweetIds: '2081803897883046220,2081973255296934043',
  elonMediaTweet: '2045317075783020756',
  // X's Retweeters feed is empty for many high-volume Elon posts. This
  // verified public post consistently returns a populated user collection.
  retweetersTweet: '2049244695218340159',
  elonSearch: 'from:elonmusk'
};

const spec = {
  // RapidAPI documents import support through OpenAPI 3.0.2.
  openapi: '3.0.2',
  info: {
    title: 'Social Data API',
    version: '0.1.0',
    description: [
      'Public API for retrieving X/Twitter-derived timelines, user data, search, lists, communities, spaces, and related endpoints.',
      'This spec matches the current Fastify route surface in the repository.'
    ].join('\n')
  },
  servers: [
    {
      url: 'https://api.example.com',
      description: 'Replace with your production base URL'
    }
  ],
  tags: [
    { name: 'Health' },
    { name: 'User' },
    { name: 'Batch' },
    { name: 'Tweet' },
    { name: 'Search' },
    { name: 'Community' },
    { name: 'List' },
    { name: 'Explore' },
    { name: 'Misc' },
    { name: 'Live' }
  ],
  security: [{ ApiKeyAuth: [] }],
  paths: {},
  components: {
    securitySchemes: {
      ApiKeyAuth: {
        type: 'apiKey',
        in: 'header',
        name: 'x-api-key'
      }
    },
    schemas: {
      HealthResponse: {
        type: 'object',
        properties: {
          status: { type: 'string', example: 'ok' }
        }
      },
      ReadinessResponse: {
        type: 'object',
        properties: {
          status: { type: 'string', example: 'ready' }
        }
      },
      GenericResponse: {
        type: 'object',
        additionalProperties: true
      },
      ErrorResponse: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
              operation: { type: 'string' }
            },
            required: ['code', 'message']
          }
        }
      }
    },
    parameters: {
      usernameParam: param('username'),
      userIdParam: param('user_id'),
      userIdsParam: param('user_ids'),
      tweetIdParam: param('tweet_id'),
      tweetIdsParam: param('tweet_ids'),
      qParam: param('q'),
      communityIdParam: param('community_id'),
      listIdParam: param('list_id'),
      timelineIdParam: param('timeline_id'),
      spaceIdParam: param('space_id'),
      videoIdParam: param('video_id'),
      jobIdParam: param('job_id'),
      domainParam: param('domain'),
      endpointParam: param('endpoint')
    },
    responses: {
      genericResponse: {
        description: 'Successful response',
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/GenericResponse' }
          }
        },
        headers: {
          'x-ratelimit-limit': { schema: { type: 'integer' } },
          'x-ratelimit-remaining': { schema: { type: 'integer' } },
          'x-ratelimit-reset': { schema: { type: 'string' } }
        }
      }
    }
  }
};

addPublicRoute('get', '/health', 'Health', 'Health check', [], {
  security: [],
  responses: {
    200: {
      description: 'Service is alive',
      content: {
        'application/json': {
          schema: { $ref: '#/components/schemas/HealthResponse' }
        }
      }
    }
  }
});

addPublicRoute('get', '/readiness', 'Health', 'Readiness check', [], {
  security: [],
  responses: {
    200: {
      description: 'Service is ready',
      content: {
        'application/json': {
          schema: { $ref: '#/components/schemas/ReadinessResponse' }
        }
      }
    },
    503: {
      description: 'Service is not ready',
      content: {
        'application/json': {
          schema: { $ref: '#/components/schemas/ReadinessResponse' }
        }
      }
    }
  }
});
addPublicRoute('get', '/endpoint-readiness', 'Health', 'Per-endpoint observed readiness');

addPublicRoute('get', '/user/info', 'User', 'Get user info', [p('usernameParam')]);
addPublicRoute('get', '/user/by-username', 'User', 'Get user info by username', [p('usernameParam')]);
addPublicRoute('get', '/user/about', 'User', 'Get user info about a username', [p('usernameParam')]);
addPublicRoute('get', '/users/by-ids', 'User', 'Get users by IDs', [p('userIdsParam')]);
addPublicRoute('get', '/user/timeline', 'User', "Get a user's timeline", [p('userIdParam')]);
addPublicRoute('get', '/user/tweets', 'User', "Get a user's tweets", [p('userIdParam'), continuationCursor()]);
addPublicRoute('get', '/user/followers', 'User', 'Get user followers', [p('userIdParam')]);
addPublicRoute('get', '/user/verified-followers', 'User', 'Get verified followers', [p('userIdParam')]);
addPublicRoute('get', '/user/followers-ids', 'User', 'Get follower IDs', [
  p('userIdParam'),
  exampleParam('count', '20', false)
]);
addPublicRoute('get', '/user/following', 'User', 'Get following list', [p('userIdParam')]);
addPublicRoute('get', '/user/followings', 'User', 'Get followings list', [p('userIdParam')]);
addPublicRoute('get', '/user/following-ids', 'User', 'Get following IDs', [
  p('userIdParam'),
  { name: 'count', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 5000 } },
  continuationCursor()
]);
addPublicRoute('get', '/user/replies', 'User', 'Get user replies', [p('userIdParam'), continuationCursor()]);
addPublicRoute('get', '/user/replies-v2', 'User', 'Get user replies v2', [p('userIdParam')]);
addPublicRoute('get', '/user/media', 'User', 'Get user media', [
  p('userIdParam'),
  { ...exampleParam('count', '40', false), description: 'Maximum number of media posts to include. X may return fewer posts than requested.' }
]);
addPublicRoute('get', '/user/highlights', 'User', 'Get user highlights', [p('userIdParam')]);

addBatchRoute('/batch/follow-ids', 'Get up to 5,000 follower or following IDs',
  'Collects up to 5,000 unique IDs from verified follower or following timeline entries. Uses cursor pagination through the configured read provider; next_cursor preserves unused entries at the page boundary. RapidAPI Requests quota units equal actual upstream requests, including retries, with a minimum of one unit. Web pages are smaller than official API pages; 5,000 IDs can require over 100 upstream requests.',
  { user_id: '123456789', kind: 'followers', limit: 5000 },
  { user_id: { type: 'string' }, kind: { type: 'string', enum: ['followers', 'following'] }, limit: { type: 'integer', minimum: 1, maximum: 5000 }, cursor: { type: 'string' } },
  ['user_id', 'kind']);
addBatchRoute('/batch/users-by-ids', 'Look up up to 100 X accounts',
  'Returns verified public profile details for 1–100 distinct X IDs, in request order. Web reads resolve IDs to usernames and use a batch profile operation; both IDs and usernames are checked. Full profiles retrieved within the last ten minutes may be reused with retrieved_at timestamps. Missing identity or required full-profile fields produce an error. Quota usage equals actual upstream requests, with a minimum of one unit.',
  { user_ids: ['123456789', '987654321'] },
  { user_ids: { type: 'array', minItems: 1, maxItems: 100, uniqueItems: true, items: { type: 'string' } }, detail: { type: 'string', enum: ['full', 'basic'], default: 'full' } },
  ['user_ids']);
addBatchRoute('/batch/relationships', 'Check up to 100 account relationships',
  'Checks one source X account against 1–100 target IDs, returning explicit following and followed_by flags for every pair. Web reads support public source accounts and use one verified pair lookup per target, so 100 pairs use 100 Requests quota units. The optional official provider requires source-account authorization. Missing relationship data produces an error rather than a false no-relationship result.',
  { source_user_id: '123456789', target_user_ids: ['987654321'] },
  { source_user_id: { type: 'string' }, target_user_ids: { type: 'array', minItems: 1, maxItems: 100, uniqueItems: true, items: { type: 'string' } } },
  ['source_user_id', 'target_user_ids']);
addBatchRoute('/account/follow-action', 'Follow or unfollow an X account',
  'The connected X account follows or unfollows one target. Requires customer X authorization and remains subject to X permissions and follow limits.',
  { action: 'follow', target_user_id: '987654321' },
  { action: { type: 'string', enum: ['follow', 'unfollow'] }, target_user_id: { type: 'string' } },
  ['action', 'target_user_id']);

addPublicRoute('get', '/tweet/info', 'Tweet', 'Get tweet details', [exampleParam('tweet_id', DEMO.elonTweet)]);
addPublicRoute('get', '/post/details-v2', 'Tweet', 'Get tweet details v2', [exampleParam('tweet_id', DEMO.elonTweet)]);
addPublicRoute('get', '/posts/details-by-ids', 'Tweet', 'Get tweet details by IDs', [exampleParam('tweet_ids', DEMO.elonTweetIds)]);
addPublicRoute('get', '/posts/details-by-ids-v2', 'Tweet', 'Get tweet details by IDs v2', [exampleParam('tweet_ids', DEMO.elonTweetIds)]);
addPublicRoute('get', '/tweet/thread', 'Tweet', 'Get tweet thread', [exampleParam('tweet_id', DEMO.elonTweet), continuationCursor()]);
addPublicRoute('get', '/post/comments', 'Tweet', 'Get post comments', [exampleParam('tweet_id', DEMO.elonTweet), continuationCursor()]);
addPublicRoute('get', '/post/comments-v2', 'Tweet', 'Get post comments v2', [exampleParam('tweet_id', DEMO.elonTweet)]);
addPublicRoute('get', '/post/quotes', 'Tweet', 'Get post quotes', [exampleParam('tweet_id', DEMO.elonTweet)]);
addPublicRoute('get', '/tweet/retweets', 'Tweet', 'Get retweets', [exampleParam('tweet_id', DEMO.retweetersTweet)]);
addPublicRoute('get', '/post/retweets', 'Tweet', 'Get post retweets', [exampleParam('tweet_id', DEMO.retweetersTweet)]);
addPublicRoute('get', '/tweet/media', 'Tweet', 'Get Tweet Media', [exampleParam('tweet_id', DEMO.elonMediaTweet)]);
addPublicRoute('get', '/posts/media', 'Media', 'Get Post Media', [exampleParam('tweet_id', DEMO.elonMediaTweet)]);
addPublicRoute('get', '/media/download', 'Media', 'Redirect to an X media CDN download', [exampleParam('tweet_id', DEMO.elonMediaTweet)]);

addPublicRoute('get', '/search', 'Search', 'Search', [exampleParam('q', DEMO.elonSearch), continuationCursor(), {
  name: 'product', in: 'query', required: false, description: 'Search ordering or result type. Latest selects recent posts. Omit for Top.', schema: { type: 'string', enum: ['Top', 'Latest', 'People', 'Media'], default: 'Top' }
}]);
addPublicRoute('get', '/explore/search-twitter', 'Search', 'Search Twitter', [exampleParam('q', DEMO.elonSearch)]);
addPublicRoute('get', '/explore/search-twitter-v2', 'Search', 'Search Twitter v2', [exampleParam('q', DEMO.elonSearch)]);
addPublicRoute('get', '/explore/search-twitter-v3', 'Search', 'Search Twitter v3', [exampleParam('q', 'OpenAI')]);
addPublicRoute('get', '/explore/autocomplete', 'Search', 'Search autocomplete', [exampleParam('q', 'elon musk')]);
addPublicRoute('get', '/trends', 'Search', 'Get trends');
addPublicRoute('get', '/trends/by-location', 'Search', 'Get trends by location', [exampleParam('woeid', '1', false)]);
addPublicRoute('get', '/trends/locations', 'Search', 'Get trend locations');

addPublicRoute('get', '/community/explore', 'Community', 'Explore communities');
addPublicRoute('get', '/community/popular', 'Community', 'Popular communities');
addPublicRoute('get', '/community/posts', 'Community', 'Community posts', [p('communityIdParam')]);
addPublicRoute('get', '/community/timeline', 'Community', 'Community timeline', [p('communityIdParam')]);
addPublicRoute('get', '/community/tweets', 'Community', 'Community tweets', [p('communityIdParam')]);
addPublicRoute('get', '/community/search', 'Community', 'Search communities', [exampleParam('q', 'technology')]);
addPublicRoute('get', '/community/topics', 'Community', 'Community topics', [p('communityIdParam')]);
addPublicRoute('get', '/community/members', 'Community', 'Community members', [p('communityIdParam')]);
addPublicRoute('get', '/community/member', 'Community', 'Check community membership', [
  p('communityIdParam'), { name: 'username', in: 'query', required: true, schema: { type: 'string', pattern: '^[A-Za-z0-9_]{1,15}$' } }, continuationCursor()
]);
addPublicRoute('get', '/community/members-v2', 'Community', 'Community members v2', [p('communityIdParam')]);
addPublicRoute('get', '/community/moderators', 'Community', 'Community moderators', [p('communityIdParam')]);
addPublicRoute('get', '/community/about', 'Community', 'Get Community About', [p('communityIdParam')]);
addPublicRoute('get', '/community/details', 'Community', 'Get Community Details', [p('communityIdParam')]);

addPublicRoute('get', '/list/search', 'List', 'Search lists', [exampleParam('q', 'SpaceX')]);
addPublicRoute('get', '/list/details', 'List', 'Get list details', [p('listIdParam')]);
addPublicRoute('get', '/list/timeline', 'List', 'Get list timeline', [p('listIdParam')]);
addPublicRoute('get', '/list/members', 'List', 'Get list members', [p('listIdParam')]);
addPublicRoute('get', '/list/followers', 'List', 'Get list followers', [p('listIdParam')]);

addPublicRoute('get', '/explore/page', 'Explore', 'Explore page');
addPublicRoute('get', '/timeline/home', 'Explore', 'Home timeline');
addPublicRoute('get', '/timeline/pinned', 'Explore', 'Pinned timelines');
addPublicRoute('get', '/timeline/generic', 'Explore', 'Generic timeline', [p('timelineIdParam')]);

addPublicRoute('get', '/spaces/info', 'Misc', 'Get space info', [p('spaceIdParam')]);
addPublicRoute('get', '/spaces/live-video-status', 'Misc', 'Get Space Live Video Status', [p('videoIdParam')]);
addPublicRoute('get', '/live-video/status', 'Misc', 'Get live video status', [p('videoIdParam')]);
addPublicRoute('get', '/organization/affiliates', 'Misc', 'Get organization affiliates');
addPublicRoute('get', '/jobs/locations', 'Misc', 'Search job locations', [exampleParam('q', 'London')]);
addPublicRoute('get', '/jobs/search', 'Misc', 'Search jobs', [
  exampleParam('q', 'engineer'),
  exampleParam('location', 'remote', false)
]);
addPublicRoute('get', '/jobs/details', 'Misc', 'Get job details', [p('jobIdParam')]);

addPublicRoute('get', '/live/capabilities', 'Live', 'List endpoint data-plane strategies');
addPublicRoute('get', '/live/stream', 'Live', 'Subscribe to materialized live updates', [p('domainParam'), p('endpointParam')], {
  responses: {
    200: {
      description: 'Server-sent event stream',
      content: {
        'text/event-stream': {
          schema: { type: 'string' }
        }
      }
    },
    403: { $ref: '#/components/responses/genericResponse' }
  }
});

const outputPath = resolve(process.cwd(), 'openapi.json');
await writeFile(outputPath, `${JSON.stringify(spec, null, 2)}\n`, 'utf8');
console.log(outputPath);

const rapidApiSpec = structuredClone(spec);
// Keep the existing public listing identity when importing documentation into
// its current v1 version. OAS imports can update these top-level fields too.
rapidApiSpec.info = {
  title: 'twitter/x api',
  version: 'v1',
  description: 'Twitter / X API for tweet search, user profiles, timelines, followers, and post conversations - plus X Jobs, Communities, Live, and Trends by location that most Twitter APIs do not cover. Fast REST endpoints, JSON responses, free plan available.'
};
delete rapidApiSpec.security;
delete rapidApiSpec.components.securitySchemes;
rapidApiSpec.servers = [{
  url: process.env.RAPIDAPI_ORIGIN_URL || 'https://167-233-133-202.sslip.io',
  description: 'Provider origin configured in RapidAPI Studio'
}];

// Keep operational probes available at the origin without presenting them as
// customer products in the RapidAPI marketplace.
for (const path of ['/health', '/readiness', '/endpoint-readiness']) {
  delete rapidApiSpec.paths[path];
}
// Do not advertise operations that X currently blocks or has retired.
for (const path of [
  '/users/by-ids',
  '/community/topics',
  '/community/members',
  '/community/members-v2',
  '/community/moderators',
  '/timeline/pinned',
  '/timeline/generic',
  '/spaces/info',
  '/spaces/live-video-status',
  '/live-video/status',
  '/organization/affiliates',
  '/live/stream'
]) {
  delete rapidApiSpec.paths[path];
}

const rapidApiGroups = [
  { name: 'Batch Endpoint', match: (path) => path.startsWith('/batch/') || path === '/account/follow-action' },
  { name: 'User Endpoint', match: (path) => path.startsWith('/user') },
  { name: 'Media Endpoint', match: (path) => path.startsWith('/media') || path.endsWith('/media') },
  { name: 'Posts Endpoint', match: (path) => path.startsWith('/tweet') || path.startsWith('/post') },
  { name: 'Search Endpoint', match: (path) => path === '/search' || path.startsWith('/explore/search') || path === '/explore/autocomplete' },
  { name: 'Trends Endpoint', match: (path) => path.startsWith('/trends') },
  { name: 'Community Endpoint', match: (path) => path.startsWith('/community') },
  { name: 'Lists Endpoint', match: (path) => path.startsWith('/list') },
  { name: 'Explore Endpoint', match: (path) => path.startsWith('/explore') || path.startsWith('/timeline') },
  { name: 'Spaces Endpoint', match: (path) => path.startsWith('/spaces') || path.startsWith('/live-video') },
  { name: 'Organization Endpoint', match: (path) => path.startsWith('/organization') },
  { name: 'Jobs Endpoint', match: (path) => path.startsWith('/jobs') },
  { name: 'Live Endpoint', match: (path) => path.startsWith('/live') }
];

rapidApiSpec.tags = rapidApiGroups.map(({ name }) => ({ name }));
for (const [path, pathItem] of Object.entries(rapidApiSpec.paths)) {
  const group = rapidApiGroups.find(({ match }) => match(path));
  if (!group) continue;
  for (const operation of Object.values(pathItem)) {
    operation.tags = [group.name];
  }
}
const rapidApiOutputPath = resolve(process.cwd(), 'openapi.rapidapi.json');
await writeFile(rapidApiOutputPath, `${JSON.stringify(rapidApiSpec, null, 2)}\n`, 'utf8');
console.log(rapidApiOutputPath);

function p(name) {
  return { $ref: `#/components/parameters/${name}` };
}

function addBatchRoute(path, summary, description, bodyExample, properties, required) {
  spec.paths[path] = {
    post: {
      tags: ['Batch'],
      summary,
      description,
      operationId: path.replaceAll('/', '_').replace(/^_/, ''),
      requestBody: {
        required: true,
        content: { 'application/json': {
          schema: { type: 'object', required, properties, additionalProperties: false },
          example: bodyExample
        } }
      },
      responses: {
        200: { description: 'Verified X data or confirmed action. Response examples will be added after live validation.', content: { 'application/json': { schema: { type: 'object', additionalProperties: true } } } },
        400: { description: 'Invalid batch input or expired/mismatched continuation cursor.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        207: { description: 'One or more explicitly unavailable profiles (profile lookup only).', content: { 'application/json': { schema: { type: 'object', additionalProperties: true } } } },
        409: { description: 'Customer X account is not connected for this account-specific operation.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        429: { description: 'Batch capacity or X upstream rate limit reached.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        502: { description: 'Upstream response could not be verified.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        503: { description: 'X access is not configured or upstream is unavailable.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
        504: { description: 'X upstream timed out.', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } }
      }
    }
  };
}

function continuationCursor() {
  return { name: 'cursor', in: 'query', required: false,
    description: 'Opaque meta.next_cursor from the previous page. Keep the other query parameters the same.',
    schema: { type: 'string' } };
}

function exampleParam(name, example, required = true) {
  return {
    name,
    in: 'query',
    required,
    description: parameterDescription(name),
    example,
    schema: {
      type: 'string',
      default: example,
      example
    }
  };
}

function param(name) {
  const examples = {
    username: 'elonmusk',
    user_id: '44196397',
    user_ids: '44196397,783214',
    tweet_id: '2081803897883046220',
    tweet_ids: '2081803897883046220,2081973255296934043',
    q: 'from:elonmusk',
    community_id: '2039269294920618048',
    list_id: '2054218736182219171',
    timeline_id: 'home',
    space_id: '1YpKkkZeNQnKj',
    video_id: '28_2064094669299163136',
    job_id: '1899522870042382336',
    domain: 'search',
    endpoint: 'search'
  };
  const parameterName = name.replace(/Param$/, '').replace(/[A-Z]/g, (match) => `_${match.toLowerCase()}`).replace(/^_/, '');
  const example = examples[parameterName];
  return {
    name: parameterName,
    in: 'query',
    required: true,
    description: parameterDescription(parameterName),
    example,
    schema: {
      type: 'string',
      ...(example ? { default: example, example } : {})
    }
  };
}

function parameterDescription(name) {
  const descriptions = {
    username: 'Public X username, without the @ sign.',
    user_id: 'Numeric X account ID returned by a user lookup endpoint.',
    user_ids: 'Comma-separated numeric X account IDs.',
    tweet_id: 'Numeric ID of a public X post.',
    tweet_ids: 'Comma-separated numeric IDs of public X posts.',
    q: 'Search text or X search operators, such as from:sample_account.',
    community_id: 'Numeric ID of a public X community.',
    list_id: 'Numeric ID of a public X list.',
    timeline_id: 'ID of the requested timeline.',
    space_id: 'ID of a public X Space.',
    video_id: 'ID of a public X live video.',
    job_id: 'ID of an X Jobs listing.',
    woeid: 'Where On Earth ID for the trend location. Use /trends/locations to find one.',
    count: 'Maximum number of accounts to include in the result.',
    location: 'Optional location text used to narrow job search results.',
    domain: 'Data domain, such as search or user.',
    endpoint: 'Endpoint name within the selected domain.'
  };
  return descriptions[name] || 'Query value used to filter this endpoint.';
}

function addPublicRoute(method, path, tag, summary, parameters = [], extra = {}) {
  spec.paths[path] = {
    [method]: {
      tags: [tag],
      summary,
      description: operationDescription(path, summary),
      operationId: summary,
      parameters,
      security: extra.security || undefined,
      responses: extra.responses || { [path === '/media/download' ? 302 : 200]: successfulResponse(path, summary) }
    }
  };

  if (['/user/info', '/tweet/info'].includes(path)) {
    spec.paths[path][method].responses[404] = { description: 'X reported the requested resource as missing or unavailable.',
      content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } };
  }

  if (extra.security === undefined) delete spec.paths[path][method].security;
  if (path === '/community/member') {
    spec.paths[path][method].description = 'Checks whether the specified X user is a community member. A verified result returns data.member as true or false. If checking a large roster is incomplete, HTTP 202 returns data.member as null and meta.next_cursor; repeat the same request with cursor to continue.';
    spec.paths[path][method].responses[202] = { ...successfulResponse(path, summary), description: 'Membership check incomplete. Continue with meta.next_cursor; data.member is null until verified.' };
  }
}

function successfulResponse(path, summary) {
  if (path === '/community/member') {
    return { description: 'Verified membership result. HTTP 202 indicates an incomplete roster check and includes meta.next_cursor for continuation.',
      content: { 'application/json': { schema: { type: 'object', properties: {
        data: { type: 'object', properties: { member: { type: 'boolean', nullable: true }, user_id: { type: 'string' } } },
        meta: { type: 'object', properties: { next_cursor: { type: 'string' } } }
      } } } } };
  }
  if (path === '/media/download') {
    return {
      description: 'Redirects to the selected public X media file. Follow the Location header to download it.',
      headers: {
        Location: {
          description: 'HTTPS URL of the selected image or video on the X media CDN.',
          schema: { type: 'string', format: 'uri', example: 'https://pbs.twimg.com/media/example.jpg' }
        },
        'x-media-type': { description: 'Selected media type.', schema: { type: 'string', example: 'photo' } }
      }
    };
  }

  const example = responseExample(path);
  const paginated = ['/search', '/user/tweets', '/user/replies', '/post/comments', '/tweet/thread', '/user/following-ids'].includes(path);
  const schema = schemaFromExample(example);
  if (paginated && schema.properties?.meta?.properties) {
    schema.properties.meta.properties.next_cursor = { type: 'string', nullable: true,
      description: 'Pass this value as cursor to continue. Null indicates that the upstream page has no continuation.' };
  }
  return {
    description: `Illustrative ${summary.toLowerCase()} response. Values, array lengths, and optional fields vary by result.`,
    content: {
      'application/json': {
        schema: { ...schema, example },
        example
      }
    },
    headers: {
      'x-ratelimit-limit': { schema: { type: 'integer' }, description: 'Requests allowed in the current rate-limit window.' },
      'x-ratelimit-remaining': { schema: { type: 'integer' }, description: 'Requests remaining in the current rate-limit window.' },
      'x-ratelimit-reset': { schema: { type: 'string' }, description: 'Time at which the rate-limit window resets.' }
    }
  };
}

function schemaFromExample(value) {
  if (Array.isArray(value)) {
    return { type: 'array', items: value.length ? schemaFromExample(value[0]) : {} };
  }
  if (value === null) return { nullable: true };
  if (typeof value === 'object') {
    return {
      type: 'object',
      properties: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, schemaFromExample(item)])),
      additionalProperties: true
    };
  }
  if (typeof value === 'number') return { type: Number.isInteger(value) ? 'integer' : 'number' };
  return { type: typeof value };
}

function operationDescription(path, summary) {
  const descriptions = {
    '/user/info': 'Returns a normalized public profile for the supplied X username, including identity, bio, verification state, and public metrics.',
    '/user/by-username': 'Looks up a normalized public X profile by username. This is an alias of the profile lookup route for integrations that use this naming.',
    '/user/about': 'Returns the public profile details and account metadata for an X username.',
    '/user/timeline': 'Returns recent public timeline posts published by the supplied X user ID.',
    '/user/tweets': 'Returns recent public posts authored by the supplied X user ID, in normalized chronological timeline form.',
    '/user/followers': 'Returns public profile records for accounts following the supplied X user ID.',
    '/user/verified-followers': 'Returns public follower profiles that are verified for the supplied X user ID.',
    '/user/followers-ids': 'Returns follower account IDs for the supplied X user ID. Use count to limit the page size.',
    '/user/following': 'Returns public profile records for accounts followed by the supplied X user ID.',
    '/user/followings': 'Returns public profile records for accounts followed by the supplied X user ID. This route is retained for compatibility.',
    '/user/following-ids': 'Returns accounts followed by the supplied X user ID. With count or cursor, collects up to 5,000 IDs across upstream pages and returns meta.next_cursor. Billing units reflect upstream calls. Without either parameter, returns the legacy single page with profile summaries.',
    '/user/replies': 'Returns recent public posts and replies from the supplied X user ID.',
    '/user/replies-v2': 'Returns recent public posts and replies from the supplied X user ID using the v2 upstream operation.',
    '/user/media': 'Returns the latest accessible media posts for the supplied X user ID. This endpoint bypasses our response cache. Media may be provided as attachments or image-card metadata. Returns an explicit error when results cannot be verified or no accessible media is returned.',
    '/user/highlights': 'Returns public highlighted posts curated on the supplied X user profile when the feature is available.',
    '/tweet/info': 'Returns one normalized public post by its X post ID, including author, text, timestamps, metrics, media, and links.',
    '/post/details-v2': 'Returns one normalized public post by ID using the v2 details operation.',
    '/posts/details-by-ids': 'Returns normalized details for one or more comma-separated public X post IDs.',
    '/posts/details-by-ids-v2': 'Returns normalized details for one or more comma-separated public X post IDs using the v2 details operation.',
    '/tweet/thread': 'Returns the public conversation thread surrounding a supplied X post ID.',
    '/post/comments': 'Returns public replies to a supplied X post ID.',
    '/post/comments-v2': 'Returns public replies to a supplied X post ID using the v2 comments operation.',
    '/post/quotes': 'Returns public quote posts for a supplied X post ID.',
    '/tweet/retweets': 'Returns public accounts that reposted a supplied X post ID.',
    '/post/retweets': 'Returns public accounts that reposted a supplied X post ID.',
    '/tweet/media': 'Returns media metadata attached to a supplied public X post ID.',
    '/posts/media': 'Returns media metadata attached to a supplied public X post ID.',
    '/media/download': 'Returns a redirect to the selected public X media asset for the supplied post ID. Follow the Location header to download it.',
    '/search': 'Searches public X posts using X search syntax, such as keywords, usernames, hashtags, or operators.',
    '/explore/search-twitter': 'Searches public X posts with the standard search timeline operation.',
    '/explore/search-twitter-v2': 'Searches public X posts with the v2 search timeline operation.',
    '/explore/search-twitter-v3': 'Searches public X accounts by name or keyword using the People search tab. Use a name or topic rather than post-only operators.',
    '/explore/autocomplete': 'Returns public account, topic, and query suggestions matching the supplied text.',
    '/trends': 'Returns currently trending public topics from the default X trends location.',
    '/trends/by-location': 'Returns currently trending public topics for the supplied Yahoo Where On Earth ID (WOEID).',
    '/trends/locations': 'Returns available trend locations and their WOEIDs for use with the location-specific trends endpoint.',
    '/community/explore': 'Returns discoverable public X communities.',
    '/community/popular': 'Returns popular public X communities.',
    '/community/posts': 'Returns public posts published in the supplied X community ID.',
    '/community/timeline': 'Returns the public timeline for the supplied X community ID.',
    '/community/tweets': 'Returns public posts in the supplied X community ID.',
    '/community/search': 'Searches discoverable public X communities by name or topic.',
    '/community/about': 'Returns public metadata about the supplied X community ID.',
    '/community/details': 'Returns detailed public metadata and membership information for the supplied X community ID.',
    '/list/search': 'Searches public X lists by keyword.',
    '/list/details': 'Returns public metadata for the supplied X list ID.',
    '/list/timeline': 'Returns public posts from accounts included in the supplied X list ID.',
    '/list/members': 'Returns public profile records for members of the supplied X list ID.',
    '/list/followers': 'Returns public profile records for subscribers to the supplied X list ID.',
    '/explore/page': 'Returns public content featured on the X Explore page.',
    '/timeline/home': 'Returns the available public home-style timeline feed.',
    '/jobs/locations': 'Searches supported X Jobs locations by keyword.',
    '/jobs/search': 'Searches public X Jobs listings by keyword and optional location.',
    '/jobs/details': 'Returns public details for one X Jobs listing.',
    '/live/capabilities': 'Lists the live-data strategy and observed availability for each supported endpoint.'
  };
  return descriptions[path] || `Returns normalized public X data for ${summary.toLowerCase()}.`;
}

function responseExample(path) {
  // These are deliberately small illustrative payloads, using the response
  // shapes produced by the route handlers and normalizer. No live user's data
  // is embedded in the marketplace definition.
  const user = {
    id: '1234567890', username: 'sample_account', name: 'Sample Account',
    description: 'Example public profile', verified: false,
    metrics: { followers: 1250, following: 280, tweets: 340 }
  };
  const tweet = {
    id: '9876543210', text: 'Example public post.', author: user,
    created_at: '2026-09-14T10:30:00.000Z', conversation_id: '9876543210',
    metrics: { likes: 21, replies: 3, retweets: 5, quotes: 1, bookmarks: 2 },
    media: [], urls: [], hashtags: [], cashtags: [], mentions: []
  };
  const community = {
    id: '1122334455', name: 'Example Community',
    description: 'A public community', metrics: { members: 1200, tweets: 450 }, rules: []
  };
  const list = {
    id: '5566778899', name: 'Example List',
    description: 'A public list', private: false,
    metrics: { members: 42, subscribers: 85 }
  };
  const job = {
    id: '9988776655', title: 'Software Engineer',
    company: { name: 'Example Company' }, location: 'Remote',
    url: 'https://x.com/i/jobs/9988776655'
  };
  const source = 'x_graphql';
  let data;

  if (['/user/info', '/user/by-username', '/user/about'].includes(path)) {
    data = { user, source };
  } else if (['/user/followers-ids', '/user/following-ids'].includes(path)) {
    data = { ids: [user.id], users: [user], source };
  } else if (['/user/followers', '/user/verified-followers', '/user/following', '/user/followings'].includes(path)) {
    data = { users: [user], source };
  } else if (path.startsWith('/user/')) {
    data = { items: [tweet], source };
  } else if (['/tweet/info', '/post/details-v2'].includes(path)) {
    data = { tweet, source };
  } else if (path.startsWith('/posts/details-by-ids')) {
    data = { tweets: [tweet], source };
  } else if (['/tweet/thread', '/post/comments', '/post/comments-v2'].includes(path)) {
    data = { tweet, thread: [tweet], source };
  } else if (path === '/post/quotes') {
    data = { quotes: [tweet], source };
  } else if (path.includes('retweets')) {
    data = { users: [user], count: 1, source };
  } else if (['/tweet/media', '/posts/media'].includes(path)) {
    data = {
      tweet_id: tweet.id,
      media: [{ type: 'photo', url: 'https://pbs.twimg.com/media/example.jpg', index: 0,
        downloadable: true, download_url: `/media/download?tweet_id=${tweet.id}&media_index=0&quality=highest` }]
    };
  } else if (path === '/explore/autocomplete') {
    data = { items: [{ type: 'user', ...user }], source };
  } else if (path === '/trends/locations') {
    data = { locations: [{ id: '1', name: 'Worldwide', country: '' }], source };
  } else if (path.startsWith('/trends')) {
    data = { trends: [{ name: '#ExampleTopic', url: 'https://x.com/search?q=%23ExampleTopic', tweet_volume: 1250 }], source };
  } else if (path.startsWith('/community/')) {
    const communityItem = { type: 'community', ...community };
    const tweetItem = { type: 'tweet', ...tweet };
    data = ['/community/about', '/community/details'].includes(path)
      ? { items: [communityItem], communities: [community], community, source }
      : ['/community/explore', '/community/popular'].includes(path)
        ? { items: [communityItem], users: [user], communities: [community], source }
        : { items: [path === '/community/search' ? communityItem : tweetItem], users: [user], source };
  } else if (path === '/list/search') {
    data = { items: [{ type: 'list', ...list }], users: [user], lists: [list], source };
  } else if (path === '/list/details') {
    data = { items: [{ type: 'list', ...list }], users: [user], lists: [list], list, source };
  } else if (path.startsWith('/list/')) {
    data = { items: [{ type: 'tweet', ...tweet }], users: [user], source };
  } else if (path === '/jobs/locations') {
    data = { locations: [{ id: 'remote', name: 'Remote' }], jobs: [job], source };
  } else if (path === '/jobs/search') {
    data = { jobs: [job], source };
  } else if (path === '/jobs/details') {
    data = { job, source };
  } else if (path === '/live/capabilities') {
    return { endpoints: [{ domain: 'search', endpoint: 'search', mode: 'on_demand' }], source: { status: 'available' } };
  } else if (path.startsWith('/search') || path.startsWith('/explore/') || path.startsWith('/timeline/')) {
    data = path === '/explore/page' || path === '/timeline/home'
      ? { items: [{ type: 'tweet', ...tweet }], users: [user], source }
      : { items: [{ type: 'tweet', ...tweet }], source };
  } else {
    // The direct-origin spec also contains internal and currently unpublished
    // routes. They are removed from the RapidAPI import below.
    data = { status: 'available', source };
  }

  const count = ['items', 'users', 'tweets', 'thread', 'quotes', 'ids', 'jobs', 'locations', 'trends']
    .map((key) => data[key]).find(Array.isArray)?.length;
  return {
    data,
    meta: {
      cache: 'miss',
      ...(count === undefined ? {} : { result_count: count, empty: count === 0 })
    }
  };
}
