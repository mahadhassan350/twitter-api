// Test egress paths with one real session before buying a pool of them.
// For each path it reports the public address the request leaves from, whether
// X's edge serves or challenges it, and whether an authenticated read works.
//
// One path:
//   ACCOUNT_STORE_PATH=... EGRESS_PROXY_URL=http://user:pass@host:port \
//     node scripts/probeEgressPath.js
//
// Several vendors at once, without putting credentials in your shell history -
// one proxy URL per line, blank lines and # comments ignored:
//   ACCOUNT_STORE_PATH=... EGRESS_PROXY_FILE=./proxies.local.txt \
//     node scripts/probeEgressPath.js
//
// With neither, it measures the current direct path as a baseline. EGRESS_IPV4
// binds a local source address instead. ACCOUNT_INDEX picks the session
// (default 1). No secret is ever printed: proxy URLs appear as host:port only.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { request } from 'undici';

const { accountDispatcher } = await import(pathToFileURL(resolve('src/services/accountEgress.js')).href);
const { loadStoredOperations } = await import(pathToFileURL(resolve('src/services/operationStore.js')).href);

const storePath = process.env.ACCOUNT_STORE_PATH;
if (!storePath) throw new Error('Set ACCOUNT_STORE_PATH to a store holding at least one session.');
const index = Math.max(1, Number(process.env.ACCOUNT_INDEX || 1)) - 1;
const accounts = JSON.parse(await readFile(resolve(storePath), 'utf8')).accounts || [];
const account = accounts[index];
if (!account) throw new Error(`No account at index ${index + 1}.`);
const timeout = Number(process.env.EGRESS_PROBE_TIMEOUT_MS || 20000);

async function proxyUrls() {
  if (process.env.EGRESS_PROXY_FILE) {
    const contents = await readFile(resolve(process.env.EGRESS_PROXY_FILE), 'utf8');
    return contents.split(/\r?\n/).map(line => line.trim())
      .filter(line => line && !line.startsWith('#'));
  }
  return process.env.EGRESS_PROXY_URL ? [process.env.EGRESS_PROXY_URL] : [];
}

function endpointOf(proxyUrl) {
  try {
    const parsed = new URL(proxyUrl);
    return `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ''}`;
  } catch {
    return 'invalid_proxy_url';
  }
}

async function get(url, headers, dispatcher) {
  const startedAt = Date.now();
  const response = await request(url, {
    method: 'GET', headers, dispatcher, maxRedirections: 0,
    headersTimeout: timeout, bodyTimeout: timeout
  });
  return { status: response.statusCode, body: await response.body.text(), ms: Date.now() - startedAt };
}

const operation = (await loadStoredOperations()).find(item => item.operationName === 'UserByScreenName');

async function probe(proxyUrl) {
  const egress = {
    ...account,
    egressProxyUrl: proxyUrl || undefined,
    egressIpv4: proxyUrl ? undefined : (process.env.EGRESS_IPV4 || undefined),
    egressRoute: undefined
  };
  const dispatcher = accountDispatcher(egress);
  const report = {
    path: proxyUrl ? 'proxy' : process.env.EGRESS_IPV4 ? 'bound_address' : 'direct',
    proxyEndpoint: proxyUrl ? endpointOf(proxyUrl) : null,
    boundAddress: proxyUrl ? null : (process.env.EGRESS_IPV4 || null),
    accountKey: account.accountKey ?? null
  };

  // 1. Which public address does this path actually leave from?
  try {
    const trace = await get('https://www.cloudflare.com/cdn-cgi/trace', { accept: 'text/plain' }, dispatcher);
    const fields = Object.fromEntries(trace.body.split('\n').filter(Boolean)
      .map(line => line.split('=')).filter(pair => pair.length === 2));
    report.exit = { ip: fields.ip ?? null, location: fields.loc ?? null, latencyMs: trace.ms };
  } catch (error) {
    report.exit = { error: error.code || error.cause?.code || error.name };
  }

  // 2. Does X's edge serve this address, or challenge it?
  try {
    const shell = await get('https://x.com/home', {
      accept: 'text/html', cookie: account.cookieString,
      'user-agent': account.userAgent || 'Mozilla/5.0',
      'accept-language': account.acceptLanguage || 'en-US,en;q=0.9'
    }, dispatcher);
    report.webShell = {
      status: shell.status,
      latencyMs: shell.ms,
      challenged: /Attention Required|challenge-platform|captcha|arkose/i.test(shell.body.slice(0, 4000)),
      bundleFound: /responsive-web\/client-web\/main\./.test(shell.body)
    };
  } catch (error) {
    report.webShell = { error: error.code || error.cause?.code || error.name };
  }

  // 3. Does an authenticated read still work from this address?
  try {
    if (!operation?.queryId) throw new Error('UserByScreenName is not in the operation store.');
    const url = new URL(`https://x.com/i/api/graphql/${operation.queryId}/UserByScreenName`);
    const variables = { ...operation.variables, screen_name: 'NASA' };
    delete variables.cursor;
    url.searchParams.set('variables', JSON.stringify(variables));
    if (operation.features) url.searchParams.set('features', JSON.stringify(operation.features));
    if (operation.fieldToggles) url.searchParams.set('fieldToggles', JSON.stringify(operation.fieldToggles));
    const read = await get(url, {
      authorization: account.authorization, cookie: account.cookieString,
      'x-csrf-token': account.csrfToken, 'user-agent': account.userAgent || 'Mozilla/5.0',
      'x-twitter-active-user': 'yes', 'x-twitter-auth-type': account.authType || 'OAuth2Session',
      'x-twitter-client-language': account.clientLanguage || 'en', referer: 'https://x.com/NASA'
    }, dispatcher);
    let payload = {};
    try { payload = JSON.parse(read.body); } catch { payload = {}; }
    report.authenticatedRead = {
      status: read.status,
      latencyMs: read.ms,
      resolvedNasa: payload.data?.user?.result?.legacy?.screen_name?.toLowerCase() === 'nasa'
        || payload.data?.user?.result?.core?.screen_name?.toLowerCase() === 'nasa',
      errors: (payload.errors || []).map(error => ({ code: error.code ?? null, message: String(error.message || '').slice(0, 120) })),
      challenged: /Attention Required|cloudflare/i.test(read.body.slice(0, 300))
    };
  } catch (error) {
    report.authenticatedRead = { error: error.message?.slice(0, 160) || error.name };
  }

  report.verdict = report.authenticatedRead?.resolvedNasa && !report.webShell?.challenged
    ? 'usable'
    : report.authenticatedRead?.challenged || report.webShell?.challenged
      ? 'blocked_at_edge'
      : 'inconclusive';
  return report;
}

const paths = await proxyUrls();
const results = [];
for (const proxyUrl of (paths.length ? paths : [null])) {
  const report = await probe(proxyUrl);
  results.push(report);
  console.log(JSON.stringify(report));
}
if (results.length > 1) {
  console.log(JSON.stringify({
    type: 'summary',
    checkedAt: new Date().toISOString(),
    usable: results.filter(item => item.verdict === 'usable').map(item => item.proxyEndpoint),
    blocked: results.filter(item => item.verdict === 'blocked_at_edge').map(item => item.proxyEndpoint),
    inconclusive: results.filter(item => item.verdict === 'inconclusive').map(item => item.proxyEndpoint),
    medianAuthLatencyMs: (() => {
      const values = results.map(item => item.authenticatedRead?.latencyMs).filter(Number.isFinite).sort((a, b) => a - b);
      return values.length ? values[Math.floor(values.length / 2)] : null;
    })()
  }));
}
