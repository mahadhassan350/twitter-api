export function noSearchResultsError(endpoint) {
  const error = new Error(endpoint === 'autocomplete'
    ? 'X search completed but returned no autocomplete suggestions for this query.'
    : 'X search completed but returned no matching results for this query.');
  error.statusCode = 404;
  error.code = 'no_search_results';
  return error;
}

export function inconclusiveSearchError() {
  const error = new Error('X returned an empty search response, but other attempts failed; the result could not be determined.');
  error.statusCode = 502;
  error.code = 'search_inconclusive';
  error.publicMessage = true;
  return error;
}

export function publicSearchError(cause = {}) {
  if (cause.code === 'no_search_results' || cause.publicMessage === true) return cause;

  const upstreamStatus = Number(cause.upstreamStatus);
  let statusCode = 502;
  let code = 'search_upstream_unavailable';
  let message = 'Search failed, but the upstream cause could not be classified.';

  if (cause.code === 'upstream_invalid_search_response' || cause instanceof SyntaxError) {
    code = 'upstream_invalid_search_response';
    message = 'X returned a malformed or undecodable search response.';
  } else if (cause.code === 'upstream_graphql_error') {
    code = 'upstream_graphql_error';
    message = 'X returned an error inside its search response; no results were delivered.';
  } else if (['UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_CONNECT_TIMEOUT', 'ETIMEDOUT'].includes(cause.code)) {
    statusCode = 504;
    code = 'upstream_timeout';
    message = 'X did not respond before the upstream timeout.';
  } else if (upstreamStatus === 429) {
    statusCode = 503;
    code = 'upstream_rate_limited';
    message = 'X rate-limited the search request. Retry after its rate limit resets.';
  } else if ([401, 403].includes(upstreamStatus)) {
    statusCode = 503;
    code = 'upstream_auth_rejected';
    message = `X denied the upstream search request (HTTP ${upstreamStatus}).`;
  } else if (upstreamStatus === 404) {
    code = 'upstream_search_operation_not_found';
    message = 'X rejected the search operation (upstream HTTP 404).';
  } else if (upstreamStatus >= 400 && upstreamStatus < 500) {
    code = 'upstream_rejected_request';
    message = `X rejected the search request (upstream HTTP ${upstreamStatus}).`;
  } else if (upstreamStatus >= 500) {
    code = 'upstream_http_error';
    message = `X returned upstream HTTP ${upstreamStatus}.`;
  } else if (['ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_SOCKET'].includes(cause.code)) {
    code = 'upstream_network_error';
    message = 'The connection to X failed before search completed.';
  } else if (cause.code === 'transaction_header_unavailable') {
    statusCode = 503;
    code = 'search_transaction_unavailable';
    message = 'A required X search transaction header could not be generated.';
  } else if (['account_pool_empty', 'account_pool_exhausted', 'account_pool_queue_full'].includes(cause.code)) {
    statusCode = 503;
    code = 'search_account_unavailable';
    message = 'No upstream search account was available to complete this request.';
  }

  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  error.publicMessage = true;
  if (Number.isInteger(upstreamStatus) && upstreamStatus >= 400 && upstreamStatus <= 599) {
    error.upstreamStatus = upstreamStatus;
  }
  if (cause.rateLimitResetAt) {
    error.retryAt = new Date(cause.rateLimitResetAt).toISOString();
  }
  if (cause.upstreamErrorCode) {
    error.upstreamErrorCode = cause.upstreamErrorCode;
  }
  return error;
}
