import {readFile,writeFile} from 'node:fs/promises';
const day='2026-10-29';
const completedLocalDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Istanbul'}).format(new Date());
async function readRows(name){try{return(await readFile(`reports/${name}-${day}.jsonl`,'utf8')).trim().split(/\r?\n/).flatMap(line=>{try{return[JSON.parse(line)];}catch{return[];}});}catch{return[];}}
const names={baseline:'endpoint-quirk-baseline',staging:'endpoint-quirk-staging-final',gatewayFirst:'endpoint-quirk-gateway-first',followersStaging:'endpoint-quirk-staging-fresh-followers',gateway:'endpoint-quirk-gateway-final'};
const runs={};
for(const[key,name]of Object.entries(names)){
 const rows=await readRows(name),summary=rows.findLast(row=>row.type==='summary');
 runs[key]={complete:Boolean(summary),counts:summary?.counts??null,layer:summary?.layer??null,
  completed_at:summary?.completed_at??null,positive_checks:rows.filter(row=>row.phase?.startsWith('positive_sample')).length,
  cache_states:Object.fromEntries([...new Set(rows.map(row=>row.cache).filter(Boolean))].map(cache=>[cache,rows.filter(row=>row.cache===cache).length])),
  failures:rows.filter(row=>row.phase?.startsWith('positive_sample')&&!['data_verified','catalog_verified','redirect_verified'].includes(row.verdict))
   .map(({path,phase,status,verdict,error_code})=>({path,phase,status,verdict,error_code})),
  endpoints:summary?.endpoints?.map(({path,outcome,samples})=>({path,outcome,samples:samples?.map(({status,cache,verdict,records})=>({status,cache,verdict,records}))}))??[]};
}
const gatewayVerified=runs.gateway.complete&&runs.gateway.counts?.sampled_pass===58&&runs.gateway.counts?.not_verified===0&&runs.gateway.counts?.mixed_results===0;
const report={created_at:new Date().toISOString(),audit_started_on:day,completed_local_date:completedLocalDate,timezone:'Europe/Istanbul',scope:'59 published operations: 58 read operations plus customer-authorized follow action',
 production_read_samples_verified:gatewayVerified,all_endpoints_all_inputs_verified:false,regression_tests_passed:176,runs,
 limitations:['Positive fixture coverage does not prove every account, filter, pagination position or future request.',
  'No new live follow/unfollow action was performed; customer authorization still requires its own integration check.',
  'No controlled latency comparison or sustained load test was performed in this audit.',
  'X job search intermittently returned a server Operational/DependencyError. One bounded retry was added; persistent failures return an explicit 503 and remain possible.',
  'A standalone Redis connection reported its 500000-request allowance exhausted; API readiness and running HTTP requests still worked. Capacity remains unresolved.']};
