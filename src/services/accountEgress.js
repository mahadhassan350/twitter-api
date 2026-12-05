// Per-account outbound routing. Each upstream account can leave through its own
// source address or its own proxy, so one flagged session cannot cluster the
// whole pool by IP.
//
// Three routes, in precedence order:
//   egressProxyUrl  a proxy that owns the public address (another provider, so
//                   the pool is not all in one ASN). Never logged: it may carry
//                   credentials.
//   egressIpv4      a local source address to bind. Behind Docker this is the
//                   container-side address that the host SNATs to a public IP.
//   egressRoute     "floating" uses the single shared X_FLOATING_EGRESS_LOCAL_IPV4,
//                   which puts every account on one address - a fallback, not a plan.
import { isIP } from 'node:net';
import { Agent, ProxyAgent } from 'undici';

const agents = new Map();

export function localAddressFor(account) {
  const address = account?.egressRoute === 'floating' ? process.env.X_FLOATING_EGRESS_LOCAL_IPV4 : account?.egressIpv4;
  if (address && isIP(address) !== 4) throw new Error('Account egressIpv4 must be a valid IPv4 address.');
  return address;
}

export function accountDispatcher(account) {
  const proxyUrl = account?.egressProxyUrl;
  if (proxyUrl) {
    let proxy = agents.get(proxyUrl);
    if (!proxy) {
      proxy = new ProxyAgent(proxyUrl);
      agents.set(proxyUrl, proxy);
    }
    return proxy;
  }
  const localAddress = localAddressFor(account);
  if (!localAddress) return undefined;
  let agent = agents.get(localAddress);
  if (!agent) {
    agent = new Agent({ localAddress });
    agents.set(localAddress, agent);
  }
  return agent;
}

// Describes each account's route without revealing proxy credentials.
export function egressRoutes(accounts = []) {
  return accounts.map((account, index) => {
    const row = { slot: index + 1, accountKey: account.accountKey };
    if (account.egressProxyUrl) {
      let endpoint = 'invalid_proxy_url';
      try {
        const parsed = new URL(account.egressProxyUrl);
        endpoint = `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ''}`;
      } catch { /* keep the placeholder */ }
      return { ...row, route: 'proxy', localAddress: endpoint };
    }
    const localAddress = localAddressFor(account) || null;
    return {
      ...row,
      route: account.egressRoute === 'floating' ? 'floating' : account.egressIpv4 ? 'dedicated' : 'default',
      localAddress
    };
  });
}
