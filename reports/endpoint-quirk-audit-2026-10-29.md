# Endpoint reliability audit — 2026-10-29 through 2026-10-30 (Europe/Istanbul)

Production gateway read verification: **58/58 read operations passed the sampled checks**. Follow/unfollow was not exercised. This is not a guarantee for every input.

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
- Staging: 116 positive samples, counts {"sampled_pass":58,"mixed_results":0,"not_verified":0,"action_unverified":1}. Includes alternate accounts/inputs; cached responses are labeled. The final one-line post-ID correction is additionally covered by regression and fresh staging checks.
- Customer RapidAPI gateway: 58 positive samples; counts {"sampled_pass":58,"mixed_results":0,"not_verified":0,"action_unverified":1}. The final audit uses unique cache keys to require fresh GET reads; errors and warnings are never converted into an all-clear.
- The **first** RapidAPI pass returned counts {"sampled_pass":57,"mixed_results":0,"not_verified":1,"action_unverified":1}; its follower-ID failure remains saved in endpoint-quirk-gateway-first-2026-10-29.jsonl. The later follower-header/classification fixes and final verification do not erase that failure event.
- No controlled latency improvement or sustained production capacity claim is made. Batch reads are bounded tests, not a throughput benchmark.
- **Unresolved upstream risk:** X's job-search dependency failure was intermittent. In one bounded diagnostic using the same query across 16 owned upstream slots, 8 returned that server error and 8 returned real jobs. These counts are diagnostic samples, not a credential-quality ranking or a future failure-rate estimate. The retry improves handling; it cannot guarantee X service availability.
- No new customer-authorized follow/unfollow roundtrip was performed. Existing action authorization/validation is not proof of a successful live write.
- **Unresolved infrastructure risk:** a standalone Redis connection reported the shared service's 500,000-request allowance exhausted and could stall initialization. The running API and staging reported readiness 200 and HTTP reads worked. This audit did not change Redis plans, credentials, quotas, security or billing policy. Readiness currently does not establish Redis availability.

## Per-operation gateway samples

| Operation | Outcome | Evidence |
| --- | --- | --- |
| /user/info | sampled_pass | 200, data_verified, 1 records, miss |
| /user/by-username | sampled_pass | 200, data_verified, 1 records, miss |
| /user/about | sampled_pass | 200, data_verified, 1 records, miss |
| /user/timeline | sampled_pass | 200, data_verified, 21 records, miss |
| /user/tweets | sampled_pass | 200, data_verified, 21 records, miss |
| /user/followers | sampled_pass | 200, data_verified, 70 records, miss |
| /user/verified-followers | sampled_pass | 200, data_verified, 20 records, miss |
| /user/followers-ids | sampled_pass | 200, data_verified, 20 records, miss |
| /user/following | sampled_pass | 200, data_verified, 70 records, miss |
| /user/followings | sampled_pass | 200, data_verified, 70 records, miss |
| /user/following-ids | sampled_pass | 200, data_verified, 20 records, miss |
| /user/replies | sampled_pass | 200, data_verified, 27 records, miss |
| /user/replies-v2 | sampled_pass | 200, data_verified, 27 records, miss |
| /user/media | sampled_pass | 200, data_verified, 16 records, bypass |
| /user/highlights | sampled_pass | 200, data_verified, 20 records, miss |
| /tweet/info | sampled_pass | 200, data_verified, 1 records, miss |
| /post/details-v2 | sampled_pass | 200, data_verified, 1 records, miss |
| /posts/details-by-ids | sampled_pass | 200, data_verified, 2 records, miss |
| /posts/details-by-ids-v2 | sampled_pass | 200, data_verified, 2 records, miss |
| /tweet/thread | sampled_pass | 200, data_verified, 1 records, miss |
| /post/comments | sampled_pass | 200, data_verified, 1 records, miss |
| /post/comments-v2 | sampled_pass | 200, data_verified, 1 records, miss |
| /post/quotes | sampled_pass | 200, data_verified, 23 records, miss |
| /tweet/retweets | sampled_pass | 200, data_verified, 19 records, miss |
| /post/retweets | sampled_pass | 200, data_verified, 19 records, miss |
| /tweet/media | sampled_pass | 200, data_verified, 1 records, miss |
| /posts/media | sampled_pass | 200, data_verified, 1 records, miss |
| /media/download | sampled_pass | 302, redirect_verified, - records, uncached |
| /search | sampled_pass | 200, data_verified, 19 records, bypass |
| /explore/search-twitter | sampled_pass | 200, data_verified, 17 records, bypass |
| /explore/search-twitter-v2 | sampled_pass | 200, data_verified, 20 records, bypass |
| /explore/search-twitter-v3 | sampled_pass | 200, data_verified, 20 records, bypass |
| /explore/autocomplete | sampled_pass | 200, data_verified, 9 records, bypass |
| /trends | sampled_pass | 200, data_verified, 9 records, miss |
| /trends/by-location | sampled_pass | 200, data_verified, 9 records, miss |
| /trends/locations | sampled_pass | 200, data_verified, 471 records, miss |
| /community/explore | sampled_pass | 200, data_verified, 3 records, miss |
| /community/popular | sampled_pass | 200, data_verified, 3 records, miss |
| /community/posts | sampled_pass | 200, data_verified, 49 records, miss |
| /community/timeline | sampled_pass | 200, data_verified, 49 records, miss |
| /community/tweets | sampled_pass | 200, data_verified, 49 records, miss |
| /community/search | sampled_pass | 200, data_verified, 10 records, bypass |
| /community/about | sampled_pass | 200, data_verified, 1 records, miss |
| /community/details | sampled_pass | 200, data_verified, 1 records, miss |
| /list/search | sampled_pass | 200, data_verified, 18 records, miss |
| /list/details | sampled_pass | 200, data_verified, 1 records, miss |
| /list/timeline | sampled_pass | 200, data_verified, 184 records, miss |
| /list/members | sampled_pass | 200, data_verified, 20 records, miss |
| /list/followers | sampled_pass | 200, data_verified, 19 records, miss |
| /explore/page | sampled_pass | 200, data_verified, 22 records, miss |
| /timeline/home | sampled_pass | 200, data_verified, 86 records, miss |
| /jobs/locations | sampled_pass | 200, data_verified, 25 records, miss |
| /jobs/search | sampled_pass | 200, data_verified, 22 records, miss |
| /jobs/details | sampled_pass | 200, data_verified, 1 records, miss |
| /live/capabilities | sampled_pass | 200, catalog_verified, 41 records, uncached |
| /batch/follow-ids | sampled_pass | 200, data_verified, 2548 records, uncached |
| /batch/users-by-ids | sampled_pass | 200, data_verified, 100 records, uncached |
| /batch/relationships | sampled_pass | 200, data_verified, 100 records, uncached |
| /account/follow-action | action_unverified |  |

Redacted details: endpoint-quirk-baseline-2026-10-29.jsonl, endpoint-quirk-staging-final-2026-10-29.jsonl, endpoint-quirk-gateway-final-2026-10-29.jsonl. Reports contain status, shape/identity verdicts and counts, not credentials or returned user/post records.
