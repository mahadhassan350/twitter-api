import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { sanitizeUserAgent } from './browserHeaders.js';
import { dirname } from 'node:path';

export async function loadStoredAccounts() {
  try {
    const raw = await readFile(accountStorePath(), 'utf8');
    return JSON.parse(raw).accounts || [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    if (error instanceof SyntaxError) {
      await quarantineMalformedStore();
      return [];
    }
    throw error;
  }
}

export async function saveStoredAccounts(accounts) {
  const storePath = accountStorePath();
  const tempPath = `${storePath}.${process.pid}.${Date.now()}.tmp`;
  await mkdir(dirname(storePath), { recursive: true });
  await writeFile(tempPath, JSON.stringify({ accounts, updatedAt: new Date().toISOString() }, null, 2));
  await rename(tempPath, storePath);
}

export function serializableAccount(account) {
  return {
    ...account,
    userAgent: sanitizeUserAgent(account.userAgent),
    operationNames: Array.from(account.operationNames || []),
    excludedOperationNames: Array.from(account.excludedOperationNames || [])
  };
}

export function hydrateAccount(account) {
  return {
    ...account,
    // "HeadlessChrome" in a user agent tells X outright that the session is
    // automated. Every account in this fleet carrying it has been suspended.
    userAgent: sanitizeUserAgent(account.userAgent),
    operationNames: new Set(account.operationNames || []),
    excludedOperationNames: new Set(account.excludedOperationNames || [])
  };
}

function accountStorePath() {
  return process.env.ACCOUNT_STORE_PATH || 'sessions/accounts.json';
}

async function quarantineMalformedStore() {
  const storePath = accountStorePath();
  const quarantinePath = `${storePath}.malformed-${Date.now()}`;
  try {
    await rename(storePath, quarantinePath);
  } catch {
    // If quarantine fails, ignore the broken store and continue from captures.
  }
}
