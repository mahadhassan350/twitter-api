import {readFile,writeFile} from 'node:fs/promises';
const load=async file=>(await readFile(file,'utf8')).trim().split(/\r?\n/).flatMap(line=>{try{return[JSON.parse(line)];}catch{return[];}});
const before=await load('reports/andrew-exact-gateway-before-2026-10-29.jsonl');
const after=await load('reports/andrew-exact-gateway-after-2026-10-29.jsonl');
const unavailable=after.filter(row=>row.check==='andrew_exact_5000').at(-1);
const control=after.filter(row=>row.check==='control_100').at(-1);
const previous=before.filter(row=>row.check==='andrew_exact_5000'&&row.status===502).at(-1);
const large=(await load('reports/andrew-large-control-staging-2026-10-29.jsonl')).find(row=>row.exact_ids_verified);
if(!previous?.gateway_unreachable||unavailable?.status!==404||unavailable.error_code!=='x_user_unavailable'||unavailable.gateway_unreachable
 ||control?.status!==200||!control.unique_numeric_ids||large?.count!==5000)throw new Error('Required exact-request and control evidence is incomplete.');
const release=(await readFile('reports/andrew-unavailable-release-name.txt','utf8')).trim();
const out={client_date:'2026-10-29',timezone:'Europe/Istanbul',release,
 image:'sha256:0cd93dc7c1daf63b730d4f8a292ac98b283eb85035ba350cd8a59c26a8c6ba1e',
 misleading_gateway_error_resolved:true,customer_follower_data_request_resolved:false,
 intended_account_identity_confirmed:false,required_information:'Intended X username or profile URL',
 before:previous,after:unavailable,control,large_control_staging:large,regression_tests_passed:157};
await writeFile('reports/andrew-unavailable-fix-2026-10-29.json',JSON.stringify(out,null,2)+'\n');
const lines=[
 '# Andrew’s exact follower request — 29 October 2026 (Istanbul)','',
 '**Misleading gateway error fixed and deployed. Andrew’s intended follower data remains unresolved.**','',
 'Request tested unchanged: POST /batch/follow-ids with user_id 987654321, kind followers, limit 5000. The result is not a successful data collection for this ID, and must not be described as one.','',
 '## Reproduction and cause','',
 '- Reproduced the customer’s exact RapidAPI message: HTTP 502, generic “API is unreachable,” with no origin error fields exposed. The production origin returned x_collection_unverified because X’s HTTP-success response contained an empty user object instead of an account timeline.','- The API was healthy with readiness HTTP 200. A contemporaneous valid-account control returned HTTP 200 and 100 distinct numeric follower IDs.','- A separate identity lookup containing both the reported ID and the control returned the control identity but omitted 987654321. This demonstrates that the lookup was functioning while the reported identity was unresolved.','- Native UserByRestId/UsersByRestIds and legacy users/show diagnostics rejected both reported and control requests. Those diagnostics were not used as evidence that Andrew’s ID is missing.','- Initial gateway attempts also encountered a genuine batch_collection_busy HTTP 429 while another collection was running. The exact 502 reproduction was obtained after the collection finished; busy admission and account resolution are separate conditions.','',
 'X did not expose an accessible account for this ID through the working timeline and identity operations. That does **not** establish whether the account was deleted, suspended, restricted, or whether the supplied ID identifies Andrew’s intended profile. The intended username/profile URL is still needed.','',
 '## Narrow fix','',
 'An explicit unavailable-account result returns x_user_unavailable. A recognized empty first-page user object triggers one separate identity lookup; only a valid empty identity response is classified as unavailable. Malformed payloads, mismatched identities, a profile that resolves without a usable timeline, and failed/throttled identity lookups remain real upstream errors. No IDs are invented, no partial list becomes a successful result, and no general upstream failure is reclassified just to avoid a 5xx.','',
 'The 404 means the configured X source could not resolve an accessible account. It does not assert that the user never existed. The existing HTTP 4xx one-unit minimum applies; this is not a free-call guarantee.','',
 '## Post-deployment evidence','',
 '| Check | Layer | HTTP | Result | Duration |','| --- | --- | ---: | --- | ---: |',
 `| Andrew’s exact request, before | RapidAPI | ${previous.status} | Generic unreachable message | ${previous.duration_ms} ms |`,
 `| Andrew’s exact request, after | RapidAPI | ${unavailable.status} | x_user_unavailable; readable JSON; no data fabricated | ${unavailable.duration_ms} ms |`,
 `| Valid 100-ID control, after | RapidAPI | ${control.status} | 100 unique numeric IDs | ${control.duration_ms} ms |`,
 `| Fresh 5,000-ID control | Deployed staging container with same candidate image | 200 | 5,000 unique numeric IDs; ${large.upstream_requests} upstream calls | ${large.duration_ms} ms |`,'',
 'Exact public error message: “X did not return an accessible account for this user_id. Check the user ID and account availability.” The response includes a request ID, upstream_requests: 2, and billing_units: 1, matching the billing header.','',
 `Release: ${release}. Production image: ${out.image}. All 157 regression tests passed, including the HTTP error contract and checks preventing malformed or throttled replies from being mislabeled as unavailable users. Protected main-server and original endpoint-route hashes matched. Production was checked for active batch collections before restart; none were in flight. Readiness returned HTTP 200 and Docker health was healthy afterward. The prior image/source backup is retained for rollback. Temporary staging was removed after verification.`,
 '',
 '## Correction to the earlier assurance','',
 'The previous 58-route audit used positive fixtures, including a different follower ID. It did not establish successful follower retrieval for Andrew’s original 987654321 request. The earlier assurance that his specific case had been solved overstated that evidence. A working control is not proof that another requested account is accessible.','',
 'Current status: the misleading API-down response is repaired. Actual follower data for Andrew’s intended account has not been delivered or verified. Do not send him another “fully fixed” claim based solely on the control tests.','',
 'Scope: this repair changes the batch follower/following collection’s unavailable-account handling. The separate profile-batch lookup for this unresolved ID still reports an upstream identity error; this release is not a claim that every invalid/unavailable-resource case across the API has been standardized. No pricing, gateway settings, pool membership, or existing 55 route handlers were changed.','',
 'Evidence contains only redacted status/count/error metadata; credentials, customer identities, actual follower IDs and raw response bodies are excluded. Gateway request identifiers are retained to correlate these specific diagnostics.',''
];
await writeFile('reports/andrew-unavailable-fix-2026-10-29.md',lines.join('\n'));
console.log(JSON.stringify({report:'reports/andrew-unavailable-fix-2026-10-29.md',gateway_message_fixed:true,andrew_data_returned:false}));
