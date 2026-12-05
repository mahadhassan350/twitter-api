// Run only after verifyOnboardingAccounts.js passes. No secrets are logged.
import { readFile, writeFile, rename, copyFile } from 'node:fs/promises';
const destination = process.env.ACCOUNT_STORE_PATH;
const stagedPath = process.env.ONBOARDING_STORE_PATH;
if (!destination || !stagedPath || destination === stagedPath) throw new Error('Distinct account store paths are required.');
const existing = JSON.parse(await readFile(destination, 'utf8'));
const staged = JSON.parse(await readFile(stagedPath, 'utf8'));
if (!existing.accounts?.length || !staged.accounts?.length) throw new Error('Refusing an empty account store merge.');
const before = existing.accounts.length;
const keys = new Set(existing.accounts.map((account) => account.accountKey));
const actorIds = new Set(existing.accounts.map((account) => actorIdFromCookie(account.cookieString)).filter(Boolean));
let added = 0;
for (const account of staged.accounts) {
  if (!account.accountKey || !account.cookieString || !account.authorization || !account.csrfToken) throw new Error('Staged session is incomplete.');
  const actorId = actorIdFromCookie(account.cookieString);
  if (!actorId) throw new Error('Staged session is missing its authenticated actor ID.');
  if (keys.has(account.accountKey) || actorIds.has(actorId)) continue;
  existing.accounts.push(account);
  keys.add(account.accountKey);
  actorIds.add(actorId);
  added += 1;
}
const backup = `${destination}.before-onboarding-${Date.now()}.bak`;
await copyFile(destination, backup);
const temporary = `${destination}.onboarding-${process.pid}.tmp`;
existing.updatedAt = new Date().toISOString();
await writeFile(temporary, JSON.stringify(existing, null, 2), { mode: 0o600 });
await rename(temporary, destination);
console.log(JSON.stringify({ before, added, after: existing.accounts.length, backupCreated: true }));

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
