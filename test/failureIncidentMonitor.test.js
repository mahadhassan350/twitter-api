import test from 'node:test';
import assert from 'node:assert/strict';

import { failureIncidentSnapshot, observeCustomerResponse, resetFailureIncidentMonitorForTests } from '../src/services/failureIncidentMonitor.js';

test.beforeEach(async () => {
  process.env.FAILURE_ALERT_THRESHOLD = '10';
  await resetFailureIncidentMonitorForTests();
});

test('creates an incident on the tenth consecutive 5xx response', async () => {
  for (let i = 0; i < 9; i += 1) await observeCustomerResponse({ route: '/user/timeline', status: 503, code: 'upstream_unavailable' });
  assert.equal((await failureIncidentSnapshot()).active_incidents.length, 0);
  const snapshot = await observeCustomerResponse({ route: '/user/timeline', status: 503, code: 'upstream_unavailable' });
  assert.equal(snapshot.global_consecutive_5xx, 10);
  assert.deepEqual(snapshot.active_incidents.map((item) => item.scope).sort(), ['global', 'route']);
});

test('a successful response resets the streak and records recovery', async () => {
  for (let i = 0; i < 10; i += 1) await observeCustomerResponse({ route: '/search', status: 500, code: 'internal_error' });
  const snapshot = await observeCustomerResponse({ route: '/search', status: 200 });
  assert.equal(snapshot.global_consecutive_5xx, 0);
  assert.equal(snapshot.active_incidents.length, 0);
  assert.equal(snapshot.recent_recoveries.length, 2);
});

test('4xx responses neither increment nor reset a 5xx streak', async () => {
  for (let i = 0; i < 5; i += 1) await observeCustomerResponse({ route: '/search', status: 503, code: 'upstream_unavailable' });
  await observeCustomerResponse({ route: '/search', status: 429, code: 'plan_rate_limited' });
  await observeCustomerResponse({ route: '/search', status: 400, code: 'invalid_request' });
  assert.equal((await failureIncidentSnapshot()).global_consecutive_5xx, 5);
});

test('a broken route is detected even when another route succeeds', async () => {
  for (let i = 0; i < 10; i += 1) {
    await observeCustomerResponse({ route: '/user/media', status: 503, code: 'upstream_unavailable' });
    await observeCustomerResponse({ route: '/healthy', status: 200 });
  }
  const snapshot = await failureIncidentSnapshot();
  assert.equal(snapshot.global_consecutive_5xx, 0);
  assert.equal(snapshot.active_incidents.length, 1);
  assert.equal(snapshot.active_incidents[0].route, '/user/media');
});

test('snapshot contains no customer identity, query, or response content', async () => {
  for (let i = 0; i < 10; i += 1) {
    await observeCustomerResponse({ route: '/search?q=private-query', status: 503, code: 'unsafe customer@example.com' });
  }
  const serialised = JSON.stringify(await failureIncidentSnapshot());
  assert.doesNotMatch(serialised, /private-query|customer@example\.com/);
  assert.match(serialised, /server_error/);
});