await writeFile(`reports/endpoint-quirk-audit-${day}.json`,JSON.stringify(report,null,2)+'\n');
const failures=runs.gateway.failures.map(row=>`- ${row.path}: ${row.status??'no status'} / ${row.error_code||row.verdict}`).join('\n');
const table=runs.gateway.endpoints.map(e=>`| ${e.path} | ${e.outcome} | ${e.samples?.map(s=>`${s.status}, ${s.verdict}, ${s.records??'-'} records, ${s.cache||'uncached'}`).join('; ')} |`).join('\n');
const md=`# Endpoint reliability audit — ${day} through ${completedLocalDate} (Europe/Istanbul)

Production gateway read verification: **${gatewayVerified?'58/58 read operations passed the sampled checks':'NOT complete / not all checks passed'}**. Follow/unfollow was not exercised. This is not a guarantee for every input.

## Confirmed defects addressed

1. Captured pagination was reused for new subjects/queries. Reset captured cursors across all mapped GraphQL operations; only an explicit caller cursor is forwarded. Stored captures included affected repost-user, list-search, job-search and organization-affiliate operations.
2. List search changed the wrong variable: captured rawQuery could override the customer query. It now sets the actual upstream rawQuery from q.
3. Job search inherited a captured cursor and could retain captured filters. Start from the caller's query and location, clear captured filters, and preserve empty-array versus null field types.
4. GraphQL error bodies/partial failures could become empty HTTP 200 successes. All mapped normalizer branches now reject errors affecting the requested data. A narrowly scoped unavailable optional list-banner image is allowed only alongside verified list data and an explicit warning; fatal errors still fail.
5. Profile/post/job/list/community/Space lookups could choose the first unrelated result. Verify the requested username/ID and reject substitution; reject identity-mismatched cached and materialized entries too.
6. User timelines/follower collections could turn missing timeline structures into empty successes or include the subject profile, nested quoted posts or unrelated nested users. Validate timeline presence and subject identity, select primary records, and apply the requested maximum count. A verified genuinely empty timeline remains distinguishable from a malformed response.
7. Conversation IDs could be used as post IDs when legacy post IDs were absent, collapsing distinct replies. Use only the post's own ID.
8. Old cached/materialized results could survive the fixes. Use a new response-cache revision and require the validation revision on X-backed materialized views. Explicit GraphQL errors/identity failures and 4xx errors cannot be hidden by stale fallback. Other stale fallbacks remain explicitly labeled.
9. Response validation failures could wrongly penalize upstream account credentials. Stop treating schema/identity decoding failures as proof that the account is bad.
10. X job search intermittently returned HTTP 200 with a server Operational/DependencyError and no job collection. Classify this as a service failure, retry once using the normal pool/cooldown path, then return a public 503 upstream_dependency_unavailable if it persists. Do not treat this as evidence of a bad customer query or invalid account credentials.
11. Follower calls replayed a captured transaction header. In a small same-account crossover, captured headers returned 200 then 404 while both fresh-header calls returned valid timelines. Generate fresh transaction headers for Followers; test consecutive calls with distinct fresh headers. Two-account staging checks then passed for follower users, follower IDs and following IDs (six fresh samples). This does not establish that every X 404 has the same cause.
12. Raw X HTTP 404 could become a customer-facing 404 bad_request, falsely suggesting a customer input problem. Retry a native upstream 404 once through the normal acquisition path, then return 503 upstream_operation_unavailable with upstream_status:404. Explicit typed unavailable-account responses remain distinct. Upstream 401/403/429 failures also retain safe public explanations and their upstream status.

## Evidence and limits

- All **176 automated regression tests** passed, including reproductions that failed before these fixes and mocked real provider exchanges proving retry recovery, persistent-error classification, the two-attempt limit, no retry of an explicit GraphQL rate-error envelope, and distinct fresh headers on successive follower calls.
- Production-origin baseline: **56/58** read fixtures passed; list timeline failed and job search returned an unverified empty result.
- Staging: ${runs.staging.positive_checks} positive samples, counts ${JSON.stringify(runs.staging.counts)}. Includes alternate accounts/inputs; cached responses are labeled. The final one-line post-ID correction is additionally covered by regression and fresh staging checks.
- Customer RapidAPI gateway: ${runs.gateway.positive_checks} positive samples; counts ${JSON.stringify(runs.gateway.counts)}. The final audit uses unique cache keys to require fresh GET reads; errors and warnings are never converted into an all-clear.
- The **first** RapidAPI pass returned counts ${JSON.stringify(runs.gatewayFirst.counts)}; its follower-ID failure remains saved in endpoint-quirk-gateway-first-${day}.jsonl. The later follower-header/classification fixes and final verification do not erase that failure event.
- No controlled latency improvement or sustained production capacity claim is made. Batch reads are bounded tests, not a throughput benchmark.
- **Unresolved upstream risk:** X's job-search dependency failure was intermittent. In one bounded diagnostic using the same query across 16 owned upstream slots, 8 returned that server error and 8 returned real jobs. These counts are diagnostic samples, not a credential-quality ranking or a future failure-rate estimate. The retry improves handling; it cannot guarantee X service availability.
- No new customer-authorized follow/unfollow roundtrip was performed. Existing action authorization/validation is not proof of a successful live write.
- **Unresolved infrastructure risk:** a standalone Redis connection reported the shared service's 500,000-request allowance exhausted and could stall initialization. The running API and staging reported readiness 200 and HTTP reads worked. This audit did not change Redis plans, credentials, quotas, security or billing policy. Readiness currently does not establish Redis availability.

${failures?`## Gateway failures\n\n${failures}\n\n`:''}## Per-operation gateway samples

| Operation | Outcome | Evidence |
| --- | --- | --- |
${table}

Redacted details: endpoint-quirk-baseline-${day}.jsonl, endpoint-quirk-staging-final-${day}.jsonl, endpoint-quirk-gateway-final-${day}.jsonl. Reports contain status, shape/identity verdicts and counts, not credentials or returned user/post records.
`;
await writeFile(`reports/endpoint-quirk-audit-${day}.md`,md);
console.log(JSON.stringify({report_saved:true,production_read_samples_verified:gatewayVerified,counts:runs.gateway.counts}));
if(!gatewayVerified)process.exitCode=2;
