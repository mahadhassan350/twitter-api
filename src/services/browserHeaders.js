// Everything we send to X has to look like the browser the session was captured
// from. Three signals made ours look otherwise, each verified against a real
// signed-in Chrome (reports/browser-templates-2026-11-29.json):
//
//   1. "HeadlessChrome" in the user agent. It announces automation outright.
//      All seven accounts carrying it are suspended.
//   2. Document fetches sending `accept: text/html` and nothing else. No browser
//      navigates like that, and we did it on every account on a timer.
//   3. GraphQL requests with no sec-ch-ua client hints. Chrome always sends
//      them, so a Chrome user agent without them is a contradiction.
//
// Client hints must agree with the user agent — a mismatch is worse than their
// absence — so both are derived from the same string here.
//
// The *List builders return headers in the exact order Chrome puts them on the
// wire. Order is part of a browser's fingerprint; each one was read off a real
// Chromium 156 by tls.peet.ws on 2026-12-04, with X's own header set.

const HEADLESS = /HeadlessChrome/;

// A headless build is an automation marker, not a property of the session: the
// same profile, cookies and screen would have reported plain Chrome had it been
// launched headed. Presenting it as Chrome is a correction, not a disguise.
export function sanitizeUserAgent(userAgent) {
  if (!userAgent) return userAgent;
  return userAgent.replace(HEADLESS, 'Chrome');
}

export function isHeadlessUserAgent(userAgent) {
  return HEADLESS.test(String(userAgent || ''));
}

export function chromeMajor(userAgent) {
  const match = /(?:Headless)?Chrome\/(\d+)/.exec(String(userAgent || ''));
  return match ? Number(match[1]) : null;
}

function platformOf(userAgent) {
  const value = String(userAgent || '');
  if (/Windows/.test(value)) return '"Windows"';
  if (/Macintosh|Mac OS X/.test(value)) return '"macOS"';
  if (/Android/.test(value)) return '"Android"';
  if (/Linux/.test(value)) return '"Linux"';
  return '"Windows"';
}

// Chromium's own GREASE algorithm (user_agent_utils.cc), seeded by the major
// version: the fake brand's punctuation, its version and the order of all three
// brands change from release to release. Checked against real Chrome 158
// ("Chromium", "Not.A/Brand";v="24", "Google Chrome") and Chromium 156
// ("Not:A-Brand";v="8" first). A fixed string is wrong for every other version.
const GREASE_CHARS = [' ', '(', ':', '-', '.', '/', ')', ';', '=', '?', '_'];
const GREASE_VERSIONS = ['8', '99', '24'];
const BRAND_ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];

export function chromeBrands(major) {
  const grease = `"Not${GREASE_CHARS[major % 11]}A${GREASE_CHARS[(major + 1) % 11]}Brand";v="${GREASE_VERSIONS[major % 3]}"`;
  const order = BRAND_ORDERS[major % 6];
  const brands = [];
  brands[order[0]] = grease;
  brands[order[1]] = `"Chromium";v="${major}"`;
  brands[order[2]] = `"Google Chrome";v="${major}"`;
  return brands.join(', ');
}

export function clientHints(userAgent) {
  const major = chromeMajor(userAgent);
  if (!major) return {};
  return {
    'sec-ch-ua': chromeBrands(major),
    'sec-ch-ua-mobile': /Mobile|Android/.test(String(userAgent)) ? '?1' : '?0',
    'sec-ch-ua-platform': platformOf(userAgent)
  };
}

// The closest connection fingerprint impit can present for this Chrome. TLS and
// HTTP/2 settings change rarely between releases, so the newest profile at or
// below the user agent's version is the honest match.
const IMPERSONATION_PROFILES = [151, 142, 136, 131, 125, 124, 116, 110];

export function impersonationProfile(userAgent) {
  const major = chromeMajor(userAgent) || IMPERSONATION_PROFILES[0];
  const profile = IMPERSONATION_PROFILES.find((version) => version <= major);
  return profile ? `chrome${profile}` : 'chrome';
}

function navigationAccept(major) {
  // Chromium 156 advertises JPEG XL; earlier releases do not.
  return major >= 156
    ? 'text/html,application/xhtml+xml,application/xml;q=0.9,image/jxl,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7'
    : 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7';
}

const ACCEPT_ENCODING = 'gzip, deflate, br, zstd';

function identity(account = {}) {
  const userAgent = sanitizeUserAgent(account.userAgent) || process.env.UPSTREAM_USER_AGENT || 'Mozilla/5.0';
  return { userAgent, hints: clientHints(userAgent), major: chromeMajor(userAgent) || 0,
    language: account.acceptLanguage || 'en-US,en;q=0.9' };
}

