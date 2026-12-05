# Deployed endpoint audit — 29 October 2026 (Istanbul)

**All endpoints working: not established. No production changes were made during this audit.**

Every one of the 59 published operations was addressed. The main audit made 168 HTTP checks: two positive samples for each of 58 read operations, 51 missing-input checks, and one safe authorization-guard check. Positive samples checked IDs, requested-set membership, actual content, expected collections, uniqueness, explicit relationship flags, and batch billing-header/body agreement. Follow-up requests investigated every flagged category.

Tests used the deployed public HTTPS origin with existing proxy authentication. They were not local mocks. The available RapidAPI browser was signed out and no existing gateway key was found in the project or the supplied HAR, so authenticated customer-gateway behavior and actual quota deduction remain unverified.

## Findings

- sampled_pass: 49 operations.
- identity_mismatch: 2 operations.
- response_quality_issue: 6 operations.
- empty_unverified: 1 operations.
- action_unverified: 1 operations.

- Both `/posts/details-by-ids` variants returned HTTP 200 but omitted a requested ID. In the first sample, an unrequested post appeared instead. The second independent fixture also missed part of the requested set. Runtime template inspection confirmed the singular `TweetResultByRestId` fallback is selected despite receiving multiple IDs. The normalizer recursively collects nested posts without filtering to the requested set. These are unresolved defects; no success claim is made for these routes.

- `/community/posts`, `/community/timeline`, `/community/tweets`, `/list/timeline`, `/explore/page`, and `/timeline/home` return real posts, but sampled mixed collections also contained extra malformed user cards with nonnumeric IDs and missing usernames. For example, follow-up community lists contained 32 actual posts and 3 invalid extra cards; list timeline contained 129 posts and 3 invalid cards; home contained 43 posts and 6 invalid cards. Explore sometimes passed and later contained 1 invalid extra card. These are response-quality defects, not total route outages.

- `/community/search` returned HTTP 200 with no community records for the documented example and two additional common-topic fixtures. This does not prove X has no matching communities or that the endpoint works. The configured operation is `CommunitiesExploreTimeline`; the correct query operation/response decoding needs investigation.

- `/jobs/locations` returned empty for the published job-title example. City queries returned 10 and 11 named locations and passed the stricter checks. The example/parameter guidance needs correction; an empty job-title lookup is not evidence that all location requests fail.

- `/account/follow-action`: malformed input correctly returned HTTP 400; the demonstrably unconnected synthetic customer returned HTTP 409 `x_account_not_connected`. No follow/unfollow was performed. Actual authorized action functionality remains unverified and cannot be described as working based on this guard.

## Batch and search

- Batch follower collection: reported account returned 2,547 unique IDs in 52.588 seconds, 53 upstream calls/billing units. A separate large account returned exactly 5,000 unique IDs in 106.436 seconds, 107 upstream calls/billing units. Smaller results require confirmed list exhaustion.
- Batch profiles: two batches each returned all 100 requested identities; full and basic variants were exercised.
- Batch relationships: two batches each returned 100 requested targets with explicit following/followed-by booleans and matching source; each reported 100 upstream calls/units.
- Additional following/cursor check: two 100-ID pages passed numeric-ID and uniqueness checks with zero overlap, continuing cursors, and matching billing headers.
- All five search routes returned nonempty, structurally valid results in both positive samples, with cache bypass and no-store headers. This is sampled evidence, not a guarantee for every future query.
- All 51 primary missing-input checks returned the expected HTTP 400.

## How false positives are prevented

The reusable `scripts/auditDeployedSemantics.js` validator rejects error bodies, source-only placeholders, unexplained empty collections, wrong IDs, incomplete requested sets, duplicate batch IDs, malformed mixed cards, and inconsistent batch billing headers. A successful HTTP status alone never earns a data pass. The script labels cache hits, keeps earlier failures, marks untested actions explicitly, emits `all_endpoints_verified`, and exits with code 2 when full verification is incomplete. Five dedicated regression cases exercise these distinctions; all 142 project tests passed after the final changes. Production remained on the same image, reported healthy, and returned HTTP 200 from readiness after the audit.

The first audit validator assumed mixed community/timeline arrays contained only posts. Follow-up diagnostics established their documented mixed-card shape; the validator was corrected to accept valid posts and user/entity cards, and fresh tests still detected malformed extra cards. Original raw verdicts are retained for transparency rather than silently rewritten.

## Endpoint evidence

