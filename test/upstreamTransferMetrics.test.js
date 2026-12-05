import test from 'node:test';
import assert from 'node:assert/strict';

import { metricsSnapshot } from '../src/services/metrics.js';
import { recordRawUpstreamResponse } from '../src/services/upstreamTransferMetrics.js';

test('records raw upstream response bytes and samples without content', () => {
  const labels = 'domain=search,endpoint=search,provider=x_web_graphql,status=200';
  const before = metricsSnapshot().counters;
  const body = '{"data":{"value":"€"}}';
  recordRawUpstreamResponse({ provider: 'x_web_graphql', domain: 'search', endpoint: 'search',
    status: 200, body });
  const after = metricsSnapshot().counters;
  assert.equal(
    after[`upstream_raw_response_samples_total{${labels}}`] - (before[`upstream_raw_response_samples_total{${labels}}`] || 0),
    1
  );
  assert.equal(
    after[`upstream_raw_response_body_bytes_total{${labels}}`] - (before[`upstream_raw_response_body_bytes_total{${labels}}`] || 0),
    Buffer.byteLength(body)
  );
  assert.equal(JSON.stringify(after).includes('value'), false);
});