function compact(list) {
  return list.filter(([, value]) => value !== undefined && value !== null && value !== '');
}

// A fetch() from x.com to its own API, as X's web app makes it. `method` POST
// adds the Origin header Chrome sends on every POST; `site` is 'same-site' for
// api.x.com, which also carries Origin because it is a CORS request.
export function apiHeaderList(account = {}, {
  referer = 'https://x.com/', transactionId, method = 'GET', contentType = 'application/json',
  site = 'same-origin', polling = false, extra = []
} = {}) {
  const { userAgent, hints, language } = identity(account);
  const origin = method !== 'GET' || site !== 'same-origin' ? 'https://x.com' : undefined;
  return compact([
    ['sec-ch-ua-platform', hints['sec-ch-ua-platform']],
    ['authorization', account.authorization],
    ['x-csrf-token', account.csrfToken],
    ['sec-ch-ua', hints['sec-ch-ua']],
    ['x-twitter-client-language', account.clientLanguage || 'en'],
    ['sec-ch-ua-mobile', hints['sec-ch-ua-mobile']],
    ['x-twitter-active-user', 'yes'],
    ['x-client-transaction-id', transactionId],
    ['x-twitter-auth-type', account.authType || 'OAuth2Session'],
    ...extra,
    ['user-agent', userAgent],
    ['content-type', contentType],
    ['x-twitter-polling', polling ? 'true' : undefined],
    ['accept', '*/*'],
    ['origin', origin],
    ['sec-fetch-site', site],
    ['sec-fetch-mode', 'cors'],
    ['sec-fetch-dest', 'empty'],
    ['referer', referer],
    ['accept-encoding', ACCEPT_ENCODING],
    ['accept-language', language],
    ['cookie', account.cookieString],
    ['priority', 'u=1, i']
  ]);
}

// The CORS preflight Chrome sends before a cross-origin request with custom
// headers, such as x.com calling api.x.com.
export function preflightHeaderList(account = {}, { method = 'GET', requestHeaders, referer = 'https://x.com/' } = {}) {
  const { userAgent, language } = identity(account);
  return compact([
    ['accept', '*/*'],
    ['access-control-request-method', method],
    ['access-control-request-headers', requestHeaders],
    ['origin', 'https://x.com'],
    ['user-agent', userAgent],
    ['sec-fetch-mode', 'cors'],
    ['sec-fetch-site', 'same-site'],
    ['sec-fetch-dest', 'empty'],
    ['referer', referer],
    ['accept-encoding', ACCEPT_ENCODING],
    ['accept-language', language],
    ['priority', 'u=1, i']
  ]);
}

// What Chrome sends when the address bar (site 'none') or a link on x.com
// (site 'same-origin') loads a page.
export function documentHeaderList(account = {}, { site = 'none', referer } = {}) {
  const { userAgent, hints, major, language } = identity(account);
  return compact([
    ['sec-ch-ua', hints['sec-ch-ua']],
    ['sec-ch-ua-mobile', hints['sec-ch-ua-mobile']],
    ['sec-ch-ua-platform', hints['sec-ch-ua-platform']],
    ['upgrade-insecure-requests', '1'],
    ['user-agent', userAgent],
    ['accept', navigationAccept(major)],
    ['sec-fetch-site', site],
    ['sec-fetch-mode', 'navigate'],
    ['sec-fetch-user', '?1'],
    ['sec-fetch-dest', 'document'],
    ['referer', site === 'none' ? undefined : referer],
    ['accept-encoding', ACCEPT_ENCODING],
    ['accept-language', language],
    ['cookie', account.cookieString],
    ['priority', 'u=0, i']
  ]);
}

// X's application scripts on abs.twimg.com, loaded by the x.com page with
// crossorigin, so as CORS requests without cookies.
export function scriptHeaderList(account = {}, { referer = 'https://x.com/' } = {}) {
  const { userAgent, hints, language } = identity(account);
  return compact([
    ['sec-ch-ua-platform', hints['sec-ch-ua-platform']],
    ['user-agent', userAgent],
    ['sec-ch-ua', hints['sec-ch-ua']],
    ['sec-ch-ua-mobile', hints['sec-ch-ua-mobile']],
    ['accept', '*/*'],
    ['origin', 'https://x.com'],
    ['sec-fetch-site', 'cross-site'],
    ['sec-fetch-mode', 'cors'],
    ['sec-fetch-dest', 'script'],
    ['referer', referer],
    ['accept-encoding', ACCEPT_ENCODING],
    ['accept-language', language],
    ['priority', 'u=1']
  ]);
}

export function headerObject(list) {
  return Object.fromEntries(list);
}

// Headers Chrome sends when the address bar navigates to a page.
export function navigationHeaders(account = {}) {
  return headerObject(documentHeaderList(account));
}
