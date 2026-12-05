// Every request that carries an account's session goes through here, so that
// it reaches X the way that account's Chrome would send it.
//
// Node's HTTP client announced itself on every request: HTTP/1.1 and a TLS
// handshake (JA4 t13d5212h1_…) that no browser produces. impit performs Chrome's
// handshake and HTTP/2 settings (JA4 t13d1516h2_8daaf6152771_…, the same family
// real Chrome sends) and keeps the header order we give it. Each account gets
// its own client, so it has its own connection pool and keep-alive, like its
// own browser would — and leaves through its own proxy or address.
//
// X_BROWSER_CLIENT=undici restores the old transport. The test suite uses it to
// intercept requests; in production it is an emergency switch only.
import { Impit } from 'impit';
import { request } from 'undici';
import { accountDispatcher, localAddressFor } from './accountEgress.js';
import { absorbSetCookies } from './accountCookies.js';
import { impersonationProfile } from './browserHeaders.js';

// impit adds these itself unless told otherwise. A header we did not list must
// not appear: upgrade-insecure-requests on a fetch() is a navigation marker.
const IMPIT_DEFAULT_HEADERS = ['user-agent', 'accept', 'sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform',
  'upgrade-insecure-requests', 'sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-user', 'sec-fetch-dest',
  'accept-encoding', 'accept-language', 'priority'];

const clients = new Map();
const stats = { requests: 0, failures: 0, transport: null };

function transport() {
  return process.env.X_BROWSER_CLIENT === 'undici' ? 'undici' : 'impit';
}

function clientFor(account) {
  const profile = impersonationProfile(account?.userAgent);
  const proxyUrl = account?.egressProxyUrl || undefined;
  const localAddress = proxyUrl ? undefined : localAddressFor(account);
  const signature = JSON.stringify([profile, proxyUrl || null, localAddress || null]);
  const id = account?.accountKey || 'anonymous';
  const cached = clients.get(id);
  if (cached?.signature === signature) return cached.client;
  const client = new Impit({ browser: profile, proxyUrl, localAddress, followRedirects: false });
  clients.set(id, { signature, client, profile });
  return client;
}

function withoutCredentials(message) {
  return String(message || '').replace(/\/\/[^/@\s]+@/g, '//***@');
}

function transportError(cause) {
  const error = new Error(`X connection failed: ${withoutCredentials(cause?.message).split('\n')[0]}`);
  // The retry logic upstream classifies by these undici codes.
  error.code = /Timeout/.test(cause?.name || '') ? 'UND_ERR_HEADERS_TIMEOUT' : 'ECONNRESET';
  error.transportError = cause?.name || 'Error';
  return error;
}

async function viaImpit(account, url, { method, headers, body, timeoutMs }) {
  const list = headers.map(([name, value]) => [name.toLowerCase(), value]);
  const present = new Set(list.map(([name]) => name));
  for (const name of IMPIT_DEFAULT_HEADERS) if (!present.has(name)) list.push([name, '']);
  let response;
  let text;
  try {
    response = await clientFor(account).fetch(url, { method, headers: list, body, timeout: timeoutMs });
    text = await response.text();
  } catch (cause) {
    throw transportError(cause);
  }
  const responseHeaders = {};
  for (const [name, value] of response.headers) responseHeaders[name.toLowerCase()] = value;
  return {
    statusCode: response.status,
    headers: responseHeaders,
    setCookies: response.headers.getSetCookie?.() || [],
    body: text
  };
}

async function viaUndici(account, url, { method, headers, body, timeoutMs }) {
  // undici's request() does not decompress, so it must not ask for compression.
  const object = Object.fromEntries(headers.filter(([name]) => name.toLowerCase() !== 'accept-encoding'));
  const response = await request(url, { method, headers: object, body, dispatcher: accountDispatcher(account),
    headersTimeout: timeoutMs, bodyTimeout: timeoutMs });
  const text = await response.body.text();
  const setCookie = response.headers['set-cookie'];
  return {
    statusCode: response.statusCode,
    headers: response.headers,
    setCookies: Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [],
    body: text
  };
}

// headers is an ordered [name, value] list, in the order Chrome would send it.
export async function browserRequest(account, url, { method = 'GET', headers = [], body, timeoutMs } = {}) {
  const timeout = timeoutMs || Number(process.env.UPSTREAM_TIMEOUT_SECONDS || 12) * 1000;
  const target = String(url);
  stats.requests += 1;
  stats.transport = transport();
  try {
    const result = stats.transport === 'undici'
      ? await viaUndici(account, target, { method, headers, body, timeoutMs: timeout })
      : await viaImpit(account, target, { method, headers, body, timeoutMs: timeout });
    absorbSetCookies(account, result.setCookies, target);
    return result;
  } catch (error) {
    stats.failures += 1;
    throw error;
  }
}

export function browserClientStats() {
  const profiles = {};
  for (const { profile } of clients.values()) profiles[profile] = (profiles[profile] || 0) + 1;
  return { transport: transport(), clients: clients.size, profiles, requests: stats.requests, failures: stats.failures };
}

export function resetBrowserClientsForTests() {
  clients.clear();
  Object.assign(stats, { requests: 0, failures: 0, transport: null });
}
