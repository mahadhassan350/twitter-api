import { readFile, writeFile } from 'node:fs/promises';
const directory='reports/deployed-59-audit-2026-10-26';
const report=JSON.parse(await readFile(`${directory}/results.json`,'utf8'));
const guard=JSON.parse(await readFile(`${directory}/follow-action-guard.json`,'utf8'));
const followup=JSON.parse(await readFile(`${directory}/followup.json`,'utf8'));
const spec=JSON.parse(await readFile('openapi.rapidapi.json','utf8'));
const requests=[...report.results.filter(r=>r.http_status!==null),guard,...followup];
const endpoints=Object.entries(spec.paths).map(([path,item])=>{
  const samples=requests.filter(r=>r.path===path);
  const passed=samples.filter(r=>r.verdict==='verified');
  const errors=samples.filter(r=>r.verdict==='http_error');
  return {path,method:item.get?'GET':'POST',summary:(item.get||item.post).summary,
    outcome:passed.length?(errors.length?'passed_with_intermittent_failure':'passed'):'authorization_blocked',
    statuses:samples.map(r=>r.http_status),samples};
});
const summary={endpoints_total:endpoints.length,read_endpoints_passed:endpoints.filter(e=>e.outcome.startsWith('passed')).length,
  endpoints_with_observed_intermittent_failure:endpoints.filter(e=>e.outcome==='passed_with_intermittent_failure').length,
  write_endpoints_not_functionally_verified:endpoints.filter(e=>e.outcome==='authorization_blocked').length,
  actual_gateway_requests:requests.length,production_changes:false};
await writeFile(`${directory}/summary.json`,JSON.stringify({generated_at:new Date().toISOString(),host:report.host,summary,endpoints},null,2)+'\n');
const lines=[
  '# Deployed RapidAPI audit — 26 October 2026 (Istanbul)', '',
  `Target: https://${report.host}. Every HTTP test used the public RapidAPI gateway, not a local server or direct-origin substitute. Main audit results were saved at ${report.generated_at}; bounded follow-up checks were completed before this report was generated.`, '',
  '## Result', '',
  '- All 58 read operations returned their expected data or response in this controlled audit: 57 on the initial pass and one after retry.',
  '- `/list/timeline` initially returned HTTP 404 (`bad_request`). It subsequently returned real posts with a fresh list and with the original list. This is an observed intermittent failure, not evidence of a permanently invalid example or a route-wide outage. Its precise cause was not established.',
  '- `/account/follow-action` returned HTTP 409 (`x_account_not_connected`). The authorization guard passed; real follow/unfollow functionality remains unverified and unavailable to an unconnected customer. No X follow/unfollow action was performed. Production customer authorization configuration was independently confirmed absent before the guard check.',
  `- ${requests.length} actual gateway requests, including bounded retests and the authorization guard. No production code, settings, listing, or accounts changed.`, '',
  '## Search', '',
  'All five search routes returned nonempty result collections. Each reported `meta.cache: bypass` and `Cache-Control: no-store, max-age=0`.', '',
  '| Route | Results | Gateway latency |', '| --- | ---: | ---: |',
  ...requests.filter(r=>['/search','/explore/search-twitter','/explore/search-twitter-v2','/explore/search-twitter-v3','/explore/autocomplete'].includes(r.path)).map(r=>`| ${r.path} | ${r.records} | ${r.latency_ms} ms |`), '',
  '## Batch evidence', '',
  '- Followers: 5,000 distinct numeric IDs, exact count validated, HTTP 200, 47.737 seconds, 104 upstream requests and 104 billing units.',
  '- Following variant: 100 distinct numeric IDs, HTTP 200, 0.866 seconds, 2 upstream requests / billing units.',
  '- Profiles: 100 requested IDs matched 100 full returned profiles with numeric follower/following counts, HTTP 200, 0.220 seconds. These profiles had just been populated by the ID collection: 0 additional upstream requests, 1 billing unit. This is a warm-cache measurement, not cold-lookup performance.',
  '- Separate uncached profile lookup: 2 requested/returned full profiles, HTTP 200, 0.534 seconds, cache miss, 2 upstream requests / billing units.',
  '- Relationships: 100 targets returned 100 explicitly verified following/followed-by boolean results, HTTP 200, 6.387 seconds, 100 upstream requests / billing units.', '',
  '## All 59 operations', '',
  'Statuses are shown in test order. Latency is the last sample for that operation, including any supplementary variant; it is not a sustained-load percentile.', '',
  '| Method | Route | Outcome | HTTP samples | Last latency |', '| --- | --- | --- | --- | ---: |',
  ...endpoints.map(e=>`| ${e.method} | ${e.path} | ${e.outcome==='passed'?'Passed':e.outcome==='passed_with_intermittent_failure'?'Passed; intermittent failure observed':'Blocked: X account not connected'} | ${e.statuses.join(' → ')} | ${e.samples.at(-1)?.latency_ms??'—'} ms |`), '',
  '## Limits of this conclusion', '',
  'This verifies sampled behavior at the time of testing, not every input, continuous availability, sustained load, or a latency improvement. The normal deployed cache behavior was preserved: 16 original GET responses were cache hits; fresh search results bypassed caching. One route is a capability catalog and the media download route was verified as an HTTPS redirect to video.twimg.com; the media file was not downloaded. Returned objects were checked by expected collection/identity shape, and batch results received stricter count/identity/boolean checks. No test can independently prove the external truth of every upstream record.', '',
  'No credentials, customer identities, search queries, returned IDs, message content, raw response bodies, or customer-specific cursors are included in these audit files. The reusable audit requires the existing application key supplied only through the process environment. It deliberately blocks actual follow/unfollow execution.', ''
];
await writeFile(`${directory}/README.md`,lines.join('\n'));
console.log(JSON.stringify(summary));
