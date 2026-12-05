// Merge verified staged upstream sessions into an account store.
// Refuses duplicates, assigns per-account egress, backs up before writing, and
// never prints a cookie, token or password. Run with DRY_RUN=1 first.
import { admitBatch } from '../src/services/accountAdmission.js';
import { readFile, readdir, writeFile, rename, copyFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const storePath = resolve(process.env.ACCOUNT_STORE_PATH || '/data/accounts.json');
const stagedDir = process.env.STAGED_ACCOUNTS_DIR;
const stagedPath = process.env.STAGED_ACCOUNTS_PATH;
if (!stagedDir && !stagedPath) throw new Error('Set STAGED_ACCOUNTS_DIR or STAGED_ACCOUNTS_PATH.');
const dryRun = process.env.DRY_RUN === '1';
const egressPool = (process.env.EGRESS_IPV4_POOL || '').split(',').map(item => item.trim()).filter(Boolean);
const proxyPool = (process.env.EGRESS_PROXY_POOL || '').split(',').map(item => item.trim()).filter(Boolean);
const egressRoute = process.env.EGRESS_ROUTE || (egressPool.length ? '' : 'floating');
const profilePrefix = process.env.PROFILE_DIR_PREFIX || '/profiles';

function userId(account) {
  const cookies = String(account?.cookieString || '').split(';');
  for (const part of cookies) {
    const trimmed = part.trim();
    if (!trimmed.startsWith('twid=')) continue;
    try {
      const value = decodeURIComponent(trimmed.slice(5)).replace(/^"?u=/, '').replace(/"$/, '');
      return /^\d{1,20}$/.test(value) ? value : null;
    } catch { return null; }
  }
  return null;
}

function sessionComplete(account) {
  const cookies = String(account?.cookieString || '');
  const named = name => cookies.split(';').some(part => part.trim().startsWith(`${name}=`));
  return Boolean(account?.authorization) && Boolean(account?.csrfToken)
    && named('auth_token') && named('ct0') && named('twid');
}

async function stagedAccounts() {
  if (stagedPath) return JSON.parse(await readFile(resolve(stagedPath), 'utf8')).accounts || [];
  const directory = resolve(stagedDir);
  const files = (await readdir(directory)).filter(name => /\.json$/i.test(name)).sort();
  const accounts = [];
  for (const file of files) {
    const parsed = JSON.parse(await readFile(join(directory, file), 'utf8'));
    for (const account of parsed.accounts || [parsed]) accounts.push({ ...account, stagedFile: file });
  }
  return accounts;
}

const store = JSON.parse(await readFile(storePath, 'utf8'));
if (!Array.isArray(store.accounts)) throw new Error('Account store has no accounts array.');
const existingIds = new Set(store.accounts.map(userId).filter(Boolean));
const existingKeys = new Set(store.accounts.map(account => account.accountKey).filter(Boolean));
const usedAddresses = new Set(store.accounts.map(account => account.egressIpv4).filter(Boolean));
const freeAddresses = egressPool.filter(address => !usedAddresses.has(address));
const usedProxies = new Set(store.accounts.map(account => account.egressProxyUrl).filter(Boolean));
const freeProxies = proxyPool.filter(proxy => !usedProxies.has(proxy));

// A proxy URL can carry credentials, so only its endpoint is ever printed.
function proxyEndpoint(proxyUrl) {
  try {
    const parsed = new URL(proxyUrl);
    return `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ''}`;
  } catch {
    return 'invalid_proxy_url';
  }
}

const plan = [];
const merged = [...store.accounts];
const staging = await stagedAccounts();

// Last gate before an account serves traffic. Nineteen of twenty-two accounts
// were suspended because of how they were created — headless sign-in, one
// machine, one locale, one address — so the batch is judged on those grounds
// here rather than left to whoever runs the onboarding.
const admission = admitBatch(staging, store.accounts);
for (const verdict of admission.verdicts.filter(item => item.problems.length)) {
  console.log(JSON.stringify({ type: 'rejected', accountKey: verdict.accountKey, problems: verdict.problems }));
}
for (const note of admission.fleetNotes) console.log(JSON.stringify({ type: 'fleet_warning', note }));
const blocked = new Set(admission.verdicts.filter(item => !item.admitted).map(item => item.accountKey));
if (blocked.size && process.env.ALLOW_UNSAFE_ACCOUNTS !== 'true') {
  console.log(JSON.stringify({ type: 'note',
    message: 'Rejected accounts are skipped. Set ALLOW_UNSAFE_ACCOUNTS=true only if you accept the suspension risk.' }));
}

for (const staged of staging) {
  const id = userId(staged);
  const entry = { stagedFile: staged.stagedFile || null, accountKey: staged.accountKey || null, userId: id };
  if (blocked.has(staged.accountKey) && process.env.ALLOW_UNSAFE_ACCOUNTS !== 'true') {
    plan.push({ ...entry, action: 'skipped', reason: 'failed_admission' });
    continue;
  }
  if (!sessionComplete(staged)) {
    plan.push({ ...entry, action: 'skipped', reason: 'incomplete_session' });
    continue;
  }
  if (!id) {
    plan.push({ ...entry, action: 'skipped', reason: 'missing_twid' });
    continue;
  }
  if (existingIds.has(id) || existingKeys.has(staged.accountKey)) {
    plan.push({ ...entry, action: 'skipped', reason: 'already_in_store' });
    continue;
  }
  const account = { ...staged };
  delete account.stagedFile;
  if (proxyPool.length) {
    const proxy = freeProxies.shift();
    if (!proxy) {
      plan.push({ ...entry, action: 'skipped', reason: 'proxy_pool_exhausted' });
      continue;
    }
    account.egressProxyUrl = proxy;
    delete account.egressIpv4;
    delete account.egressRoute;
  } else if (egressPool.length) {
    const address = freeAddresses.shift();
    if (!address) {
      plan.push({ ...entry, action: 'skipped', reason: 'egress_pool_exhausted' });
      continue;
    }
    account.egressIpv4 = address;
    delete account.egressRoute;
  } else if (egressRoute) {
    account.egressRoute = egressRoute;
    delete account.egressIpv4;
  }
  account.profileDir = `${profilePrefix}/${account.accountKey}`;
  account.profileDirectory = account.profileDirectory || 'Default';
  account.mergedAt = new Date().toISOString();
  merged.push(account);
  existingIds.add(id);
  existingKeys.add(account.accountKey);
  plan.push({ ...entry, action: 'merged',
    egressIpv4: account.egressIpv4 || null,
    egressRoute: account.egressRoute || null,
    egressProxy: account.egressProxyUrl ? proxyEndpoint(account.egressProxyUrl) : null });
}

const summary = {
  storePath,
  before: store.accounts.length,
  after: merged.length,
  merged: plan.filter(item => item.action === 'merged').length,
  skipped: plan.filter(item => item.action === 'skipped').length,
  dryRun
};
for (const item of plan) console.log(JSON.stringify({ type: 'account', ...item }));

if (!dryRun) {
  const backup = `${storePath}.backup-${new Date().toISOString().replace(/[:.]/g, '')}`;
  await copyFile(storePath, backup);
  const temporary = `${storePath}.merge-${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify({ ...store, accounts: merged, updatedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, storePath);
  summary.backup = backup;
}
console.log(JSON.stringify({ type: 'summary', ...summary }));
