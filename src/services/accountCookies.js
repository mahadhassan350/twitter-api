// A browser keeps every cookie X sets and sends it back on the next request.
// We used to ignore Set-Cookie entirely, so each account replayed the exact
// cookie header captured at sign-in, forever: rotated ct0 tokens, refreshed
// __cf_bm and guest cookies never arrived. A session whose cookies never change
// across thousands of requests is not something a browser produces.
//
// Updates are written to a sidecar file rather than the account store, because
// scripts edit the store directly and two processes (api and worker) run the
// same accounts. Each entry is tied to the auth_token it was learned under, so
// a fresh sign-in is never overwritten by an older session's cookies.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { stableHash } from '../utils/hash.js';

const dirty = new Map();
let saveTimer = null;
let syncTimer = null;
let savePromise = null;

export function parseCookieString(cookieString = '') {
  const cookies = new Map();
  for (const part of String(cookieString).split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    if (name) cookies.set(name, part.slice(index + 1).trim());
  }
  return cookies;
}

export function serializeCookies(cookies) {
  return Array.from(cookies, ([name, value]) => `${name}=${value}`).join('; ');
}

export function parseSetCookie(header, now = Date.now()) {
  const [pair, ...attributes] = String(header || '').split(';');
  const index = pair.indexOf('=');
  if (index <= 0) return null;
  const cookie = { name: pair.slice(0, index).trim(), value: pair.slice(index + 1).trim(), domain: null, remove: false };
  if (!cookie.name) return null;
  for (const attribute of attributes) {
    const [rawKey, ...rest] = attribute.split('=');
    const key = rawKey.trim().toLowerCase();
    const value = rest.join('=').trim();
    if (key === 'domain') cookie.domain = value.replace(/^\./, '').toLowerCase();
    if (key === 'max-age' && Number.isFinite(Number(value)) && Number(value) <= 0) cookie.remove = true;
    if (key === 'expires') {
      const expires = Date.parse(value);
      if (Number.isFinite(expires) && expires <= now) cookie.remove = true;
    }
  }
  return cookie;
}

function isXHost(host) {
  return host === 'x.com' || host.endsWith('.x.com');
}

function authHash(cookieString) {
  const token = parseCookieString(cookieString).get('auth_token');
  return token ? stableHash(token) : null;
}

// Applies the Set-Cookie headers of one response to the account, as Chrome's
// cookie jar would for x.com. Returns true when anything changed.
export function absorbSetCookies(account, setCookies = [], requestUrl, now = Date.now()) {
  if (!account || !setCookies.length) return false;
  let host;
  try { host = new URL(requestUrl).hostname.toLowerCase(); } catch { return false; }
  if (!isXHost(host)) return false;

  const cookies = parseCookieString(account.cookieString);
  let changed = false;
  for (const header of setCookies) {
    const cookie = parseSetCookie(header, now);
    if (!cookie) continue;
    if (cookie.domain && !isXHost(cookie.domain) && cookie.domain !== host) continue;
    if (cookie.remove || cookie.value === '') {
      // X clearing auth_token means the session was revoked. Keep the token so
      // the account can be inspected, and mark it instead of silently losing it.
      if (cookie.name === 'auth_token') {
        account.sessionRevokedAt = now;
        continue;
      }
      if (cookies.delete(cookie.name)) changed = true;
      continue;
    }
    if (cookies.get(cookie.name) === cookie.value) continue;
    cookies.set(cookie.name, cookie.value);
    if (cookie.name === 'ct0') account.csrfToken = cookie.value;
    changed = true;
  }
  if (!changed) return false;
  account.cookieString = serializeCookies(cookies);
  account.cookiesUpdatedAt = now;
  scheduleSave(account);
  return true;
}

function persistEnabled() {
  return process.env.X_COOKIE_PERSIST_ENABLED !== 'false';
}

export function cookieStorePath() {
  return process.env.ACCOUNT_COOKIE_STORE_PATH
    || join(dirname(process.env.ACCOUNT_STORE_PATH || 'sessions/accounts.json'), 'account-cookies.json');
}

async function readCookieStore() {
  try {
    return JSON.parse(await readFile(cookieStorePath(), 'utf8')).accounts || {};
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return {};
    throw error;
  }
}

function scheduleSave(account) {
  if (!persistEnabled() || !account.accountKey) return;
  dirty.set(account.accountKey, {
    authHash: authHash(account.cookieString),
    cookieString: account.cookieString,
    csrfToken: account.csrfToken,
    updatedAt: account.cookiesUpdatedAt
  });
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flushCookieStore().catch((error) => console.warn(`Account cookie store could not be saved: ${error.message}`));
  }, Number(process.env.X_COOKIE_SAVE_DELAY_MS || 10000));
  saveTimer.unref?.();
}

export async function flushCookieStore() {
  if (savePromise) await savePromise;
  if (!dirty.size) return;
  const pending = new Map(dirty);
  dirty.clear();
  savePromise = (async () => {
    const stored = await readCookieStore();
    // Another process may have learned newer cookies for the same account.
    for (const [key, entry] of pending) {
      if (!stored[key] || (stored[key].updatedAt || 0) <= entry.updatedAt) stored[key] = entry;
    }
    const path = cookieStorePath();
    const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
    await mkdir(dirname(path), { recursive: true });
    await writeFile(temp, JSON.stringify({ accounts: stored, updatedAt: new Date().toISOString() }), { mode: 0o600 });
    await rename(temp, path);
  })().finally(() => { savePromise = null; });
  await savePromise;
}

// Brings each account up to the newest cookies any process has learned for
// its current session.
export async function applyStoredCookies(accounts) {
  if (!persistEnabled()) return 0;
  const stored = await readCookieStore();
  let applied = 0;
  for (const account of accounts) {
    const entry = stored[account.accountKey];
    if (!entry?.cookieString || entry.authHash !== authHash(account.cookieString)) continue;
    if ((account.cookiesUpdatedAt || 0) >= entry.updatedAt) continue;
    if (dirty.has(account.accountKey)) continue;
    account.cookieString = entry.cookieString;
    if (entry.csrfToken) account.csrfToken = entry.csrfToken;
    account.cookiesUpdatedAt = entry.updatedAt;
    applied += 1;
  }
  return applied;
}

export function startCookieSync(listAccounts) {
  if (syncTimer || !persistEnabled()) return;
  syncTimer = setInterval(() => {
    applyStoredCookies(listAccounts()).catch(() => {});
  }, Number(process.env.X_COOKIE_SYNC_INTERVAL_MS || 60000));
  syncTimer.unref?.();
}

export function resetAccountCookiesForTests() {
  dirty.clear();
  if (saveTimer) clearTimeout(saveTimer);
  if (syncTimer) clearInterval(syncTimer);
  saveTimer = null;
  syncTimer = null;
}
