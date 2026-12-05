export function buildProviderHeaders(tokenObj) {
  const headers = {
    accept: 'application/json',
    'content-type': 'application/json',
    'user-agent': process.env.UPSTREAM_USER_AGENT || 'social-data-api/0.1'
  };

  if (process.env.GRAPHQL_BEARER_TOKEN) {
    headers.authorization = `Bearer ${process.env.GRAPHQL_BEARER_TOKEN}`;
  }

  if (tokenObj?.token) {
    headers['x-guest-token'] = tokenObj.token;
  }

  return headers;
}
