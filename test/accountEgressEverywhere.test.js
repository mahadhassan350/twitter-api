// Every request carrying an account's session must leave from that account's
// own address. Only the main GraphQL path did. Batch lookups, the batch path's
// page load, the transaction-header page load and the query-ID refresh all used
// the server's default address, so accounts on a dedicated route were seen by X
// from two IPs, and an account on its own proxy would have had its session
// exposed from the server.
//
// Each test gives a fixture account a real local proxy, drives one of those
// paths, and checks the proxy received the connection. Direct connections are
// disabled for the duration, so a path that ignored the proxy cannot reach X:
// it would simply never show up at the proxy.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';
import { resetAccountPoolForTests } from '../src/services/accountPool.js';
import { currentXQueryId } from '../src/services/xOperationRefresh.js';
import { freshTransactionHeaders, resetTransactionHeaderPoolForTests } from '../src/browser/transactionHeaderPool.js';
import { createLiveWebBatchService, retryBatchGraphql } from '../src/services/batchWebX.js';

// A forward proxy that records every target it is asked to reach, then refuses.
async function startProxy() {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push(req.headers.host || req.url);
    res.writeHead(403);
    res.end();
  });
  server.on('connect', (req, socket) => {
    seen.push(req.url);
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    seen,
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

function proxiedAccount(proxyUrl) {
  return {
    accountKey: 'proxied-account',
    authorization: 'Bearer fixture',
    cookieString: 'ct0=csrf; auth_token=token; twid=u%3D1001',
    csrfToken: 'csrf',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
    acceptLanguage: 'en-US,en;q=0.9',
    clientLanguage: 'en',
    protectionTier: 'protected',
    operationNames: [],
    excludedOperationNames: [],
    egressProxyUrl: proxyUrl
  };
}

async function withProxiedAccount(run, env = {}) {
  const proxy = await startProxy();
  const directory = await mkdtemp(join(tmpdir(), 'egress-everywhere-'));
  const account = proxiedAccount(proxy.url);
  const storePath = join(directory, 'accounts.json');
  await writeFile(storePath, JSON.stringify({ accounts: [account] }));
  const settings = {
    ACCOUNT_STORE_PATH: storePath,
    X_ACCOUNT_MIN_INTERVAL_MS: '1',
    X_ACCOUNT_INTERVAL_JITTER_MS: '0',
    X_ACCOUNT_ACQUIRE_TIMEOUT_MS: '300',
    X_OPERATION_REFRESH_TIMEOUT_MS: '3000',
    X_TRANSACTION_HEADER_DOCUMENT_TIMEOUT_MS: '3000',
    // Never fall back to attaching a real browser, and if anything tried, it
    // would find nothing listening.
    X_TRANSACTION_HEADER_REQUIRE_PREFETCH: 'true',
    X_CHROME_DEBUG_URLS: 'http://127.0.0.1:1',
    X_CHROME_DEBUG_URLS_FILE: join(directory, 'none.txt'),
    BATCH_X_WEB_ATTEMPTS: '1',
    ...env
  };
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  Object.assign(process.env, settings);
  const originalDispatcher = getGlobalDispatcher();
  const direct = new MockAgent();
  direct.disableNetConnect();
  setGlobalDispatcher(direct);
  resetAccountPoolForTests();
  resetTransactionHeaderPoolForTests();
  try {
    await run({ account, proxy });
  } finally {
    setGlobalDispatcher(originalDispatcher);
    await direct.close();
    resetAccountPoolForTests();
    resetTransactionHeaderPoolForTests();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await proxy.close();
    await rm(directory, { recursive: true, force: true });
  }
}

const reachedXThroughProxy = (proxy) => proxy.seen.some((target) => /^x\.com(:443)?$/.test(target));

test('the query-ID refresh loads x.com through the account\'s own proxy', async () => {
  await withProxiedAccount(async ({ account, proxy }) => {
    await assert.rejects(currentXQueryId(account, 'EgressCheckOperation'));
    assert.ok(reachedXThroughProxy(proxy), `proxy saw: ${JSON.stringify(proxy.seen)}`);
  });
});

test('the transaction-header page load goes through the account\'s own proxy', async () => {
  await withProxiedAccount(async ({ proxy }) => {
    await assert.rejects(freshTransactionHeaders('SearchTimeline', 'https://x.com/search?q=a',
      '/i/api/graphql/abc/SearchTimeline'));
    assert.ok(reachedXThroughProxy(proxy), `proxy saw: ${JSON.stringify(proxy.seen)}`);
  });
});

// The generator is switched off so that the batch request itself is the only
// thing that can reach the proxy.
test('batch session requests go through the account\'s own proxy', async () => {
  await withProxiedAccount(async ({ proxy }) => {
    const service = createLiveWebBatchService({ readProfile: async () => null, writeProfile: async () => {} });
    await service.lookupRelationships('11', ['12']).catch(() => null);
    assert.ok(reachedXThroughProxy(proxy), `proxy saw: ${JSON.stringify(proxy.seen)}`);
  }, { X_TRANSACTION_HEADER_GENERATOR_ENABLED: 'false' });
});

test('the batch path\'s page load goes through the account\'s own proxy', async () => {
  await withProxiedAccount(async ({ proxy }) => {
    await assert.rejects(retryBatchGraphql('UsersByScreenNames', { screen_names: ['nasa'] }, {
      schedule: (name, work) => work(), attempts: 1
    }));
    assert.ok(reachedXThroughProxy(proxy), `proxy saw: ${JSON.stringify(proxy.seen)}`);
  }, { X_TRANSACTION_HEADER_GENERATOR_ENABLED: 'false' });
});
