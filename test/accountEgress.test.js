import assert from 'node:assert/strict';
import test from 'node:test';
import { Agent, ProxyAgent } from 'undici';
import { accountDispatcher, egressRoutes } from '../src/services/accountEgress.js';

test('an account with no egress configuration uses the default dispatcher', () => {
  assert.equal(accountDispatcher({ accountKey: 'a' }), undefined);
  assert.equal(accountDispatcher(undefined), undefined);
});

test('a dedicated source address binds a reused agent per address', () => {
  const first = accountDispatcher({ accountKey: 'a', egressIpv4: '172.29.1.2' });
  const second = accountDispatcher({ accountKey: 'b', egressIpv4: '172.29.1.2' });
  const other = accountDispatcher({ accountKey: 'c', egressIpv4: '172.29.2.2' });
  assert.ok(first instanceof Agent);
  assert.equal(first, second, 'one agent per address, not per account');
  assert.notEqual(first, other);
});

test('an invalid source address is rejected rather than silently ignored', () => {
  assert.throws(() => accountDispatcher({ accountKey: 'a', egressIpv4: 'not-an-ip' }),
    /valid IPv4 address/);
});

test('a proxy route takes precedence and is reused per proxy', () => {
  const dispatcher = accountDispatcher({ accountKey: 'a', egressProxyUrl: 'http://proxy.example:8080', egressIpv4: '172.29.1.2' });
  assert.ok(dispatcher instanceof ProxyAgent);
  assert.equal(dispatcher, accountDispatcher({ accountKey: 'b', egressProxyUrl: 'http://proxy.example:8080' }));
});

test('the floating route falls back to the one shared address', () => {
  const previous = process.env.X_FLOATING_EGRESS_LOCAL_IPV4;
  try {
    process.env.X_FLOATING_EGRESS_LOCAL_IPV4 = '172.29.0.10';
    const dispatcher = accountDispatcher({ accountKey: 'a', egressRoute: 'floating' });
    assert.ok(dispatcher instanceof Agent);
    delete process.env.X_FLOATING_EGRESS_LOCAL_IPV4;
    assert.equal(accountDispatcher({ accountKey: 'b', egressRoute: 'floating' }), undefined);
  } finally {
    if (previous === undefined) delete process.env.X_FLOATING_EGRESS_LOCAL_IPV4;
    else process.env.X_FLOATING_EGRESS_LOCAL_IPV4 = previous;
  }
});

test('route reporting never reveals proxy credentials', () => {
  const routes = egressRoutes([
    { accountKey: 'a', egressProxyUrl: 'http://user:secret-token@proxy.example:8080' },
    { accountKey: 'b', egressIpv4: '172.29.3.2' },
    { accountKey: 'c' }
  ]);
  assert.equal(routes[0].route, 'proxy');
  assert.equal(routes[0].localAddress, 'http://proxy.example:8080');
  assert.ok(!JSON.stringify(routes).includes('secret-token'));
  assert.deepEqual(
    routes.map(route => route.route),
    ['proxy', 'dedicated', 'default']
  );
});
