import {readFile,writeFile} from 'node:fs/promises';
const root='reports/deployed-semantic-audit-2026-10-29';
const load=async suffix=>(await readFile(root+suffix+'.jsonl','utf8')).trim().split(/\r?\n/).map(JSON.parse);
const first=await load(''),followup=await load('-followup'),diagnostics=await load('-diagnostics');
const summary=first.find(r=>r.type==='summary');
if(!summary||summary.endpoints_total!==59)throw new Error('Complete 59-operation primary audit required.');
const endpoints=summary.endpoints.map(endpoint=>{
  const later=followup.filter(r=>r.path===endpoint.path&&r.phase?.startsWith('positive_sample'));
  const samples=later.length?later:endpoint.samples;
  const verdicts=samples.map(r=>r.verdict);
  const outcome=endpoint.path==='/account/follow-action'?'action_unverified'
    :verdicts.includes('identity_mismatch')?'identity_mismatch'
    :verdicts.includes('response_quality_issue')?'response_quality_issue'
    :verdicts.includes('empty_unverified')?'empty_unverified'
    :samples.length&&verdicts.every(v=>['data_verified','catalog_verified','redirect_verified'].includes(v))?'sampled_pass':'not_verified';
  return {path:endpoint.path,outcome,samples,primary_samples:endpoint.samples,
    ...(endpoint.path==='/jobs/locations'?{fixture_warning:'Published job-title example returned no locations. City queries returned 10 and 11 named locations. Earlier empty observations remain in primary_samples.'}:{})};
});
const counts=Object.fromEntries([...new Set(endpoints.map(e=>e.outcome))].map(v=>[v,endpoints.filter(e=>e.outcome===v).length]));
const output={client_date:'2026-10-29',timezone:'Europe/Istanbul',primary_completed_at:summary.completed_at,
  followup_completed_at:followup.find(r=>r.type==='summary')?.completed_at,layer:'production_origin_https',gateway_verified:false,
  production_changes:false,all_endpoints_verified:false,counts,endpoints,
  primary_http_checks:first.filter(r=>r.type==='probe').length,primary_input_validation_checks:first.filter(r=>r.phase==='missing_required_input').length,
  primary_input_validation_failures:first.filter(r=>r.verdict==='validation_failed').length,diagnostics};
await writeFile(root+'-summary.json',JSON.stringify(output,null,2)+'\n');
const lines=[
 '# Deployed endpoint audit — 29 October 2026 (Istanbul)','',
 '**All endpoints working: not established. No production changes were made during this audit.**','',
 'Every one of the 59 published operations was addressed. The main audit made 168 HTTP checks: two positive samples for each of 58 read operations, 51 missing-input checks, and one safe authorization-guard check. Positive samples checked IDs, requested-set membership, actual content, expected collections, uniqueness, explicit relationship flags, and batch billing-header/body agreement. Follow-up requests investigated every flagged category.','',
 'Tests used the deployed public HTTPS origin with existing proxy authentication. They were not local mocks. The available RapidAPI browser was signed out and no existing gateway key was found in the project or the supplied HAR, so authenticated customer-gateway behavior and actual quota deduction remain unverified.','',
 '## Findings','',
 ...Object.entries(counts).map(([k,v])=>`- ${k}: ${v} operations.`),'',
 '- Both `/posts/details-by-ids` variants returned HTTP 200 but omitted a requested ID. In the first sample, an unrequested post appeared instead. The second independent fixture also missed part of the requested set. Runtime template inspection confirmed the singular `TweetResultByRestId` fallback is selected despite receiving multiple IDs. The normalizer recursively collects nested posts without filtering to the requested set. These are unresolved defects; no success claim is made for these routes.','',
 '- `/community/posts`, `/community/timeline`, `/community/tweets`, `/list/timeline`, `/explore/page`, and `/timeline/home` return real posts, but sampled mixed collections also contained extra malformed user cards with nonnumeric IDs and missing usernames. For example, follow-up community lists contained 32 actual posts and 3 invalid extra cards; list timeline contained 129 posts and 3 invalid cards; home contained 43 posts and 6 invalid cards. Explore sometimes passed and later contained 1 invalid extra card. These are response-quality defects, not total route outages.','',
 '- `/community/search` returned HTTP 200 with no community records for the documented example and two additional common-topic fixtures. This does not prove X has no matching communities or that the endpoint works. The configured operation is `CommunitiesExploreTimeline`; the correct query operation/response decoding needs investigation.','',
 '- `/jobs/locations` returned empty for the published job-title example. City queries returned 10 and 11 named locations and passed the stricter checks. The example/parameter guidance needs correction; an empty job-title lookup is not evidence that all location requests fail.','',
 '- `/account/follow-action`: malformed input correctly returned HTTP 400; the demonstrably unconnected synthetic customer returned HTTP 409 `x_account_not_connected`. No follow/unfollow was performed. Actual authorized action functionality remains unverified and cannot be described as working based on this guard.','',
 '## Batch and search','',
 '- Batch follower collection: reported account returned 2,547 unique IDs in 52.588 seconds, 53 upstream calls/billing units. A separate large account returned exactly 5,000 unique IDs in 106.436 seconds, 107 upstream calls/billing units. Smaller results require confirmed list exhaustion.','- Batch profiles: two batches each returned all 100 requested identities; full and basic variants were exercised.','- Batch relationships: two batches each returned 100 requested targets with explicit following/followed-by booleans and matching source; each reported 100 upstream calls/units.','- Additional following/cursor check: two 100-ID pages passed numeric-ID and uniqueness checks with zero overlap, continuing cursors, and matching billing headers.','- All five search routes returned nonempty, structurally valid results in both positive samples, with cache bypass and no-store headers. This is sampled evidence, not a guarantee for every future query.','- All 51 primary missing-input checks returned the expected HTTP 400.','',
 '## How false positives are prevented','',
 'The reusable `scripts/auditDeployedSemantics.js` validator rejects error bodies, source-only placeholders, unexplained empty collections, wrong IDs, incomplete requested sets, duplicate batch IDs, malformed mixed cards, and inconsistent batch billing headers. A successful HTTP status alone never earns a data pass. The script labels cache hits, keeps earlier failures, marks untested actions explicitly, emits `all_endpoints_verified`, and exits with code 2 when full verification is incomplete. Five dedicated regression cases exercise these distinctions; all 142 project tests passed after the final changes. Production remained on the same image, reported healthy, and returned HTTP 200 from readiness after the audit.','',
 'The first audit validator assumed mixed community/timeline arrays contained only posts. Follow-up diagnostics established their documented mixed-card shape; the validator was corrected to accept valid posts and user/entity cards, and fresh tests still detected malformed extra cards. Original raw verdicts are retained for transparency rather than silently rewritten.','',
 '## Endpoint evidence','',
 '| Route | Outcome | Latest sample HTTP statuses | Latest sample durations |','| --- | --- | --- | --- |',
 ...endpoints.map(e=>`| ${e.path} | ${e.outcome} | ${e.samples.map(r=>r.status).join(', ')||'Guard 409; action untested'} | ${e.samples.map(r=>r.duration_ms+' ms').join(', ')||'—'} |`),'',
 'Samples include normal cache behavior and are not sustained-load percentiles or proof of current upstream availability for each cached alias. No response bodies, customer identities, returned IDs, queries, credentials or cursors are saved. This audit changes no deployed endpoint, listing, pricing, account, or scheduled monitor. Earlier instructions to preserve the original 55 implementations remain respected.',''
];
await writeFile(root+'.md',lines.join('\n'));
console.log(JSON.stringify({all_endpoints_verified:false,counts,report:root+'.md'}));
