import assert from 'node:assert/strict';
import test from 'node:test';

import {
  getMaterializedView,
  liveSourceStatus,
  markLiveSourceHeartbeat,
  publishMaterializedView,
  subscribeToLiveView
} from '../src/services/liveData.js';

test('materialized views publish and notify subscribers', async () => {
  const params = { user_id: `live-${Date.now()}` };
  const updates = [];
  const unsubscribe = await subscribeToLiveView('user', 'timeline', params, (event) => updates.push(event));

  try {
    const published = await publishMaterializedView({
      domain: 'user',
      endpoint: 'timeline',
      params,
      data: { items: [{ id: 'post-1', text: 'live' }] },
      sourceEventAt: '2026-07-18T06:00:00.000Z'
    });
    const view = await getMaterializedView('user', 'timeline', params);

    assert.equal(published.mode, 'stream');
    assert.equal(view.data.items[0].id, 'post-1');
    assert.equal(updates.length, 1);
    assert.equal(updates[0].data.items[0].text, 'live');
  } finally {
    await unsubscribe();
  }
});

test('live source status reports a recent worker heartbeat', async () => {
  const source = `worker-${Date.now()}`;
  await markLiveSourceHeartbeat(source);
  const status = await liveSourceStatus(source);

  assert.equal(status.connected, true);
  assert.ok(status.observed_at);
});
