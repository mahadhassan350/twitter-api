// Bounded reads through the new implementation. For a server-side isolated
// proof, this can be streamed together with batchWebX.js; it writes no files.
import { createLiveWebBatchService } from '../src/services/batchWebX.js';
import { metricsSnapshot } from '../src/services/metrics.js';

const proofLimit = process.env.BATCH_WEB_PROOF_FULL === 'true' ? 5000 : 100;
const followingOnly = process.env.BATCH_WEB_PROOF_ONLY_FOLLOWING === 'true';
const proofSubject = followingOnly ? '813286' : '2244994945';
const proofKind = followingOnly ? 'following' : 'followers';
const relationshipLimit = process.env.BATCH_WEB_PROOF_RELATIONSHIPS === '100' ? 100 : 5;
const proofCursors = new Map();
const proofProfiles = new Map();
const proofService = createLiveWebBatchService({
  readCursor: async (id) => proofCursors.get(id),
  writeCursor: async (id, state) => { proofCursors.set(id, state); },
  readProfile: async (id) => proofProfiles.get(id),
  writeProfile: async (id, state) => { proofProfiles.set(id, state); }
});
const proofBegan = performance.now();
const proofRows = [];
async function proofStep(name, run, inspect) {
  const began = performance.now();
  try {
    const result = await run();
    const row = { operation: name, success: true, duration_ms: Math.round(performance.now() - began), ...inspect(result) };
    proofRows.push(row);
    process.stdout.write(`${JSON.stringify(row)}\n`);
    return result;
  } catch (error) {
    const row = { operation: name, success: false, duration_ms: Math.round(performance.now() - began),
      error_code: error.code || error.name, status: error.statusCode || null, upstream_status: error.upstreamStatus || null,
      ...(error.membershipEntryState ? { membership_entry_state: error.membershipEntryState } : {}),
      ...(error.publicMessage ? { reason: error.message } : {}) };
    proofRows.push(row);
    process.stdout.write(`${JSON.stringify(row)}\n`);
    return null;
  }
}

process.stdout.write(`${JSON.stringify({ phase: 'starting_new_batch_implementation_proof', kind: proofKind, requested_ids: proofLimit })}\n`);
const proofCollection = await proofStep('new_web_id_collector', () => proofService.collectIds({
  userId: proofSubject, kind: proofKind, limit: proofLimit, customerId: 'internal-batch-proof'
}), (result) => ({ returned_ids: result.count, unique_ids: new Set(result.ids).size,
  upstream_requests: result.upstream_requests, billing_units: result.billing_units,
  has_continuation: Boolean(result.next_cursor) }));

if (proofCollection?.ids.length >= 100 && !followingOnly) {
  const selected = proofCollection.ids.slice(0, 100);
  await proofStep('new_web_100_profile_lookup', () => proofService.lookupProfiles(selected), (result) => ({
    returned_profiles: result.returned, requested_ids_matched_in_order: result.results.every((item, index) => item.id === selected[index] && item.user.id === selected[index]),
    profiles_with_follower_metrics: result.results.filter((item) => typeof item.user.followers_count === 'number').length,
    profiles_with_names: result.results.filter((item) => typeof item.user.name === 'string').length,
    upstream_requests: result.upstream_requests, billing_units: result.billing_units
  }));
  proofProfiles.clear();
  await proofStep('new_web_100_basic_profiles_without_cache', () => proofService.lookupProfiles(selected, { detail: 'basic' }), (result) => ({
    returned_profiles: result.returned,
    requested_ids_matched_in_order: result.results.every((item, index) => item.user.id === selected[index]),
    profiles_with_follower_metrics: result.results.filter((item) => typeof item.user.followers_count === 'number').length,
    upstream_requests: result.upstream_requests, billing_units: result.billing_units
  }));
  if (process.env.BATCH_WEB_PROOF_COLD_100 === 'true') {
    proofProfiles.clear();
    await proofStep('new_web_100_full_profiles_without_cache', () => proofService.lookupProfiles(selected), (result) => ({
      returned_profiles: result.returned,
      requested_ids_matched_in_order: result.results.every((item, index) => item.user.id === selected[index]),
      profiles_with_follower_metrics: result.results.filter((item) => typeof item.user.followers_count === 'number').length,
      upstream_requests: result.upstream_requests, billing_units: result.billing_units
    }));
  }
  await proofStep('new_web_public_relationship_batch', () => proofService.lookupRelationships('2244994945', selected.slice(0, relationshipLimit)), (result) => ({
    returned_relationships: result.count,
    known_followers_confirmed: result.relationships.filter((item) => item.followed_by === true).length,
    upstream_requests: result.upstream_requests, billing_units: result.billing_units
  }));
}
if (proofCollection?.next_cursor) await proofStep('buffered_cursor_continuation', () => proofService.collectIds({
  userId: proofSubject, kind: proofKind, limit: 1, cursor: proofCollection.next_cursor, customerId: 'internal-batch-proof'
}), (result) => ({ returned_ids: result.count, no_duplicate_with_previous_batch: !proofCollection.ids.includes(result.ids[0]),
  upstream_requests: result.upstream_requests, billing_units: result.billing_units }));
const proofMetrics = metricsSnapshot();
const proofHttpCalls = Object.entries(proofMetrics.counters)
  .filter(([key]) => key.startsWith('batch_x_web_requests_total'))
  .reduce((sum, [, count]) => sum + count, 0);
const proofReportedCalls = proofRows.filter((row) => row.success)
  .reduce((sum, row) => sum + (row.upstream_requests || 0), 0);
process.stdout.write(`${JSON.stringify({ completed_at: new Date().toISOString(),
  total_duration_ms: Math.round(performance.now() - proofBegan), operations: proofRows,
  observed_upstream_calls: proofHttpCalls, reported_upstream_calls: proofReportedCalls,
  upstream_accounting_matches: proofHttpCalls === proofReportedCalls,
  upstream_counts: Object.fromEntries(Object.entries(proofMetrics.counters).filter(([key]) => key.startsWith('batch_x_web_'))),
  upstream_latency: Object.fromEntries(Object.entries(proofMetrics.latencies).filter(([key]) => key.startsWith('batch_x_web_')))
})}\n`);
process.exit(proofRows.some((row) => !row.success) ? 1 : 0);
