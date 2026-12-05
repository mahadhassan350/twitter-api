// Everything we send has to look like the browser the session came from.
// These pin the three signals that made ours look otherwise, each checked
// against a real signed-in Chrome capture.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clientHints, isHeadlessUserAgent, navigationHeaders, sanitizeUserAgent
} from '../src/services/browserHeaders.js';
import { hydrateAccount, serializableAccount } from '../src/services/accountStore.js';

const HEADLESS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/156.0.0.0 Safari/537.36';
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

test('a headless user agent is never presented to X', () => {
  assert.ok(isHeadlessUserAgent(HEADLESS));
  const fixed = sanitizeUserAgent(HEADLESS);
  assert.ok(!/Headless/.test(fixed), 'the automation marker is gone');
  assert.match(fixed, /Chrome\/156\.0\.0\.0/, 'the rest of the user agent is untouched');
  assert.equal(sanitizeUserAgent(CHROME), CHROME, 'an ordinary user agent is left alone');
});

test('the store neither reads nor writes a headless user agent', () => {
  assert.ok(!/Headless/.test(hydrateAccount({ userAgent: HEADLESS }).userAgent));
  assert.ok(!/Headless/.test(serializableAccount({ userAgent: HEADLESS }).userAgent));
});

test('client hints agree with the user agent they came from', () => {
  const hints = clientHints(CHROME);
  assert.match(hints['sec-ch-ua'], /"Google Chrome";v="158"/);
  assert.match(hints['sec-ch-ua'], /"Chromium";v="158"/);
  assert.equal(hints['sec-ch-ua-mobile'], '?0');
  assert.equal(hints['sec-ch-ua-platform'], '"Windows"');
  // A mismatch between hints and user agent is worse than having neither, so
  // the version always comes from the user agent itself.
  assert.match(clientHints('Mozilla/5.0 ... Chrome/149.0.0.0 ...')['sec-ch-ua'], /v="149"/);
  assert.deepEqual(clientHints('curl/8.0'), {}, 'nothing invented for a non-Chrome agent');
});

test('a headless agent still yields hints that match its sanitized form', () => {
  assert.match(clientHints(HEADLESS)['sec-ch-ua'], /v="156"/);
});

test('document fetches carry a real navigation header set', () => {
  const headers = navigationHeaders({
    userAgent: HEADLESS, cookieString: 'ct0=x', acceptLanguage: 'en-GB,en;q=0.9'
  });
  // The old version sent `accept: text/html` and nothing else, which no browser does.
  assert.match(headers.accept, /text\/html,application\/xhtml\+xml/);
  assert.equal(headers['sec-fetch-dest'], 'document');
  assert.equal(headers['sec-fetch-mode'], 'navigate');
  assert.equal(headers['upgrade-insecure-requests'], '1');
  assert.equal(headers['accept-language'], 'en-GB,en;q=0.9', 'the profile locale is kept');
  assert.ok(headers['sec-ch-ua'], 'client hints travel with navigations too');
  assert.ok(!/Headless/.test(headers['user-agent']), 'and never the automation marker');
});
