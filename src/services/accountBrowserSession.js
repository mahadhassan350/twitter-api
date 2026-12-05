// Each account behaves as its own open X tab.
//
// A real tab loads x.com/home, downloads X's scripts, builds its transaction
// key from that page, fires the app-shell queries every page load makes, keeps
// polling its badge counts while the person is around, and asks for typeahead
// suggestions while they type a search. Our accounts did none of that: they
// sent bare data requests, and their transaction IDs came from one generator
// built from whichever account happened to load the page, shared by all.
//
// Everything here goes through that account's own browser client, so it uses
// the account's own connection, address, cookies and fingerprint.
import { parseHTML } from 'linkedom';
import { ClientTransaction } from '@lami/x-client-transaction-id';
import { browserRequest } from './browserClient.js';
import { apiHeaderList, documentHeaderList, scriptHeaderList } from './browserHeaders.js';
import { loadStoredOperations } from './operationStore.js';
import { mainBundleUrl, queryIdFromBundle } from './xWebBundle.js';

const HOME = 'https://x.com/home';
const INDICES_REGEX = /\(\w\[(\d{1,2})\],\s*16\)/g;

const pages = new Map();
const tabs = new Map();
const sharedScripts = new Map();
const stats = {
  pageLoads: 0, pageFailures: 0, companions: 0, companionFailures: 0, polls: 0, typeaheads: 0,
  borrowedKeys: 0, variants: {}, statuses: {}, lastFailure: null
};
let backgroundActive = 0;
const backgroundWaiters = [];

// The library fetches X's ondemand script with Node's global fetch, from the
// server's own address. Here it comes from the page load, through the account.
class AccountTransaction extends ClientTransaction {
  constructor(document, onDemandScript) {
    super(document);
    this.onDemandScript = onDemandScript;
  }

  async getIndices() {
    const indices = [];
    INDICES_REGEX.lastIndex = 0;
    let match;
    while ((match = INDICES_REGEX.exec(this.onDemandScript)) !== null) indices.push(Number(match[1]));
    if (!indices.length) throw new Error('X ondemand script has no key byte indices.');
    return [indices[0], indices.slice(1)];
  }
}

function keyOf(account) {
  return account?.accountKey || 'anonymous';
}

function numberSetting(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function between(min, max) {
  return min + Math.random() * Math.max(0, max - min);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms).unref?.());
}

function backgroundEnabled() {
  return process.env.X_BROWSER_BACKGROUND_ENABLED !== 'false';
}

function tabFor(account) {
  const key = keyOf(account);
  let tab = tabs.get(key);
  if (!tab) {
    tab = { currentUrl: HOME, lastActiveAt: 0, pollTimer: null, blockedUntil: 0, lastPageStatus: null };
    tabs.set(key, tab);
  }
  return tab;
}

function noteStatus(kind, status) {
  const key = `${kind}:${status}`;
  stats.statuses[key] = (stats.statuses[key] || 0) + 1;
}

function pageError(status, url) {
  const error = new Error(`X page load returned HTTP ${status}.`);
  error.statusCode = 503;
  error.code = 'x_session_page_unavailable';
  error.upstreamStatus = status;
  error.location = new URL(url).pathname;
  return error;
}

// One copy of each script's text is kept, as an HTTP cache would hold it; each
// account still downloads a script once itself, the way its own browser would.
async function scriptText(account, url, referer) {
  const tab = tabFor(account);
  tab.scripts ||= new Set();
  let shared = sharedScripts.get(url);
  if (tab.scripts.has(url) && shared) return shared;
  const download = browserRequest(account, url, { headers: scriptHeaderList(account, { referer }) })
    .then((response) => {
      noteStatus('script', response.statusCode);
      if (response.statusCode !== 200) throw new Error(`X script returned HTTP ${response.statusCode}.`);
      return response.body;
    });
  tab.scripts.add(url);
  if (!shared) {
    shared = download;
    sharedScripts.set(url, shared);
    shared.catch(() => { sharedScripts.delete(url); tab.scripts.delete(url); });
    while (sharedScripts.size > 8) sharedScripts.delete(sharedScripts.keys().next().value);
    return shared;
  }
  download.catch(() => tab.scripts.delete(url));
  return shared;
}

