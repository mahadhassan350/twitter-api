// Label each account's protection tier, which decides how hard the pool works
// it. See accountTier() in accountPool.js for what the tiers mean.
//
// An account X has already restricted is labelled "standard": it serves what it
// still can without a local budget, because holding it back protects nothing and
// only shrinks what customers get. Healthy accounts stay "protected".
//
// Evidence comes from a sweep file produced by probing every account against
// every operation with a valid transaction header — a 404 there is the account
// being refused, not a bad template:
//
//   ACCOUNT_STORE_PATH=/data/accounts.json SWEEP_PATH=/data/sweep.json \
//     DRY_RUN=1 node scripts/setAccountProtectionTiers.js
//
// PROTECTED_ACCOUNT_KEYS states the inverse and wins over everything else:
// these accounts stay protected, every other account becomes standard. That is
// the honest shape once a suspension audit has run — only the handful X has not
// suspended is worth sparing.
//
// EXCLUDE_OPERATIONS_FOR_STANDARD (comma separated) also writes a permanent
// exclusion onto each standard account. Runtime parking exists to *discover*
// that an account cannot do something; when an audit has already proven it,
// recording it saves the pool from rediscovering the same 404 every time a park
// expires.
//
// Without either, STANDARD_ACCOUNT_KEYS names the standard accounts explicitly.
//
// EXCLUDE_OPERATIONS records the same permanent exclusion on the accounts named
// by EXCLUDE_OPERATION_KEYS, whatever tier they end up in. That is the case a
// tier alone cannot express: an account X has not suspended, which still serves
// reads perfectly, but which X has gated out of one operation. Demoting it to
// standard would push it to its ceiling and risk the suspension that has not
// happened yet; leaving it protected without this would keep handing it search
// it can only fail. So it stays protected and simply never sees that operation.
import { readFile, writeFile, rename, copyFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const storePath = resolve(process.env.ACCOUNT_STORE_PATH || '/data/accounts.json');
const sweepPath = process.env.SWEEP_PATH;
const dryRun = process.env.DRY_RUN === '1';
const explicit = new Set((process.env.STANDARD_ACCOUNT_KEYS || '')
  .split(',').map(item => item.trim()).filter(Boolean));
const keepProtected = new Set((process.env.PROTECTED_ACCOUNT_KEYS || '')
  .split(',').map(item => item.trim()).filter(Boolean));
const excludeForStandard = (process.env.EXCLUDE_OPERATIONS_FOR_STANDARD || '')
  .split(',').map(item => item.trim()).filter(Boolean);
const excludeOperations = (process.env.EXCLUDE_OPERATIONS || '')
  .split(',').map(item => item.trim()).filter(Boolean);
const excludeOperationKeys = new Set((process.env.EXCLUDE_OPERATION_KEYS || '')
  .split(',').map(item => item.trim()).filter(Boolean));

const store = JSON.parse(await readFile(storePath, 'utf8'));
if (!Array.isArray(store.accounts)) throw new Error('Account store has no accounts array.');

// Slot numbers that were refused at least one operation outright.
const refusedSlots = new Set();
if (sweepPath) {
  const rows = JSON.parse(await readFile(resolve(sweepPath), 'utf8'));
  for (const row of rows) {
    if (row.status === 404 && !row.hasData) refusedSlots.add(row.slot);
  }
}

const changes = [];
const accounts = store.accounts.map((account, index) => {
  const slot = index + 1;
  const restricted = keepProtected.size
    ? !keepProtected.has(account.accountKey)
    : (refusedSlots.has(slot) || explicit.has(account.accountKey));
  const tier = restricted ? 'standard' : 'protected';
  const next = { ...account, protectionTier: tier };
  let excluded = null;
  const toExclude = [
    ...(tier === 'standard' ? excludeForStandard : []),
    ...(excludeOperationKeys.has(account.accountKey) ? excludeOperations : [])
  ];
  if (toExclude.length) {
    const current = new Set(account.excludedOperationNames || []);
    const before = current.size;
    for (const operationName of toExclude) current.add(operationName);
    if (current.size !== before) {
      next.excludedOperationNames = [...current];
      excluded = [...current];
    }
  }
  if (account.protectionTier === tier && !excluded) {
    changes.push({ slot, accountKey: account.accountKey, action: 'unchanged', tier });
    return account;
  }
  changes.push({
    slot, accountKey: account.accountKey, action: 'set',
    from: account.protectionTier || null, tier, excluded
  });
  return next;
});

for (const change of changes) console.log(JSON.stringify({ type: 'account', ...change }));

const changed = changes.filter(change => change.action === 'set').length;
const summary = {
  type: 'summary',
  storePath,
  changed,
  standard: accounts.filter(account => account.protectionTier === 'standard').length,
  protected: accounts.filter(account => account.protectionTier !== 'standard').length
};

if (!dryRun && changed) {
  const backup = `${storePath}.backup-${new Date().toISOString().replace(/[:.]/g, '')}`;
  await copyFile(storePath, backup);
  const temporary = `${storePath}.tiers-${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify({ ...store, accounts, updatedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, storePath);
  console.log(JSON.stringify({ ...summary, backup }));
} else {
  console.log(JSON.stringify({ ...summary, dryRun }));
}
