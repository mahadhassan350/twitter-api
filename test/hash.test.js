import assert from 'node:assert/strict';
import test from 'node:test';

import { stableHash } from '../src/utils/hash.js';

test('stableHash ignores object key order', () => {
  assert.equal(stableHash({ b: 2, a: 1 }), stableHash({ a: 1, b: 2 }));
});