async function loadPage(account) {
  const timeoutMs = numberSetting('X_TRANSACTION_HEADER_DOCUMENT_TIMEOUT_MS', 10000);
  let url = HOME;
  let response;
  for (let hop = 0; hop < 4; hop += 1) {
    const headers = hop === 0 ? documentHeaderList(account, { site: 'none' })
      : documentHeaderList(account, { site: 'same-origin', referer: url });
    response = await browserRequest(account, url, { headers, timeoutMs });
    const location = response.headers.location;
    if (![301, 302, 303, 307, 308].includes(response.statusCode) || !location) break;
    url = new URL(location, url).toString();
  }
  noteStatus('page', response.statusCode);
  if (response.statusCode !== 200 || new URL(url).pathname !== '/home') throw pageError(response.statusCode, url);
  const html = response.body;
  const bundleUrl = mainBundleUrl(html);
  // The page's scripts load together once the document arrives.
  const [generator] = await Promise.all([
    buildGenerator(account, html).catch((error) => error),
    bundleUrl ? scriptText(account, bundleUrl, HOME).catch(() => null) : null
  ]);
  const page = { html, mainBundleUrl: bundleUrl, generator: null, generatorError: null, loadedAt: Date.now(),
    variant: html.includes('/x-web/x-web/') ? 'x-web' : 'classic' };
  if (generator instanceof Error) page.generatorError = generator;
  else latestGenerator = page.generator = generator;
  stats.variants[page.variant] = (stats.variants[page.variant] || 0) + 1;
  return page;
}

async function buildGenerator(account, html) {
  if (!html.includes('ondemand.s')) {
    const error = new Error('Authenticated X document lacks the ondemand script.');
    error.code = 'x_page_without_ondemand';
    throw error;
  }
  const document = parseHTML(html).window.document;
  const onDemandUrl = ClientTransaction.prototype.getOnDemandFileUrl.call(null, document);
  const generator = new AccountTransaction(document, await scriptText(account, onDemandUrl, HOME));
  await generator.initialize();
  // The key material is all the generator needs from here on.
  generator.homePageDocument = null;
  generator.onDemandScript = null;
  return generator;
}

// X serves some accounts a rebuilt web app (x-web, ~145 KB document, scripts
// under abs.twimg.com/x-web/) whose page has no ondemand script, so no key can
// be built from it yet. Until that app's key is understood, such an account
// uses the key from the most recent page that did build one — the shared-key
// behaviour every account had before per-account keys, which X accepted.
let latestGenerator = null;

function generatorOf(page) {
  if (page.generator) return page.generator;
  if (latestGenerator && page.generatorError?.code === 'x_page_without_ondemand') {
    stats.borrowedKeys += 1;
    return latestGenerator;
  }
  throw page.generatorError || new Error('X transaction key is unavailable.');
}

function pageLifetime() {
  return between(numberSetting('X_BROWSER_PAGE_TTL_MIN_MS', 20 * 60_000),
    numberSetting('X_BROWSER_PAGE_TTL_MAX_MS', 45 * 60_000));
}

// The account's current x.com page, loaded if it has none or it is old enough
// that a person would have reloaded it. `force` reloads now, at most once a
// minute, which is what a person does when a page stops working.
export async function pageFor(account, { force = false } = {}) {
  const key = keyOf(account);
  const tab = tabFor(account);
  const entry = pages.get(key);
  const now = Date.now();
  // However a reload is asked for, a page is never reloaded within a minute of
  // the last load: a failing key must not turn into a reload per request.
  if (entry && (entry.pending || (!force && entry.expiresAt > now)
    || now - entry.startedAt < numberSetting('X_BROWSER_RELOAD_GAP_MS', 60_000))) {
    return entry.promise;
  }
  if (tab.blockedUntil > now) {
    throw pageError(tab.lastPageStatus || 503, `https://x.com${tab.blockedPath || '/home'}`);
  }
  const next = { startedAt: now, expiresAt: now + pageLifetime(), pending: true };
  next.promise = loadPage(account).then((page) => {
    next.pending = false;
    stats.pageLoads += 1;
    tab.lastPageStatus = 200;
    if (backgroundEnabled()) runPageCompanions(account, page).catch(() => {});
    return page;
  }, (error) => {
    next.pending = false;
    if (pages.get(key) === next) pages.delete(key);
    stats.pageFailures += 1;
    stats.lastFailure = { at: new Date().toISOString(), code: error.code || 'error', status: error.upstreamStatus || null,
      location: error.location || null };
    // A login wall or a locked account will not fix itself in seconds; a
    // browser left on that page would not keep reloading it.
    if (error.code === 'x_session_page_unavailable') {
      tab.blockedUntil = Date.now() + numberSetting('X_BROWSER_BLOCKED_PAGE_RETRY_MS', 10 * 60_000);
      tab.lastPageStatus = error.upstreamStatus;
      tab.blockedPath = error.location;
    }
    throw error;
  });
  pages.set(key, next);
  return next.promise;
}

