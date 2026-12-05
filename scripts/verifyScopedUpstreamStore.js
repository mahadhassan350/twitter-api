// Verifies aggregate pool shape without printing account IDs or credentials.
import { readFile } from 'node:fs/promises';

const storePath = process.env.ACCOUNT_STORE_PATH;
const expectedTotal = Number(process.env.EXPECTED_ACCOUNT_TOTAL || 20);
if (!storePath) throw new Error('ACCOUNT_STORE_PATH is required.');
const stored = JSON.parse(await readFile(storePath, 'utf8'));
const accounts = stored.accounts || [];
const actors = accounts.map((account) => actorIdFromCookie(account.cookieString));
const scoped = accounts.filter((account) => account.excludedOperationNames?.length);
const scopeSizes = scoped.map((account) => account.excludedOperationNames.length).sort((a, b) => a - b);
const passed = accounts.length === expectedTotal
  && actors.every(Boolean)
  && new Set(actors).size === accounts.length
  && scoped.length === 2
  && JSON.stringify(scopeSizes) === JSON.stringify([1, 5]);
console.log(JSON.stringify({ accounts: accounts.length, distinctActors: new Set(actors).size,
  scopedAccounts: scoped.length, scopeSizes, passed }));
process.exit(passed ? 0 : 1);

function actorIdFromCookie(cookieString = '') {
  const raw = /(?:^|;\s*)twid=([^;]+)/.exec(cookieString)?.[1];
  if (!raw) return null;
  try {
    const value = decodeURIComponent(raw).replace(/^"?u=/, '').replace(/"$/, '');
    return /^\d{1,19}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}
