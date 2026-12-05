// Restore known-good X operation templates into an account/operation store.
// Only the operations named in the patch file are touched; everything else is
// left byte-for-byte alone. Writes atomically after taking a backup.
import { readFile, writeFile, rename, copyFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const storePath = resolve(process.env.OPERATION_STORE_PATH || '/data/x-operations.json');
const patchPath = resolve(process.env.VERIFIED_OPERATIONS_PATH
  || 'reports/verified-operations-2026-11-28.json');
const dryRun = process.env.DRY_RUN === '1';

const store = JSON.parse(await readFile(storePath, 'utf8'));
if (!Array.isArray(store.operations)) throw new Error('Operation store has no operations array.');
const patch = JSON.parse(await readFile(patchPath, 'utf8'));
if (!Array.isArray(patch.operations) || !patch.operations.length) throw new Error('Patch has no operations.');

const changes = [];
const operations = [...store.operations];
for (const replacement of patch.operations) {
  if (!replacement.operationName || !replacement.queryId) {
    throw new Error('Each patched operation needs an operationName and a queryId.');
  }
  const index = operations.findIndex(item => item.operationName === replacement.operationName);
  const before = index >= 0 ? operations[index] : null;
  const next = { ...(before || {}), ...replacement };
  if (before && before.queryId === replacement.queryId && before.verifiedAt === replacement.verifiedAt) {
    changes.push({ operationName: replacement.operationName, action: 'unchanged' });
    continue;
  }
  if (index >= 0) operations[index] = next;
  else operations.push(next);
  changes.push({
    operationName: replacement.operationName,
    action: before ? 'replaced' : 'added',
    previousQueryId: before?.queryId ?? null,
    queryId: replacement.queryId,
    previousSource: before?.source ?? null,
    verifiedAt: replacement.verifiedAt ?? null
  });
}

for (const change of changes) console.log(JSON.stringify({ type: 'operation', ...change }));

if (!dryRun && changes.some(change => change.action !== 'unchanged')) {
  const backup = `${storePath}.backup-${new Date().toISOString().replace(/[:.]/g, '')}`;
  await copyFile(storePath, backup);
  const temporary = `${storePath}.verified-${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify({ ...store, operations, updatedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, storePath);
  console.log(JSON.stringify({ type: 'summary', storePath, backup, changed: changes.filter(item => item.action !== 'unchanged').length }));
} else {
  console.log(JSON.stringify({ type: 'summary', storePath, dryRun, changed: changes.filter(item => item.action !== 'unchanged').length }));
}