export async function mainBundleText(account, { force = false } = {}) {
  const page = await pageFor(account, { force });
  if (!page.mainBundleUrl) throw new Error('X main web bundle was not found.');
  return scriptText(account, page.mainBundleUrl, HOME);
}

// A lazily loaded chunk the page requests when the person opens that section.
export function bundleText(account, url) {
  return scriptText(account, url, HOME);
}

export async function transactionIdFor(account, method, path) {
  const page = await pageFor(account);
  if (!page.generator && page.generatorError?.code !== 'x_page_without_ondemand') {
    // A page whose key failed to build is reloaded next time, not kept. A page
    // of the rebuilt app is kept: reloading it returns the same app.
    invalidatePage(account);
  }
  return generatorOf(page).generateTransactionId(method, path);
}

export function invalidatePage(account) {
  const entry = pages.get(keyOf(account));
  if (entry) entry.expiresAt = 0;
}

async function withBackgroundSlot(work) {
  const limit = Math.max(1, numberSetting('X_BROWSER_BACKGROUND_CONCURRENCY', 4));
  if (backgroundActive >= limit) await new Promise((resolve) => backgroundWaiters.push(resolve));
  else backgroundActive += 1;
  try {
    return await work();
  } finally {
    const next = backgroundWaiters.shift();
    if (next) next();
    else backgroundActive -= 1;
  }
}

// The queries X's app shell makes on every page load, from a real signed-in
// Chrome (reports/browser-templates-2026-11-29.json). Query IDs are read from
// the live bundle the page just loaded; these are fallbacks.
const SHELL_QUERIES = [
  { name: 'DataSaverMode', queryId: 'xF6sXnKJfS2AOylzxRjf6A', variables: (account) => ({ device_id: `${platformName(account)}/Chrome` }) },
  { name: 'getAltTextPromptPreference', queryId: 'PFIxTk8owMoZgiMccP0r4g' },
  { name: 'ViewerBadgeCounts', queryId: 'I7FbT7Bfw_If9nT5q6PUQQ' },
  { name: 'PinnedTimelines', queryId: '8J1r9u3VjUveEdTY4WUTwQ', features: {
    profile_label_improvements_pcf_label_in_post_enabled: true, responsive_web_profile_redirect_enabled: true,
    rweb_tipjar_consumption_enabled: false, verified_phone_label_enabled: false,
    responsive_web_graphql_timeline_navigation_enabled: true } },
  { name: 'CreatorStudioTabBarItemQuery', queryId: '1KZj_GRTxmPaSrk8jIb1Yw' },
  { name: 'grokAccountJwtQuery', queryId: 'DIW0leeI6-dvMzdOMJki4w' },
  { name: 'HomeTimeline', queryId: 'KmJCeZ__ef1fNos7tKN_fg', method: 'POST' }
];

function platformName(account) {
  const userAgent = String(account?.userAgent || '');
  if (/Macintosh|Mac OS X/.test(userAgent)) return 'Mac';
  if (/Linux/.test(userAgent) && !/Android/.test(userAgent)) return 'Linux';
  return 'Windows';
}

let storedOperations = null;
let storedOperationsAt = 0;
async function storedOperation(name) {
  if (!storedOperations || Date.now() - storedOperationsAt > 600_000) {
    storedOperationsAt = Date.now();
    storedOperations = loadStoredOperations().catch(() => []);
  }
  return (await storedOperations).find((operation) => operation.operationName === name);
}

