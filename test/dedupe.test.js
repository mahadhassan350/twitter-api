import assert from 'node:assert/strict';
import test from 'node:test';

import { dedupe, dedupeWithStatus } from '../src/services/dedupe.js';

test('dedupe collapses simultaneous calls', async () => {
  let count = 0;
  const [first, second] = await Promise.all([
    dedupe('same-key', async () => {
      count += 1;
      return 'value';
    }),
    dedupe('same-key', async () => {
      count += 1;
      return 'value';
    })
  ]);

  assert.equal(first, 'value');
  assert.equal(second, 'value');
  assert.equal(count, 1);
});

test('dedupeWithStatus identifies waiters', async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });

  let count = 0;
  const firstPromise = dedupeWithStatus('status-key', async () => {
    count += 1;
    await gate;
    return 'value';
  });
  const secondPromise = dedupeWithStatus('status-key', async () => {
    count += 1;
    return 'other';
  });

  release();
  const [first, second] = await Promise.all([firstPromise, secondPromise]);

  assert.equal(first.value, 'value');
  assert.equal(first.deduped, false);
  assert.equal(second.value, 'value');
  assert.equal(second.deduped, true);
  assert.equal(count, 1);
});
