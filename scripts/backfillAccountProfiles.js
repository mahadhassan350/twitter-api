// Give every stored account a profile assignment, so none is silently excluded.
//
// The pool treats profileDir as an isolation marker: accountPool.addAccount
// drops an account when X_REQUIRE_PROFILE_ASSIGNMENT=true and profileDir is
// missing, and drops it again when two accounts share one. Nothing opens the
// path at runtime — the server never launches a browser from the store — so the
// value's job is to be present and unique per account.
//
// Accounts captured before profile isolation existed have no marker and are
// therefore healthy but unusable. This assigns each one a marker derived from
// its own accountKey, matching what mergeStagedUpstreamAccounts.js writes.
//
//   ACCOUNT_STORE_PATH=/data/accounts.json DRY_RUN=1 node scripts/backfillAccountProfiles.js
import { readFile, writeFile, rename, copyFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const storePath = resolve(process.env.ACCOUNT_STORE_PATH || '/data/accounts.json');
const prefix = (process.env.PROFILE_DIR_PREFIX || '/profiles').replace(/\/+$/, '');
const dryRun = process.env.DRY_RUN === '1';

const store = JSON.parse(await readFile(storePath, 'utf8'));
if (!Array.isArray(store.accounts)) throw new Error('Account store has no accounts array.');

function assignmentOf(account) {
  if (!account?.profileDir) return null;
  return `${account.profileDir}::${account.profileDirectory || ''}`.toLowerCase();
}

const taken = new Set(store.accounts.map(assignmentOf).filter(Boolean));
const changes = [];
const accounts = store.accounts.map((account, index) => {
  const slot = index + 1;
  if (account.profileDir) return account;
  if (!account.accountKey) {
    changes.push({ slot, action: 'skipped', reason: 'no accountKey to derive a unique marker from' });
    return account;
  }
  const profileDir = `${prefix}/${account.accountKey}`;
  const next = { ...account, profileDir, profileDirectory: account.profileDirectory || 'Default' };
  const assignment = assignmentOf(next);
  if (taken.has(assignment)) {
    changes.push({ slot, accountKey: account.accountKey, action: 'skipped', reason: `assignment already used: ${profileDir}` });
    return account;
  }
  taken.add(assignment);
  changes.push({ slot, accountKey: account.accountKey, action: 'assigned', profileDir });
  return next;
});

for (const change of changes) console.log(JSON.stringify({ type: 'account', ...change }));

const assigned = changes.filter(change => change.action === 'assigned').length;
if (!dryRun && assigned) {
  const backup = `${storePath}.backup-${new Date().toISOString().replace(/[:.]/g, '')}`;
  await copyFile(storePath, backup);
  const temporary = `${storePath}.profiles-${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify({ ...store, accounts, updatedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, storePath);
  console.log(JSON.stringify({ type: 'summary', storePath, backup, assigned, skipped: changes.length - assigned }));
} else {
  console.log(JSON.stringify({ type: 'summary', storePath, dryRun, assigned, skipped: changes.length - assigned }));
}
