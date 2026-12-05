import assert from 'node:assert/strict';
import test from 'node:test';

import { endpointStrategyCatalog, endpointStrategyFor } from '../src/services/endpointRegistry.js';
import { endpointOperations } from '../src/services/xGraphqlProvider.js';

test('endpoint registry classifies live, snapshot, refresh, and personal data correctly', () => {
  assert.equal(endpointStrategyFor('user', 'timeline').mode, 'stream');
  assert.equal(endpointStrategyFor('user', 'followers').mode, 'snapshot');
  assert.equal(endpointStrategyFor('search', 'trends').mode, 'refresh');
  assert.equal(endpointStrategyFor('timeline', 'home').mode, 'personal');
  assert.ok(endpointStrategyCatalog().length >= 40);
});

test('every canonical provider operation has an explicit data-plane strategy', () => {
  const catalog = new Set(endpointStrategyCatalog().map((item) => item.key));
  for (const key of Object.keys(endpointOperations)) {
    assert.ok(catalog.has(key), `missing endpoint strategy for ${key}`);
  }
});
