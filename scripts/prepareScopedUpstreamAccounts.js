// Builds a two-account staging store without printing session material.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const source17 = process.env.ACCOUNT17_STORE_PATH;
const source18 = process.env.ACCOUNT18_STORE_PATH;
const destination = process.env.SCOPED_UPSTREAM_STORE_PATH;
if (!source17 || !source18 || !destination) throw new Error('Three account-store paths are required.');

const exclusions = [
  ['SearchTimeline', 'SearchTypeahead', 'CommunitiesRankedTimeline', 'ListLatestTweetsTimeline', 'UserByRestId'],
  ['CommunitiesRankedTimeline']
];
const sources = [source17, source18];
const accounts = [];
const actorIds = new Set();

for (let index = 0; index < sources.length; index += 1) {
  const stored = JSON.parse(await readFile(sources[index], 'utf8'));
  if (stored.accounts?.length !== 1) throw new Error('Each scoped source must contain exactly one account.');
  const account = stored.accounts[0];
  if (!account.accountKey || !account.authorization || !account.csrfToken || !account.cookieString) {
    throw new Error('A scoped source contains an incomplete session.');
  }
  const actorId = actorIdFromCookie(account.cookieString);
  if (!actorId || actorIds.has(actorId)) throw new Error('Scoped sources must have distinct authenticated actors.');
  actorIds.add(actorId);
  accounts.push({
    accountKey: account.accountKey,
    authorization: account.authorization,
    csrfToken: account.csrfToken,
    cookieString: account.cookieString,
    userAgent: account.userAgent,
    acceptLanguage: account.acceptLanguage,
    authType: account.authType,
    clientLanguage: account.clientLanguage,
    operationNames: Array.from(account.operationNames || []),
    excludedOperationNames: exclusions[index],
    createdAt: Date.now(),
    requestCount: 0,
    failCount: 0
  });
}

await mkdir(dirname(destination), { recursive: true });
await writeFile(destination, JSON.stringify({ accounts, updatedAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
console.log(JSON.stringify({ accounts: accounts.length, scopeSizes: exclusions.map((item) => item.length).sort((a, b) => a - b) }));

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
