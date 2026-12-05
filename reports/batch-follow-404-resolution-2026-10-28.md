# Batch follower 404 and list termination fix

Production verification completed at 2026-10-28T21:25:45.984Z. Times below are recorded UTC evidence timestamps.

## Reported request and diagnosis

The customer submitted POST /batch/follow-ids with user_id 335359445, kind followers, limit 5000. Request req-1wy failed with x_operation_rejected after two upstream HTTP 404 responses and zero billing units. The exact request was reproduced against the deployed origin, and a known public control account also failed with upstream 404. A profile lookup verified the reported ID. The request body was valid.

Fresh X web-definition discovery succeeded where the cached request context failed. The batch provider now forces discovery refresh on a bounded retry after upstream 404. A controlled isolated live probe intentionally used a stale query ID: first upstream status 404, retry status 200, two actual data attempts, 70 verified membership entries. Persistent rejection remains a failure; 429 is not immediately retried.

After that fix, the full reported collection exposed a separate x_pagination_stalled failure. A bounded live pagination diagnostic found 2,547 unique membership IDs over 52 populated pages, followed by an empty page with a zero-boundary bottom cursor. The parser now recognizes that empty boundary as list exhaustion. Initial responses also contain Top and Bottom termination instructions alongside a valid continuation; these instructions must not prematurely truncate a populated list. Short populated pages and unexplained empty pages do not automatically complete a collection.

## Final live results

| Layer / request | HTTP | Unique numeric IDs | Time | Upstream calls | Reported billing units | List exhausted |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Isolated staging, reported ID, limit 5000 | 200 | 2547 | 52.320 s | 53 | 53 | true |
| Production public HTTPS origin, reported ID, limit 5000 | 200 | 2547 | 52.321 s | 53 | 53 | true |
| Production public HTTPS origin, control ID 11348282, limit 100 | 200 | 100 | 1.961 s | 2 | 2 | false |

The returned arrays were checked for count consistency, numeric IDs and uniqueness. Successful responses included Cache-Control no-store, max-age=0. The profile counter was 2,555 for the reported account; this test does not explain why eight profile-count entries were not exposed by X's membership list. No IDs were fabricated to reach 5,000. The limit is a maximum.

The authenticated RapidAPI gateway was not retested: these measurements used the deployed public HTTPS origin with existing proxy authentication. Header/body billing values agree; this does not establish actual RapidAPI subscription-quota deduction.

## Release and checks

Deployed image: social-data-api:batch-reliability-20261028-171500, sha256:05c965c327d3c741616dd99a5aae2d9b4c86b3c0ddbf93f0c5d7887a8b52d5c4. Prior production image retained for rollback. Hash comparisons confirmed the main server and original 55 endpoint route implementations were unchanged. All 137 regression tests passed. Production readiness returned HTTP 200 and Docker health was healthy after deployment. Temporary staging is removed after verification.

This narrowly resolves the observed batch-definition and finite-list pagination failures. It is not proof that all endpoints or future upstream conditions cannot fail. Previously recorded shared-cache capacity issues and cross-resume billing accounting were not changed by this release. No customer identities, credentials, returned follower IDs, opaque cursors, or raw metrics are included here.
