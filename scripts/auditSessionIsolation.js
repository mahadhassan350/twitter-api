// Read-only configuration audit. Never outputs session tokens, actor IDs, or cookies.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { egressRoutes } from '../src/services/accountEgress.js';
const { accounts } = JSON.parse(await readFile(process.env.ACCOUNT_STORE_PATH || '/data/accounts.json', 'utf8'));
const hash = value => createHash('sha256').update(value).digest('hex');
const groups = getter => {
  const map = new Map();
  accounts.forEach((account, index) => {
    const value = getter(account);
    if (!value) return;
    const key = hash(value);
    map.set(key, [...(map.get(key) || []), index + 1]);
  });
  return { distinct: map.size, duplicateSlotGroups: [...map.values()].filter(slots => slots.length > 1) };
};
const cookies = account => Object.fromEntries((account.cookieString || '').split(';').map(part => {
  const index = part.indexOf('=');
  return [part.slice(0, index).trim(), part.slice(index + 1)];
}));
const actor = account => {
  try { return decodeURIComponent(cookies(account).twid || '').replace(/^"?u=/, '').replace(/"$/, ''); }
  catch { return ''; }
};
const invalid = [];
accounts.forEach((account, index) => {
  const jar = cookies(account);
  if (!jar.auth_token || !jar.ct0 || !/^\d+$/.test(actor(account)) || jar.ct0 !== account.csrfToken)
    invalid.push({ slot: index + 1, missingAuth: !jar.auth_token, missingCsrf: !jar.ct0,
      missingActor: !/^\d+$/.test(actor(account)), csrfMismatch: jar.ct0 !== account.csrfToken });
});
console.log(JSON.stringify({ checkedAt: new Date().toISOString(), count: accounts.length,
  authSessions: groups(account => cookies(account).auth_token), csrfTokens: groups(account => cookies(account).ct0),
  actorIdentities: groups(actor), completeCookieJars: groups(account => account.cookieString),
  userAgents: groups(account => account.userAgent), acceptLanguages: groups(account => account.acceptLanguage),
  configuredClientLanguages: groups(account => account.clientLanguage),
  browserProfileAssignments: groups(account => account.profileDir ? `${account.profileDir}::${account.profileDirectory || ''}` : ''),
  accountsMissingBrowserProfileAssignment: accounts.map((account, index) => account.profileDir ? null : index + 1).filter(Boolean),
  accountNetworkFieldNames: [...new Set(accounts.flatMap(account => Object.keys(account).filter(key => /proxy|dispatcher|localAddress|egress/i.test(key))))],
  egress: egressSummary(accounts),
  accountDeviceFieldNames: [...new Set(accounts.flatMap(account => Object.keys(account).filter(key => /fingerprint|canvas|webgl|timezone|profile|device/i.test(key))))],
  proxyEnvironmentVariablesPresent: Object.keys(process.env).filter(key => /^(HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NODE_USE_ENV_PROXY|UPSTREAM_PROXY.*|X_PROXY.*)$/i.test(key)),
  sessionProblems: invalid }));

function egressSummary(accounts) {
  const routes = egressRoutes(accounts);
  const addresses = routes.map(route => route.localAddress || 'default');
  const groups = new Map();
  addresses.forEach((address, index) => {
    if (!groups.has(address)) groups.set(address, []);
    groups.get(address).push(index + 1);
  });
  return {
    distinctOutboundAddresses: new Set(addresses).size,
    sharedAddressGroups: [...groups.entries()]
      .filter(([, slots]) => slots.length > 1)
      .map(([address, slots]) => ({ address, slots })),
    accountsOnDefaultRoute: routes.filter(route => route.route === 'default').map(route => route.slot)
  };
}
