// Our requests must reach X the way each account's own Chrome would send them:
// its connection, header order, cookies and page. The expected values below
// were read off a real Chromium 156 and a real Chrome 158 capture.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer, request as httpRequest } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';
import {
  apiHeaderList, chromeBrands, documentHeaderList, impersonationProfile
} from '../src/services/browserHeaders.js';
import {
  absorbSetCookies, applyStoredCookies, flushCookieStore, parseCookieString, resetAccountCookiesForTests
} from '../src/services/accountCookies.js';
import { browserRequest, resetBrowserClientsForTests } from '../src/services/browserClient.js';
import { pageFor, resetBrowserSessionsForTests, typeaheadBeforeSearch } from '../src/services/accountBrowserSession.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
const account = (overrides = {}) => ({
  accountKey: 'parity-account',
  authorization: 'Bearer fixture',
  csrfToken: 'csrf-1',
  cookieString: 'auth_token=token-1; ct0=csrf-1; twid=u%3D1',
  userAgent: UA,
  acceptLanguage: 'en-US,en;q=0.9',
  clientLanguage: 'en',
  ...overrides
});

async function withEnv(settings, run) {
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  Object.assign(process.env, settings);
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('client hint brands follow Chromium\'s per-version algorithm', () => {
  assert.equal(chromeBrands(158), '"Chromium";v="158", "Not.A/Brand";v="24", "Google Chrome";v="158"');
  assert.match(chromeBrands(156), /^"Not:A-Brand";v="8", "Chromium";v="156"/);
});

test('API requests carry X\'s headers in the order Chrome sends them', () => {
  const names = apiHeaderList(account(), { transactionId: 't', referer: 'https://x.com/search?q=a' }).map(([name]) => name);
  assert.deepEqual(names, ['sec-ch-ua-platform', 'authorization', 'x-csrf-token', 'sec-ch-ua', 'x-twitter-client-language',
    'sec-ch-ua-mobile', 'x-twitter-active-user', 'x-client-transaction-id', 'x-twitter-auth-type', 'user-agent',
    'content-type', 'accept', 'sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest', 'referer', 'accept-encoding',
    'accept-language', 'cookie', 'priority']);
  const post = apiHeaderList(account(), { method: 'POST', polling: true }).map(([name]) => name);
  assert.ok(post.indexOf('origin') === post.indexOf('accept') + 1, 'a POST carries Origin right after accept');
  assert.ok(post.indexOf('x-twitter-polling') === post.indexOf('content-type') + 1);
});

test('page loads look like an address-bar navigation', () => {
  const headers = Object.fromEntries(documentHeaderList(account()));
  assert.equal(headers['sec-fetch-mode'], 'navigate');
  assert.equal(headers['sec-fetch-site'], 'none');
  assert.equal(headers['upgrade-insecure-requests'], '1');
  assert.equal(headers.referer, undefined, 'a typed URL has no referer');
  assert.match(headers.accept, /image\/jxl/, 'Chrome 156 and later advertise JPEG XL');
});

test('the connection fingerprint is the closest Chrome profile at or below the user agent', () => {
  assert.equal(impersonationProfile(UA), 'chrome151');
  assert.equal(impersonationProfile(UA.replace('158', '149')), 'chrome142');
  assert.equal(impersonationProfile(UA.replace('158', '138')), 'chrome136');
});

test('cookies X sets are kept, rotated ct0 becomes the CSRF token, cleared ones go', () => {
  resetAccountCookiesForTests();
  const target = account({ cookieString: 'auth_token=token-1; ct0=csrf-1; __cf_bm=old; gt=1' });
  const changed = withEnv({ X_COOKIE_PERSIST_ENABLED: 'false' }, () => absorbSetCookies(target, [
    'ct0=csrf-2; Max-Age=21600; Expires=Wed, 01 Jan 2031 00:00:00 GMT; Path=/; Domain=.x.com; Secure; SameSite=Lax',
    '__cf_bm=new; path=/; expires=Wed, 01 Jan 2031 00:00:00 GMT; domain=.x.com; HttpOnly; Secure',
    'gt=; Max-Age=0; Domain=.x.com',
    'lang=en; Path=/'
  ], 'https://x.com/i/api/graphql/q/SearchTimeline'));
  return changed.then((value) => {
    assert.equal(value, true);
    const cookies = parseCookieString(target.cookieString);
    assert.equal(cookies.get('ct0'), 'csrf-2');
    assert.equal(target.csrfToken, 'csrf-2', 'the header must match the rotated cookie');
    assert.equal(cookies.get('__cf_bm'), 'new');
    assert.equal(cookies.has('gt'), false);
    assert.equal(cookies.get('lang'), 'en');
    assert.equal(cookies.get('auth_token'), 'token-1');
  });
});

test('cookies from other sites never enter the x.com jar, and a cleared auth_token is flagged, not lost', () => {
  resetAccountCookiesForTests();
  return withEnv({ X_COOKIE_PERSIST_ENABLED: 'false' }, () => {
    const target = account();
    assert.equal(absorbSetCookies(target, ['tracker=1'], 'https://abs.twimg.com/main.js'), false);
    assert.equal(absorbSetCookies(target, ['ct0=evil; Domain=example.com'], 'https://x.com/home'), false);
    absorbSetCookies(target, ['auth_token=; Max-Age=0; Domain=.x.com'], 'https://x.com/home');
    assert.equal(parseCookieString(target.cookieString).get('auth_token'), 'token-1');
    assert.ok(target.sessionRevokedAt);
  });
});

test('learned cookies are shared between processes, but never applied to a new sign-in', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cookie-store-'));
  try {
    await withEnv({ X_COOKIE_PERSIST_ENABLED: 'true', ACCOUNT_STORE_PATH: join(directory, 'accounts.json'),
      X_COOKIE_SAVE_DELAY_MS: '600000' }, async () => {
      resetAccountCookiesForTests();
      const learner = account();
      absorbSetCookies(learner, ['ct0=csrf-9; Domain=.x.com'], 'https://x.com/home');
      await flushCookieStore();

      const otherProcess = account();
      assert.equal(await applyStoredCookies([otherProcess]), 1);
      assert.equal(otherProcess.csrfToken, 'csrf-9');

      const reSignedIn = account({ cookieString: 'auth_token=token-2; ct0=fresh' });
      assert.equal(await applyStoredCookies([reSignedIn]), 0, 'a fresh session keeps its own cookies');
      assert.equal(parseCookieString(reSignedIn.cookieString).get('ct0'), 'fresh');
      resetAccountCookiesForTests();
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('each account loads its own x.com page with its own cookies', async () => {
  await withEnv({ X_BROWSER_CLIENT: 'undici', X_BROWSER_BACKGROUND_ENABLED: 'false', X_COOKIE_PERSIST_ENABLED: 'false' }, async () => {
    resetBrowserSessionsForTests();
    const original = getGlobalDispatcher();
    const agent = new MockAgent();
    agent.disableNetConnect();
    setGlobalDispatcher(agent);
    const seen = [];
    agent.get('https://x.com').intercept({ method: 'GET', path: '/home' }).reply((options) => {
      seen.push({ cookie: options.headers.cookie, mode: options.headers['sec-fetch-mode'] });
      return { statusCode: 200, data: '<html></html>', responseOptions: { headers: { 'set-cookie': 'lang=en; Domain=.x.com' } } };
    }).times(2);
    try {
      const first = account({ accountKey: 'a1', cookieString: 'auth_token=one; ct0=c1' });
      const second = account({ accountKey: 'a2', cookieString: 'auth_token=two; ct0=c2' });
      const [pageOne, pageTwo] = await Promise.all([pageFor(first), pageFor(second)]);
      assert.notEqual(pageOne, pageTwo);
      assert.deepEqual(seen.map((item) => item.cookie).sort(), ['auth_token=one; ct0=c1', 'auth_token=two; ct0=c2']);
      assert.ok(seen.every((item) => item.mode === 'navigate'));
      assert.match(first.cookieString, /lang=en/, 'the page\'s cookies join that account\'s jar');
      assert.ok(pageOne.generatorError, 'a page without the ondemand script loads, but has no transaction key');
      assert.equal(await pageFor(first), pageOne, 'the page is reused until it ages out');
    } finally {
      setGlobalDispatcher(original);
      await agent.close();
      resetBrowserSessionsForTests();
    }
  });
});

test('a search waits for its typeahead suggestions, but never longer than the cap', async () => {
  await withEnv({ X_BROWSER_CLIENT: 'undici', X_BROWSER_BACKGROUND_ENABLED: 'true', X_COOKIE_PERSIST_ENABLED: 'false',
    X_BROWSER_TYPEAHEAD_SHARE: '1', X_BROWSER_TYPEAHEAD_MAX_WAIT_MS: '250' }, async () => {
    resetBrowserSessionsForTests();
    const original = getGlobalDispatcher();
    const agent = new MockAgent();
    agent.disableNetConnect();
    setGlobalDispatcher(agent);
    agent.get('https://x.com').intercept({ method: 'GET', path: '/home' }).reply(200, '<html></html>');
    try {
      const target = account({ accountKey: 'typist' });
      await pageFor(target);
      // The page has no transaction key, so each keystroke's request fails
      // before it is sent; the pauses between keystrokes still happen.
      const started = Date.now();
      const typed = typeaheadBeforeSearch(target, 'artemis launch window');
      assert.ok(typed instanceof Promise, 'the caller can wait for the suggestions');
      await typed;
      const waited = Date.now() - started;
      assert.ok(waited >= 100, `the search went out ${waited} ms after typing began, before the pause`);
      assert.ok(waited < 450, `the cap holds a search back at most ~250 ms here, not ${waited} ms`);
      assert.equal(await typeaheadBeforeSearch(target, 'a'), undefined, 'too short to suggest anything');
    } finally {
      setGlobalDispatcher(original);
      await agent.close();
      resetBrowserSessionsForTests();
    }
  });
});

test('the Chrome client sends exactly the listed headers, in order, through the account\'s proxy', async () => {
  // A plain-HTTP target behind a local forward proxy: the proxy sees where
  // the account's connection goes, the target sees the headers it carries.
  const received = [];
  const target = createServer((req, res) => {
    received.push(req.rawHeaders.filter((_, index) => index % 2 === 0).map((name) => name.toLowerCase()));
    res.writeHead(200, { 'set-cookie': 'ct0=rotated; Path=/' });
    res.end('ok');
  });
  await new Promise((resolve) => target.listen(0, '127.0.0.1', resolve));
  const proxied = [];
  const proxy = createServer((req, res) => {
    proxied.push(req.url);
    const upstream = new URL(req.url);
    const outgoing = httpRequest({ host: upstream.hostname, port: upstream.port, path: upstream.pathname + upstream.search,
      method: req.method, headers: req.headers }, (reply) => { res.writeHead(reply.statusCode, reply.headers); reply.pipe(res); });
    req.pipe(outgoing);
  });
  await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  try {
    await withEnv({ X_BROWSER_CLIENT: 'impit', X_COOKIE_PERSIST_ENABLED: 'false' }, async () => {
      resetBrowserClientsForTests();
      const proxiedAccount = account({ egressProxyUrl: `http://127.0.0.1:${proxy.address().port}` });
      const url = `http://127.0.0.1:${target.address().port}/i/api/graphql/q/Op`;
      const headers = apiHeaderList(proxiedAccount, { transactionId: 't' });
      const response = await browserRequest(proxiedAccount, url, { headers });
      assert.equal(response.statusCode, 200);
      assert.ok(proxied.some((entry) => entry.includes(`127.0.0.1:${target.address().port}`)), 'the request left through the proxy');
      const names = received[0].filter((name) => !['host', 'connection', 'proxy-connection'].includes(name));
      assert.ok(!names.includes('upgrade-insecure-requests') && !names.includes('sec-fetch-user'),
        `no navigation-only headers on a fetch: ${names.join(',')}`);
      const expected = headers.map(([name]) => name);
      assert.deepEqual(names.filter((name) => expected.includes(name)), expected, 'Chrome\'s header order is kept');
    });
  } finally {
    resetBrowserClientsForTests();
    await new Promise((resolve) => proxy.close(resolve));
    await new Promise((resolve) => target.close(resolve));
  }
});