async function resolveQuery(account, page, query) {
  const stored = await storedOperation(query.name);
  let queryId = null;
  if (page.mainBundleUrl) {
    const bundle = await sharedScripts.get(page.mainBundleUrl)?.catch(() => null);
    if (bundle) queryId = queryIdFromBundle(bundle, query.name);
  }
  let variables = typeof query.variables === 'function' ? query.variables(account) : (query.variables || {});
  if (query.name === 'HomeTimeline') {
    variables = { count: 20, includePromotedContent: true, requestContext: 'launch', withCommunity: true,
      ...(stored?.variables || {}), seenTweetIds: [] };
    delete variables.cursor;
  }
  return {
    name: query.name,
    method: query.method || 'GET',
    queryId: queryId || stored?.queryId || query.queryId,
    variables,
    features: stored?.features || query.features || null,
    fieldToggles: stored?.fieldToggles || null
  };
}

async function sendQuery(account, page, query, { referer, polling = false } = {}) {
  const path = `/i/api/graphql/${query.queryId}/${query.name}`;
  const url = new URL(`https://x.com${path}`);
  let body;
  if (query.method === 'GET') {
    url.searchParams.set('variables', JSON.stringify(query.variables));
    if (query.features) url.searchParams.set('features', JSON.stringify(query.features));
    if (query.fieldToggles) url.searchParams.set('fieldToggles', JSON.stringify(query.fieldToggles));
  } else {
    body = JSON.stringify({ variables: query.variables, features: query.features || {}, queryId: query.queryId });
  }
  const transactionId = await generatorOf(page).generateTransactionId(query.method, path);
  const headers = apiHeaderList(account, { referer, transactionId, method: query.method, polling });
  const response = await browserRequest(account, url, {
    method: query.method,
    headers: body ? [['content-length', String(Buffer.byteLength(body))], ...headers] : headers,
    body
  });
  noteStatus(query.name, response.statusCode);
  return response;
}

async function runPageCompanions(account, page) {
  const queries = [];
  for (const query of SHELL_QUERIES) queries.push(await resolveQuery(account, page, query));
  // The app fires these within the first second or so, not in a fixed order.
  queries.sort(() => Math.random() - 0.5);
  await Promise.all(queries.map(async (query, index) => {
    await sleep(between(40, 250) + index * between(30, 180));
    await withBackgroundSlot(async () => {
      try {
        const response = await sendQuery(account, page, query, { referer: HOME });
        stats.companions += 1;
        if (response.statusCode >= 400) stats.companionFailures += 1;
      } catch {
        stats.companionFailures += 1;
      }
    });
  }));
}

function schedulePoll(account) {
  const tab = tabFor(account);
  if (tab.pollTimer || !backgroundEnabled()) return;
  const delay = between(numberSetting('X_BROWSER_BADGE_POLL_MIN_MS', 90_000), numberSetting('X_BROWSER_BADGE_POLL_MAX_MS', 240_000));
  tab.pollTimer = setTimeout(async () => {
    tab.pollTimer = null;
    // Nobody has used this tab for a while: a closed or backgrounded tab stops polling.
    if (Date.now() - tab.lastActiveAt > numberSetting('X_BROWSER_ACTIVE_WINDOW_MS', 15 * 60_000)) return;
    const entry = pages.get(keyOf(account));
    const page = entry && !entry.pending ? await entry.promise.catch(() => null) : null;
    if (page) {
      await withBackgroundSlot(async () => {
        try {
          await sendQuery(account, page, await resolveQuery(account, page, SHELL_QUERIES.find((query) => query.name === 'ViewerBadgeCounts')),
            { referer: tab.currentUrl, polling: true });
          stats.polls += 1;
        } catch {
          stats.companionFailures += 1;
        }
      });
    }
    schedulePoll(account);
  }, delay);
  tab.pollTimer.unref?.();
}

// The account just did something a person would see: it is on `pageUrl` now.
export function noteActivity(account, pageUrl) {
  const tab = tabFor(account);
  tab.lastActiveAt = Date.now();
  if (pageUrl) tab.currentUrl = pageUrl;
  schedulePoll(account);
}

