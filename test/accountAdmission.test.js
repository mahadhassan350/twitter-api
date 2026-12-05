// The gate that decides whether a captured session may serve traffic.
// Nineteen of twenty-two accounts were suspended because of how they were
// created, not how they were used, so every one of those causes is checked
// here rather than left to whoever runs the onboarding next time.
import assert from 'node:assert/strict';
import test from 'node:test';
import { admit, admitBatch, blockingProblems, correlationWarnings }
  from '../src/services/accountAdmission.js';

const GOOD = {
  accountKey: 'good',
  authorization: 'Bearer x',
  cookieString: 'ct0=x; auth_token=x',
  csrfToken: 'x',
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
  acceptLanguage: 'en-GB,en;q=0.9',
  clientLanguage: 'en-GB',
  profileDir: '/profiles/good',
  egressProxyUrl: 'http://proxy.example:8080'
};

test('a well-made session is admitted', () => {
  const verdict = admit(GOOD, []);
  assert.equal(verdict.admitted, true);
  assert.deepEqual(verdict.problems, []);
});

test('a headless session is refused outright', () => {
  const headless = { ...GOOD, userAgent: GOOD.userAgent.replace('Chrome/', 'HeadlessChrome/') };
  const problems = blockingProblems(headless);
  assert.ok(problems.some(problem => /headless/i.test(problem)),
    'this is the marker all seven suspended headless accounts carried');
  assert.equal(admit(headless, []).admitted, false);
});

test('a session naming an automation tool is refused', () => {
  for (const tool of ['puppeteer', 'playwright', 'selenium', 'webdriver']) {
    const account = { ...GOOD, userAgent: `${GOOD.userAgent} ${tool}` };
    assert.equal(admit(account, []).admitted, false, `${tool} should be refused`);
  }
});

test('an incomplete capture is refused, naming what is missing', () => {
  assert.ok(blockingProblems({ ...GOOD, acceptLanguage: null }).some(p => /locale/.test(p)));
  assert.ok(blockingProblems({ ...GOOD, profileDir: null }).some(p => /profile directory/.test(p)));
  assert.ok(blockingProblems({ ...GOOD, csrfToken: null }).some(p => /csrf/.test(p)));
  assert.ok(blockingProblems({ ...GOOD, cookieString: null }).some(p => /incomplete/.test(p)));
});

test('sharing a fingerprint with the fleet is warned about, not blocked', () => {
  const twin = { ...GOOD, accountKey: 'twin' };
  const warnings = correlationWarnings(GOOD, [twin]);
  assert.ok(warnings.some(w => /user agent/.test(w)));
  assert.ok(warnings.some(w => /Accept-Language/.test(w)));
  assert.ok(warnings.some(w => /same address/.test(w)));
  // Advisory: a shared fingerprint is a risk to weigh, not a reason to refuse.
  assert.equal(admit(GOOD, [twin]).admitted, true);
});

test('a batch that is uniform in every dimension says so', () => {
  const batch = [1, 2, 3].map(n => ({ ...GOOD, accountKey: `a${n}` }));
  const result = admitBatch(batch, []);
  assert.equal(result.admitted, 3);
  assert.equal(result.rejected, 0);
  assert.ok(result.fleetNotes.some(note => /one user agent/.test(note)));
  assert.ok(result.fleetNotes.some(note => /one locale/.test(note)));
  assert.ok(result.fleetNotes.some(note => /one address/.test(note)));
});

test('a varied batch draws no fleet warnings', () => {
  const batch = [
    { ...GOOD, accountKey: 'a1', acceptLanguage: 'en-GB,en;q=0.9', egressProxyUrl: 'http://p1:8080' },
    { ...GOOD, accountKey: 'a2', acceptLanguage: 'tr-TR,tr;q=0.9', egressProxyUrl: 'http://p2:8080',
      userAgent: GOOD.userAgent.replace('158', '157') }
  ];
  assert.deepEqual(admitBatch(batch, []).fleetNotes, []);
});

