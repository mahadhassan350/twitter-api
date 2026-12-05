import { createHash } from 'node:crypto';

const graphqlPath = /\/i\/api\/graphql\/([^/]+)\/([^/?]+)/;

export function parseCurlCaptures(text) {
  return text
    .split(/(?=curl 'https:\/\/x\.com\/i\/api\/graphql\/)/g)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map(parseCurlCapture)
    .filter(Boolean);
}

export function parseCurlCapture(chunk) {
  const urlMatch = chunk.match(/curl '([^']+)'/);
  if (!urlMatch) return null;

  const url = new URL(urlMatch[1]);
  const pathMatch = url.pathname.match(graphqlPath);
  if (!pathMatch) return null;

  const headers = {};
  for (const match of chunk.matchAll(/-H '([^:']+): ([^']*)'/g)) {
    headers[match[1].toLowerCase()] = match[2];
  }

  const cookieString = chunk.match(/-b '([^']*)'/)?.[1] || '';
  const cookies = parseCookieString(cookieString);

  return {
    queryId: pathMatch[1],
    operationName: decodeURIComponent(pathMatch[2]),
    url: url.toString(),
    variables: parseJsonParam(url, 'variables'),
    features: parseJsonParam(url, 'features'),
    fieldToggles: parseJsonParam(url, 'fieldToggles'),
    headers,
    cookieString,
    cookies,
    accountKey: accountKeyFromCookies(cookies)
  };
}

export function parseCookieString(cookieString) {
  const cookies = {};
  for (const part of cookieString.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (name) cookies[name] = value;
  }
  return cookies;
}

export function redactCapture(capture) {
  return {
    queryId: capture.queryId,
    operationName: capture.operationName,
    accountKey: capture.accountKey,
    variables: capture.variables,
    hasAuth: Boolean(capture.headers.authorization),
    hasCsrf: Boolean(capture.headers['x-csrf-token'] || capture.cookies.ct0),
    cookieNames: Object.keys(capture.cookies)
  };
}

function parseJsonParam(url, name) {
  const value = url.searchParams.get(name);
  if (!value) return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function accountKeyFromCookies(cookies) {
  const stablePart = cookies.twid || cookies.auth_token || cookies.guest_id || JSON.stringify(cookies);
  return createHash('sha256').update(stablePart).digest('hex').slice(0, 16);
}