// Typing a search into X's box asks for suggestions as the words appear, from
// the page the person was on, before the search itself runs. The returned
// promise settles once the suggestions are in and the person has pressed
// Enter, so the caller sends the search after them, never alongside. It is
// capped, so a slow suggestion cannot hold a customer's search for long; it
// never rejects.
export async function typeaheadBeforeSearch(account, query) {
  const text = String(query || '').trim();
  if (!backgroundEnabled() || text.length < 2 || Math.random() >= numberSetting('X_BROWSER_TYPEAHEAD_SHARE', 0.5)) return;
  const tab = tabFor(account);
  // X refuses typeahead to some sessions (a suspended account gets code 34).
  // A browser that got an error would not get suggestions either; repeating a
  // refused request is not something a page does, so stop for a day.
  if ((tab.typeaheadOffUntil || 0) > Date.now()) return;
  const referer = tab.currentUrl;
  const lengths = [Math.max(1, Math.ceil(text.length * between(0.35, 0.6))), text.length]
    .filter((length, index, all) => all.indexOf(length) === index)
    .slice(Math.random() < 0.4 ? 1 : 0);
  const typed = (async () => {
    const entry = pages.get(keyOf(account));
    const page = entry && !entry.pending ? await entry.promise.catch(() => null) : null;
    if (!page) return;
    for (const length of lengths) {
      const url = new URL('https://x.com/i/api/1.1/search/typeahead.json');
      url.searchParams.set('include_ext_is_blue_verified', '1');
      url.searchParams.set('include_ext_verified_type', '1');
      url.searchParams.set('include_ext_profile_image_shape', '1');
      url.searchParams.set('q', text.slice(0, length));
      url.searchParams.set('src', 'search_box');
      url.searchParams.set('result_type', 'events,users,topics,lists');
      try {
        const transactionId = await generatorOf(page).generateTransactionId('GET', url.pathname);
        const response = await browserRequest(account, url, { headers: apiHeaderList(account, { referer, transactionId }) });
        noteStatus('typeahead', response.statusCode);
        stats.typeaheads += 1;
        if (response.statusCode >= 400) {
          tab.typeaheadOffUntil = Date.now() + numberSetting('X_BROWSER_TYPEAHEAD_OFF_MS', 24 * 3600_000);
          return;
        }
      } catch {
        stats.companionFailures += 1;
      }
      // The pause before the next keystrokes, or before Enter after the last.
      await sleep(between(120, 380));
    }
  })().catch(() => {});
  let timer;
  const cap = new Promise((resolve) => {
    timer = setTimeout(resolve, numberSetting('X_BROWSER_TYPEAHEAD_MAX_WAIT_MS', 1500));
    timer.unref?.();
  });
  await Promise.race([typed, cap]);
  clearTimeout(timer);
}

export function browserSessionStats() {
  const now = Date.now();
  let open = 0;
  let active = 0;
  const blocked = [];
  for (const [key, tab] of tabs) {
    const entry = pages.get(key);
    if (entry && !entry.pending) open += 1;
    if (now - tab.lastActiveAt < numberSetting('X_BROWSER_ACTIVE_WINDOW_MS', 15 * 60_000)) active += 1;
    if (tab.blockedUntil > now) blocked.push({ accountKey: key, status: tab.lastPageStatus, location: tab.blockedPath || null });
  }
  return { backgroundEnabled: backgroundEnabled(), tabs: tabs.size, openPages: open, activeTabs: active, blocked, ...stats,
    statuses: { ...stats.statuses }, variants: { ...stats.variants } };
}

export function resetBrowserSessionsForTests() {
  for (const tab of tabs.values()) if (tab.pollTimer) clearTimeout(tab.pollTimer);
  pages.clear();
  tabs.clear();
  sharedScripts.clear();
  storedOperations = null;
  Object.assign(stats, { pageLoads: 0, pageFailures: 0, companions: 0, companionFailures: 0, polls: 0, typeaheads: 0,
    borrowedKeys: 0, variants: {}, statuses: {}, lastFailure: null });
  latestGenerator = null;
}
