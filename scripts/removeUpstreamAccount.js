// Remove exactly one saved upstream account by its twid user ID.
// The caller must create an external backup before running this script.
import { readFile, rename, writeFile } from 'node:fs/promises';

const file = process.env.ACCOUNT_STORE_PATH || '/data/accounts.json';
const targetId = String(process.env.REMOVE_UPSTREAM_USER_ID || '');
if (!/^\d{1,20}$/.test(targetId)) throw new Error('REMOVE_UPSTREAM_USER_ID is required.');

function accountId(account) {
  const raw = /(?:^|;\s*)twid=([^;]+)/.exec(account.cookieString || '')?.[1];
  try {
    const id = decodeURIComponent(raw || '').replace(/^"?u=/, '').replace(/"$/, '');
    return /^\d{1,20}$/.test(id) ? id : null;
  } catch { return null; }
}

const document = JSON.parse(await readFile(file, 'utf8'));
if (!Array.isArray(document.accounts)) throw new Error('Account store has no accounts array.');
const matches = document.accounts.filter(account => accountId(account) === targetId);
if (matches.length !== 1) throw new Error(`Expected one matching account, found ${matches.length}.`);
const before = document.accounts.length;
document.accounts = document.accounts.filter(account => accountId(account) !== targetId);
const temporary = `${file}.remove-${process.pid}.tmp`;
await writeFile(temporary, `${JSON.stringify(document, null, 2)}\n`, { mode: 0o600 });
await rename(temporary, file);
console.log(JSON.stringify({ removedUserId: targetId, before, after: document.accounts.length }));
