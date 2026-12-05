import assert from 'node:assert/strict';
import test from 'node:test';

import {
  inconclusiveSearchError,
  noSearchResultsError,
  publicSearchError
} from '../src/services/searchErrors.js';

test('a completed search with no matches has an explicit non-200 result', () => {
  const error = noSearchResultsError('search');
  assert.equal(error.statusCode, 404);
  assert.equal(error.code, 'no_search_results');
  assert.match(error.message, /no matching results/);
  assert.equal(publicSearchError(error), error);
});

test('search errors retain the upstream cause without exposing upstream bodies', () => {
  const rejected = publicSearchError({ upstreamStatus: 404, statusCode: 404, body: 'private response' });
  assert.equal(rejected.statusCode, 502);
  assert.equal(rejected.code, 'upstream_search_operation_not_found');
  assert.equal(rejected.upstreamStatus, 404);
  assert.doesNotMatch(rejected.message, /private response/);

  const rateLimited = publicSearchError({ upstreamStatus: 429, rateLimitResetAt: 1792173600000 });
  assert.equal(rateLimited.statusCode, 503);
  assert.equal(rateLimited.code, 'upstream_rate_limited');
  assert.ok(rateLimited.retryAt);

  const timeout = publicSearchError({ code: 'UND_ERR_HEADERS_TIMEOUT' });
  assert.equal(timeout.statusCode, 504);
  assert.equal(timeout.code, 'upstream_timeout');

  const malformed = publicSearchError(new SyntaxError('unexpected private body'));
  assert.equal(malformed.statusCode, 502);
  assert.equal(malformed.code, 'upstream_invalid_search_response');
  assert.doesNotMatch(malformed.message, /private body/);

  const graphql = publicSearchError({ code: 'upstream_graphql_error', upstreamErrorCode: '88' });
  assert.equal(graphql.code, 'upstream_graphql_error');
  assert.equal(graphql.upstreamErrorCode, '88');

  assert.equal(inconclusiveSearchError().code, 'search_inconclusive');
});
