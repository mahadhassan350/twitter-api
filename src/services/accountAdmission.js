// What a captured session must satisfy before it is allowed to serve traffic.
//
// Nineteen of twenty-two accounts were suspended, and the audit traced it to
// how they were made rather than how they were used: headless sign-in, created
// in batches from one machine, one locale, one browser build, one IP, then put
// straight to work. Each of those is checkable, so each is checked here instead
// of being left to whoever runs the onboarding next time.
//
// Rules are advisory where judgement is needed and blocking where the evidence
// is unambiguous.

const HEADLESS = /HeadlessChrome|PhantomJS|Headless/i;
const AUTOMATION_HINTS = /webdriver|puppeteer|playwright|selenium/i;
// Desktop Linux Chrome. Almost no consumer runs it, and none runs it from a
// datacenter: it is what a browser on a server looks like.
const DESKTOP_LINUX = /X11;\s*Linux|Linux x86_64/i;
// One language tag, optionally one q-value, repeated — what RFC 9110 allows and
// what Chrome actually sends.
const LANGUAGE_RANGE = '[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8})*(?:;q=(?:0(?:\\.\\d{1,3})?|1(?:\\.0{1,3})?))?';
const ACCEPT_LANGUAGE = new RegExp('^' + LANGUAGE_RANGE + '(?:,\\s*' + LANGUAGE_RANGE + ')*$');

export function sessionPlatform(userAgent) {
  const value = String(userAgent || '');
  if (/Windows/i.test(value)) return 'Windows';
  if (/Macintosh|Mac OS X/i.test(value)) return 'macOS';
  if (/Android/i.test(value)) return 'Android';
  if (/iPhone|iPad/i.test(value)) return 'iOS';
  if (DESKTOP_LINUX.test(value)) return 'Linux';
  return 'unknown';
}

// Blocking: a session that carries these cannot be made safe after the fact.
export function blockingProblems(account = {}) {
  const problems = [];
  if (HEADLESS.test(account.userAgent || '')) {
    problems.push('user agent reports a headless browser; sign in with a visible window');
  }
  if (AUTOMATION_HINTS.test(account.userAgent || '')) {
    problems.push('user agent names an automation tool');
  }
  if (!account.cookieString || !account.authorization) {
    problems.push('session is incomplete');
  }
  if (!account.csrfToken) problems.push('no csrf token captured');
  if (!account.userAgent) problems.push('no user agent captured');
  if (!account.acceptLanguage || !account.clientLanguage) {
    problems.push('no locale captured; the profile locale must be recorded, not assumed');
  }
  // A capture once produced "en-GB,en;q=0.9;q=0.9" — two q-values on one tag,
  // because the profile's navigator.languages already carried a q-value and the
  // capture appended another. Chrome cannot emit that, so the header meant to
  // make the account look ordinary would have marked it out on every single
  // request it ever sent.
  if (account.acceptLanguage && !ACCEPT_LANGUAGE.test(String(account.acceptLanguage).trim())) {
    problems.push(`Accept-Language is not a header Chrome could send: ${account.acceptLanguage}`);
  }
  if (!account.profileDir) {
    problems.push('no profile directory; each account needs its own browser profile');
  }
  // The one account ever signed in from the server's own Chrome was the only
  // account in the fleet reporting Linux, and X gated it out of search within
  // the hour, while accounts signed in from an ordinary Windows desktop and
  // sharing the very same egress IP kept working for days. Signing in on the
  // server looked like it removed a problem — one address instead of two — but
  // it replaced a weak signal with a strong one: a first login on a datacenter
  // address, from a platform almost no consumer uses. The sign-in has to happen
  // on a real desktop. Set ALLOW_LINUX_SESSION_PLATFORM=1 only with a
  // residential proxy and a reason.
  if (sessionPlatform(account.userAgent) === 'Linux'
    && process.env.ALLOW_LINUX_SESSION_PLATFORM !== '1') {
    problems.push('session reports desktop Linux, which is what a server browser looks like; sign in from an ordinary desktop');
  }
  return problems;
}

// Advisory: safe to admit, but each one raises the chance X correlates this
// account with the others.
export function correlationWarnings(account, fleet = []) {
  const warnings = [];
  const others = fleet.filter(item => item.accountKey !== account.accountKey);
  if (!others.length) return warnings;

  const sameAgent = others.filter(item => item.userAgent === account.userAgent).length;
  if (sameAgent) warnings.push(`${sameAgent} other account(s) share this exact user agent`);

  const sameLocale = others.filter(item => item.acceptLanguage === account.acceptLanguage).length;
  if (sameLocale) warnings.push(`${sameLocale} other account(s) share this Accept-Language`);

  // Every correlation check above asks whether this account looks too much like
  // the others. This one asks the opposite, because that is the mistake we
  // actually made: a lone account that differs from all its neighbours on one
  // axis is the one X can pick out of the crowd, and nothing flagged it.
  const platform = sessionPlatform(account.userAgent);
  const samePlatform = others.filter(item => sessionPlatform(item.userAgent) === platform).length;
  if (others.length >= 3 && samePlatform === 0) {
    warnings.push(`no other account reports ${platform}; being the only one is itself distinguishing`);
  }

  const route = account.egressProxyUrl || account.egressIpv4 || account.egressRoute || 'default';
  const sameRoute = others.filter(item =>
    (item.egressProxyUrl || item.egressIpv4 || item.egressRoute || 'default') === route).length;
  if (sameRoute) warnings.push(`${sameRoute} other account(s) leave from the same address`);

  return warnings;
}

// One account's verdict.
export function admit(account, fleet = []) {
  const problems = blockingProblems(account);
  return {
    accountKey: account.accountKey ?? null,
    admitted: problems.length === 0,
    problems,
    warnings: correlationWarnings(account, fleet)
  };
}

// A whole batch, with the fleet-level checks a per-account view cannot make.
export function admitBatch(accounts = [], fleet = []) {
  const verdicts = accounts.map(account => admit(account, [...fleet, ...accounts]));
  const notes = [];

  const agents = new Set(accounts.map(account => account.userAgent));
  if (accounts.length > 1 && agents.size === 1) {
    notes.push('every account in this batch shares one user agent; use different browser builds');
  }
  const locales = new Set(accounts.map(account => account.acceptLanguage));
  if (accounts.length > 1 && locales.size === 1) {
    notes.push('every account in this batch shares one locale; set a different --lang per profile');
  }
  const routes = new Set(accounts.map(account =>
    account.egressProxyUrl || account.egressIpv4 || account.egressRoute || 'default'));
  if (accounts.length > 1 && routes.size === 1) {
    notes.push('every account in this batch leaves from one address; give each its own IP');
  }

  return {
    admitted: verdicts.filter(verdict => verdict.admitted).length,
    rejected: verdicts.filter(verdict => !verdict.admitted).length,
    verdicts,
    fleetNotes: notes
  };
}
