// Every request we send to X must look like the Chrome the session was captured
// from. This is checked against a real capture rather than asserted from
// memory: reports/browser-templates-2026-11-29.json holds the exact header set a
// signed-in Chrome sent on 21 operations, all of which returned 200.
//
// If X changes what the browser sends, re-run scripts/captureAllTemplates.js and
// this test will fail until our requests match again. That is the point — the
// drift that suspended this fleet was invisible precisely because nothing
// compared the two.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { buildXHeaders, endpointOperations } from '../src/services/xGraphqlProvider.js';
import { navigationHeaders } from '../src/services/browserHeaders.js';

const CAPTURE = 'reports/browser-templates-2026-11-29.json';

// Headers a browser sends that never appear in a CDP capture: the network stack
// adds them after the request is recorded.
const ADDED_BY_THE_NETWORK_STACK = new Set(['cookie', 'accept-encoding', 'host', 'connection']);

// Only operations this API actually calls are a fair comparison. Chrome sends
// x-twitter-polling on ViewerBadgeCounts, a background poll we never make;
// copying it onto our requests would be its own mismatch.
const SERVED = new Set(Object.values(endpointOperations));

const ACCOUNT = {
  authorization: 'Bearer fixture',
  cookieString: 'ct0=fixture; auth_token=fixture',
  csrfToken: 'fixture',
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
  acceptLanguage: 'en-US,en;q=0.9',
  clientLanguage: 'en'
};

async function capturedOperations() {
  return JSON.parse(await readFile(CAPTURE, 'utf8')).operations;
}

test('we send every header a real Chrome sends on a GraphQL request', async () => {
  const operations = await capturedOperations();
  const ours = new Set(Object.keys(buildXHeaders(
    ACCOUNT,
    { operationName: 'SearchTimeline', headers: {} },
    'search', 'search', {},
    { 'x-client-transaction-id': 'fixture-transaction' }
  )).map(name => name.toLowerCase()));

  const compared = operations.filter(operation => SERVED.has(operation.operationName));
  assert.ok(compared.length >= 5,
    `the capture must cover operations we serve, matched ${compared.length}`);
  const missing = new Map();
  for (const operation of compared) {
    for (const header of operation.headerNames) {
      if (ADDED_BY_THE_NETWORK_STACK.has(header)) continue;
      if (!ours.has(header)) {
        missing.set(header, (missing.get(header) || 0) + 1);
      }
    }
  }
  assert.deepEqual([...missing.keys()], [],
    `Chrome sends these and we do not: ${[...missing.keys()].join(', ')}`);
});

test('the client hints we send match the user agent we send', async () => {
  const headers = buildXHeaders(ACCOUNT, { operationName: 'X', headers: {} }, 'user', 'info', {}, {});
  const major = /Chrome\/(\d+)/.exec(headers['user-agent'])[1];
  assert.ok(headers['sec-ch-ua'].includes(`v="${major}"`),
    'a user agent and client hints that disagree are worse than neither');
  assert.equal(headers['sec-ch-ua-platform'], '"Windows"', 'Windows user agent, Windows platform hint');
});

test('a headless user agent never reaches X, whatever the store holds', () => {
  const headless = { ...ACCOUNT, userAgent: ACCOUNT.userAgent.replace('Chrome/', 'HeadlessChrome/') };
  const headers = buildXHeaders(headless, { operationName: 'X', headers: {} }, 'user', 'info', {}, {});
  assert.ok(!/Headless/.test(headers['user-agent']));
  assert.ok(!/Headless/.test(JSON.stringify(headers)), 'nor anywhere else in the header set');
});

test('document fetches send what Chrome sends when it navigates', () => {
  const headers = navigationHeaders(ACCOUNT);
  // A navigation Chrome makes always carries these; sending `accept: text/html`
  // alone, as we used to, is not something a browser ever does.
  for (const required of ['accept', 'accept-language', 'sec-fetch-dest', 'sec-fetch-mode',
    'sec-fetch-site', 'sec-fetch-user', 'upgrade-insecure-requests', 'user-agent',
    'sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform']) {
    assert.ok(headers[required], `a navigation must carry ${required}`);
  }
  assert.notEqual(headers.accept, 'text/html');
});

test('the capture this is checked against is real and complete', async () => {
  const operations = await capturedOperations();
  assert.ok(operations.length >= 20, 'a thin capture would make this test vacuous');
  assert.ok(operations.every(operation => operation.transactionHeader === true),
    'every captured operation carried a transaction header, which is why we always send one');
  assert.ok(operations.every(operation => operation.status === 200),
    'only successful requests are a valid model of what X accepts');
});