test('one bad account in a batch is rejected without failing the rest', () => {
  const batch = [
    { ...GOOD, accountKey: 'fine' },
    { ...GOOD, accountKey: 'bad', userAgent: 'HeadlessChrome/156' }
  ];
  const result = admitBatch(batch, []);
  assert.equal(result.admitted, 1);
  assert.equal(result.rejected, 1);
});

// The first account signed in from the server's own Chrome was the only account
// in the fleet reporting desktop Linux. X gated it out of search within the
// hour, while accounts signed in from an ordinary Windows desktop — sharing the
// very same egress IP — kept searching for days. The sign-in platform was the
// only attribute on which it differed from the survivors.
const WINDOWS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
const LINUX_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

function session(overrides = {}) {
  return {
    accountKey: 'fixture',
    userAgent: WINDOWS_UA,
    cookieString: 'auth_token=x; ct0=y; twid=u%3D1',
    authorization: 'Bearer fixture',
    csrfToken: 'y',
    acceptLanguage: 'en-GB,en;q=0.9',
    clientLanguage: 'en',
    profileDir: '/profiles/fixture',
    ...overrides
  };
}

test('a session captured on desktop Linux is refused', async () => {
  const { admit } = await import('../src/services/accountAdmission.js');
  const verdict = admit(session({ userAgent: LINUX_UA }));
  assert.equal(verdict.admitted, false, 'a server browser must not be admitted');
  assert.match(verdict.problems.join(' '), /desktop Linux/);
});

test('an ordinary desktop session is still admitted', async () => {
  const { admit } = await import('../src/services/accountAdmission.js');
  assert.equal(admit(session()).admitted, true);
});

// Every other correlation check asks whether an account looks too much like the
// rest of the fleet. Being the only one of something is the opposite failure,
// and it is the one that actually cost us an account.
test('being the only account on a platform is warned about', async () => {
  const { admit, correlationWarnings } = await import('../src/services/accountAdmission.js');
  const fleet = [
    session({ accountKey: 'a' }),
    session({ accountKey: 'b' }),
    session({ accountKey: 'c' })
  ];
  const lone = session({ accountKey: 'lone', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36' });
  const warnings = correlationWarnings(lone, [...fleet, lone]);
  assert.match(warnings.join(' '), /no other account reports macOS/);
  assert.equal(admit(lone, [...fleet, lone]).admitted, true,
    'an unusual platform is a warning, not a refusal; only a server platform blocks');
});

// A real capture produced "en-GB,en;q=0.9;q=0.9": the profile's
// navigator.languages already carried a q-value and the capture appended a
// second one. Chrome cannot send that, so the header meant to make the account
// look like everyone else would have singled it out on every request.
test('an Accept-Language Chrome could not send is refused', async () => {
  const { blockingProblems } = await import('../src/services/accountAdmission.js');
  const bad = blockingProblems(session({ acceptLanguage: 'en-GB,en;q=0.9;q=0.9' }));
  assert.match(bad.join(' '), /Accept-Language is not a header Chrome could send/);
});

test('ordinary Accept-Language values are accepted', async () => {
  const { blockingProblems } = await import('../src/services/accountAdmission.js');
  for (const value of ['en-GB,en;q=0.9', 'en-US,en;q=0.9', 'en-GB', 'fr-FR,fr;q=0.9,en;q=0.8']) {
    assert.deepEqual(blockingProblems(session({ acceptLanguage: value })), [],
      `${value} is a header Chrome sends`);
  }
});

// The platform regex lost a backslash in review and read /X11;s*Linux/, which
// matches "X11;sssLinux" and not the "X11; Linux x86_64" Chrome actually sends.
test('a spaced X11 user agent is still recognised as Linux', async () => {
  const { sessionPlatform } = await import('../src/services/accountAdmission.js');
  assert.equal(sessionPlatform('Mozilla/5.0 (X11; Linux i686) AppleWebKit/537.36 Chrome/158.0.0.0'), 'Linux');
  assert.equal(sessionPlatform('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/158.0.0.0'), 'Linux');
});
