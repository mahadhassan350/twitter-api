import { request } from 'undici';

import { buildProviderHeaders } from '../utils/headers.js';
import { getToken, markFailure, markSuccess, refillTokensIfNeeded } from './tokenPool.js';
import { recordRawUpstreamResponse } from './upstreamTransferMetrics.js';
import { fetchXGraphQL } from './xGraphqlProvider.js';

const operationMap = {
  'user:info': 'UserInfo',
  'user:timeline': 'UserTimeline',
  'tweet:info': 'TweetInfo',
  'tweet:thread': 'TweetThread',
  'search:search': 'Search'
};

export async function fetchDomain(domain, endpoint, params) {
  const provider = process.env.UPSTREAM_PROVIDER || 'demo';

  if (provider === 'demo') {
    return demoPayload(domain, endpoint, params);
  }

  if (provider === 'x_graphql') {
    return fetchXGraphQL(domain, endpoint, params);
  }

  await refillTokensIfNeeded();
  return fetchGraphQLWithRetry(domain, endpoint, params);
}

async function fetchGraphQLWithRetry(domain, endpoint, params) {
  let lastError;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const tokenObj = getToken();
    try {
      const data = await graphqlCall(tokenObj, domain, endpoint, params);
      markSuccess(tokenObj);
      return normalizeProviderData(domain, endpoint, params, data);
    } catch (error) {
      lastError = error;
      if ([401, 403, 429].includes(error.statusCode)) {
        markFailure(tokenObj);
        await refillTokensIfNeeded();
        continue;
      }
      markFailure(tokenObj);
      throw error;
    }
  }

  throw lastError;
}

async function graphqlCall(tokenObj, domain, endpoint, params) {
  const url = process.env.GRAPHQL_BASE_URL;
  if (!url) {
    throw new Error('GRAPHQL_BASE_URL is required when UPSTREAM_PROVIDER=graphql');
  }

  const operationName = operationMap[`${domain}:${endpoint}`] || `${domain}_${endpoint}`.replaceAll('-', '_');
  const response = await request(url, {
    method: 'POST',
    headers: buildProviderHeaders(tokenObj),
    body: JSON.stringify({
      operationName,
      variables: params,
      query: `query ${operationName}($input: JSON) { ${operationName}(input: $input) }`
    })
  });

  const body = await response.body.text();
  recordRawUpstreamResponse({
    provider: 'graphql',
    domain,
    endpoint,
    status: response.statusCode,
    body
  });
  if (response.statusCode >= 400) {
    const error = new Error(`Upstream failed with HTTP ${response.statusCode}`);
    error.statusCode = response.statusCode;
    error.body = body;
    throw error;
  }

  return JSON.parse(body);
}

function normalizeProviderData(domain, endpoint, params, data) {
  if (data?.normalized) return data.normalized;

  return {
    domain,
    endpoint,
    params,
    provider: data?.data || data
  };
}

function demoPayload(domain, endpoint, params) {
  if (domain === 'user') {
    return {
      user: {
        id: params.user_id || `user_${params.username || 'demo'}`,
        username: params.username || 'demo_user',
        name: params.username || 'Demo User',
        followers_count: 12840,
        following_count: 420
      },
      items: endpoint === 'timeline' ? demoTweets(params.user_id || 'demo_user') : []
    };
  }

  if (domain === 'tweet') {
    return {
      tweet: {
        id: params.tweet_id,
        author_id: params.user_id || 'user_demo',
        text: `Demo tweet ${params.tweet_id}`,
        metrics: { likes: 142, retweets: 31, replies: 12 }
      }
    };
  }

  if (domain === 'search') {
    return {
      items: [
        { id: 'result_1', type: 'post', title: `Top result for ${params.q}` },
        { id: 'result_2', type: 'user', title: `Account related to ${params.q}` }
      ]
    };
  }

  return { domain, endpoint, params, demo: true };
}

function demoTweets(userId) {
  return [
    { id: 'tweet_demo_1', author_id: userId, text: 'Demo timeline post', metrics: { likes: 42 } },
    { id: 'tweet_demo_2', author_id: userId, text: 'Second demo timeline post', metrics: { likes: 18 } }
  ];
}