| Route | Outcome | Latest sample HTTP statuses | Latest sample durations |
| --- | --- | --- | --- |
| /user/info | sampled_pass | 200, 200 | 483 ms, 207 ms |
| /user/by-username | sampled_pass | 200, 200 | 32 ms, 29 ms |
| /user/about | sampled_pass | 200, 200 | 33 ms, 9 ms |
| /user/timeline | sampled_pass | 200, 200 | 869 ms, 566 ms |
| /user/tweets | sampled_pass | 200, 200 | 36 ms, 9 ms |
| /user/followers | sampled_pass | 200, 200 | 565 ms, 479 ms |
| /user/verified-followers | sampled_pass | 200, 200 | 326 ms, 485 ms |
| /user/followers-ids | sampled_pass | 200, 200 | 250 ms, 208 ms |
| /user/following | sampled_pass | 200, 200 | 548 ms, 817 ms |
| /user/followings | sampled_pass | 200, 200 | 37 ms, 12 ms |
| /user/following-ids | sampled_pass | 200, 200 | 877 ms, 528 ms |
| /user/replies | sampled_pass | 200, 200 | 1100 ms, 529 ms |
| /user/replies-v2 | sampled_pass | 200, 200 | 34 ms, 11 ms |
| /user/media | sampled_pass | 200, 200 | 424 ms, 491 ms |
| /user/highlights | sampled_pass | 200, 200 | 601 ms, 562 ms |
| /tweet/info | sampled_pass | 200, 200 | 1212 ms, 958 ms |
| /post/details-v2 | sampled_pass | 200, 200 | 9 ms, 32 ms |
| /posts/details-by-ids | identity_mismatch | 200, 200 | 359 ms, 307 ms |
| /posts/details-by-ids-v2 | identity_mismatch | 200, 200 | 32 ms, 30 ms |
| /tweet/thread | sampled_pass | 200, 200 | 1194 ms, 1112 ms |
| /post/comments | sampled_pass | 200, 200 | 35 ms, 32 ms |
| /post/comments-v2 | sampled_pass | 200, 200 | 35 ms, 10 ms |
| /post/quotes | sampled_pass | 200, 200 | 1110 ms, 1014 ms |
| /tweet/retweets | sampled_pass | 200, 200 | 349 ms, 314 ms |
| /post/retweets | sampled_pass | 200, 200 | 30 ms, 32 ms |
| /tweet/media | sampled_pass | 200, 200 | 1246 ms, 5 ms |
| /posts/media | sampled_pass | 200, 200 | 32 ms, 30 ms |
| /media/download | sampled_pass | 302, 302 | 31 ms, 6 ms |
| /search | sampled_pass | 200, 200 | 1600 ms, 1291 ms |
| /explore/search-twitter | sampled_pass | 200, 200 | 694 ms, 1023 ms |
| /explore/search-twitter-v2 | sampled_pass | 200, 200 | 830 ms, 781 ms |
| /explore/search-twitter-v3 | sampled_pass | 200, 200 | 317 ms, 353 ms |
| /explore/autocomplete | sampled_pass | 200, 200 | 213 ms, 200 ms |
| /trends | sampled_pass | 200, 200 | 826 ms, 558 ms |
| /trends/by-location | sampled_pass | 200, 200 | 661 ms, 650 ms |
| /trends/locations | sampled_pass | 200, 200 | 274 ms, 30 ms |
| /community/explore | sampled_pass | 200, 200 | 697 ms, 728 ms |
| /community/popular | sampled_pass | 200, 200 | 34 ms, 30 ms |
| /community/posts | response_quality_issue | 200, 200 | 1402 ms, 35 ms |
| /community/timeline | response_quality_issue | 200, 200 | 36 ms, 34 ms |
| /community/tweets | response_quality_issue | 200, 200 | 10 ms, 33 ms |
| /community/search | empty_unverified | 200, 200 | 342 ms, 30 ms |
| /community/about | sampled_pass | 200, 200 | 307 ms, 296 ms |
| /community/details | sampled_pass | 200, 200 | 30 ms, 30 ms |
| /list/search | sampled_pass | 200, 200 | 757 ms, 31 ms |
| /list/details | sampled_pass | 200, 200 | 307 ms, 298 ms |
| /list/timeline | response_quality_issue | 200, 200 | 1272 ms, 47 ms |
| /list/members | sampled_pass | 200, 200 | 553 ms, 577 ms |
| /list/followers | sampled_pass | 200, 200 | 434 ms, 367 ms |
| /explore/page | response_quality_issue | 200, 200 | 657 ms, 9 ms |
| /timeline/home | response_quality_issue | 200, 200 | 2053 ms, 37 ms |
| /jobs/locations | sampled_pass | 200, 200 | 7 ms, 32 ms |
| /jobs/search | sampled_pass | 200, 200 | 413 ms, 5 ms |
| /jobs/details | sampled_pass | 200, 200 | 308 ms, 319 ms |
| /live/capabilities | sampled_pass | 200, 200 | 6 ms, 32 ms |
| /batch/follow-ids | sampled_pass | 200, 200 | 52588 ms, 106436 ms |
| /batch/users-by-ids | sampled_pass | 200, 200 | 2853 ms, 1981 ms |
| /batch/relationships | sampled_pass | 200, 200 | 6276 ms, 6302 ms |
| /account/follow-action | action_unverified | Guard 409; action untested | — |

Samples include normal cache behavior and are not sustained-load percentiles or proof of current upstream availability for each cached alias. No response bodies, customer identities, returned IDs, queries, credentials or cursors are saved. This audit changes no deployed endpoint, listing, pricing, account, or scheduled monitor. Earlier instructions to preserve the original 55 implementations remain respected.
