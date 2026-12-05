// Bounded HTTP validation. Emits only aggregate counts and quota accounting.
// Supply credentials via the environment; never includes them in output.
import assert from 'node:assert/strict';

const origin = process.env.BATCH_PROOF_ORIGIN || 'http://127.0.0.1:3000';
const gateway = process.env.BATCH_PROOF_GATEWAY === 'true';
const full = process.env.BATCH_PROOF_FULL === 'true';
const secret = gateway ? process.env.RAPIDAPI_KEY : process.env.RAPIDAPI_PROXY_SECRET;
if (!secret) throw new Error('The required proof credential is not configured.');
const headers = gateway ? { 'X-RapidAPI-Key': secret, 'X-RapidAPI-Host': 'twitter-x-api8.p.rapidapi.com' }
  : { 'X-RapidAPI-Proxy-Secret': secret, 'X-RapidAPI-User': 'internal-batch-release-proof', 'X-RapidAPI-Subscription': 'PRO' };
const subject = '2244994945';
const rows = [];
async function post(name, path, payload, verify, expectedStatus = 200) {
  const start = performance.now();
  const response = await fetch(`${origin}${path}`, { method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(payload),
    signal: AbortSignal.timeout(175000) });
  const body = await response.json();
  const units = Number(response.headers.get('x-billing-units'));
  const remainingHeader = response.headers.get('x-ratelimit-requests-remaining');
  const row = { check: name, status: response.status, duration_ms: Math.round(performance.now() - start),
    upstream_requests: body.upstream_requests ?? null, billing_units: units,
    rapidapi_billing: response.headers.get('x-rapidapi-billing'),
    gateway_remaining: remainingHeader === null ? null : Number(remainingHeader),
    error_code: body.error?.code || null };
  rows.push(row);
  process.stdout.write(`${JSON.stringify(row)}\n`);
  assert.equal(response.status, expectedStatus, `${name}: unexpected HTTP status`);
  assert.ok(response.headers.has('x-billing-units'), `${name}: billing metadata missing`);
  if (response.status < 400) {
    assert.equal(units, Math.max(1, body.upstream_requests));
    assert.equal(body.billing_units, units);
  } else assert.equal(units, response.status >= 500 ? 0 : 1);
  if (!gateway) assert.equal(response.headers.get('x-rapidapi-billing'), `Requests=${units}`);
  if (verify) verify(body);
  return body;
}

if (!gateway) {
  const unauthorized = await fetch(`${origin}/batch/follow-ids`, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(unauthorized.status, 403);
  const readiness = await fetch(`${origin}/readiness`);
  assert.equal(readiness.status, 200);
}
await post('invalid_input_one_gateway_unit', '/batch/follow-ids', {}, (body) => assert.equal(body.error.code, 'bad_request'), 400);
const baseline = await post('quota_baseline_one_id', '/batch/follow-ids', { user_id: subject, kind: 'followers', limit: 1 },
  (body) => { assert.equal(body.count, 1); assert.equal(body.ids.length, 1); });
const collected = await post(full ? 'followers_5000' : 'followers_100', '/batch/follow-ids',
  { user_id: subject, kind: 'followers', limit: full ? 5000 : 100 }, (body) => {
    assert.equal(body.count, full ? 5000 : 100);
    assert.equal(new Set(body.ids).size, body.count);
  });
const baselineRow = rows.find((row) => row.check === 'quota_baseline_one_id');
const collectionRow = rows.at(-1);
const quotaDelta = baselineRow.gateway_remaining === null || collectionRow.gateway_remaining === null
  ? null : baselineRow.gateway_remaining - collectionRow.gateway_remaining;
if (gateway) assert.equal(quotaDelta, collected.billing_units, 'Gateway must deduct actual upstream cost, not one HTTP request');
await post('profiles_100', '/batch/users-by-ids', { user_ids: collected.ids.slice(0, 100) }, (body) => {
  assert.equal(body.returned, 100);
  assert.ok(body.results.every((item, index) => item.user.id === collected.ids[index]));
});
await post('relationships_5', '/batch/relationships', { source_user_id: subject, target_user_ids: collected.ids.slice(0, 5) },
  (body) => { assert.equal(body.count, 5); assert.ok(body.relationships.every((item) => item.followed_by)); });
await post('unconnected_write_one_gateway_unit', '/account/follow-action', { action: 'follow', target_user_id: subject },
  (body) => assert.equal(body.error.code, 'x_account_not_connected'), 409);
process.stdout.write(`${JSON.stringify({ completed_at: new Date().toISOString(), origin_layer: gateway ? 'rapidapi_gateway' : 'origin_http',
  verified: true, quota_delta: quotaDelta, collection_units: collected.billing_units, checks: rows })}\n`);
