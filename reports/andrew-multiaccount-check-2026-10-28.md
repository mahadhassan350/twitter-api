# Fresh multi-account follower-ID check — 28 October 2026

HTTP tests completed at 14:30:56 UTC (17:30:56 Istanbul). Runtime account-pool snapshot taken at 14:33:47 UTC.

## Conclusion

The earlier successful 5,000-ID control call was insufficient to establish reliability across accounts and successive large requests. Three different public accounts passed fresh 100-ID requests, but their subsequent 5,000-ID requests failed with an explicit upstream X HTTP 429. Large batches are not reliably completing under the observed throttling conditions. These failures must not be attributed to invalid customer IDs.

## Method and results

These tests used the deployed production HTTP routes and real X upstream traffic. The RapidAPI browser session was signed out; the public gateway was not independently retested in this run. No deployed files or configuration changed.

Each public account was first resolved through `/user/info`. NASA, github and OpenAI all returned verified matching identities with `meta.cache: miss`.

Every `/batch/follow-ids` request started without a cursor. Inspection of the deployed collector confirmed that it fetches GraphQL pages, does not read the profile cache for collection results, and reads buffered cursor entries only when a cursor is supplied. All collection responses included `Cache-Control: no-store, max-age=0`.

| Public test account | Requested IDs | HTTP | Verified IDs returned | Duration | Live upstream requests reported | Error |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| NASA | 100 | 200 | 100 distinct numeric IDs | 1,179 ms | 2 | — |
| github | 100 | 200 | 100 distinct numeric IDs | 933 ms | 2 | — |
| OpenAI | 100 | 200 | 100 distinct numeric IDs | 866 ms | 2 | — |
| NASA | 5,000 | 429 | No successful batch returned | 38,176 ms | Not returned on failure | `x_rate_limited`, upstream 429 |
| github | 5,000 | 429 | No successful batch returned | 39 ms | Not returned on failure | `x_rate_limited`, upstream 429 |
| OpenAI | 5,000 | 429 | No successful batch returned | 41 ms | Not returned on failure | `x_rate_limited`, upstream 429 |

Andrew's exact request was also rechecked after these failures and returned the same upstream 429 in 51 ms. That throttled recheck cannot establish whether his requested account is valid. Earlier checks for his ID returned no user timeline and no profile mapping; those remain a separate unresolved account-access/identity issue.

## What the implementation and runtime show

- All 16 upstream accounts were loaded, without an explicit pool-size restriction.
- All 16 had recorded Followers rate metadata with a nominal limit of 50. Recorded remaining values were 36–38, but they were older successful observations, not evidence of current availability.
- Four accounts had a last status of 429. None had a fresh, valid Followers rate record at that failure. The observed throttling therefore cannot be explained confidently using only the recorded 50-request bucket.
- Runtime counters contained four actual Followers HTTP 429 responses. Error codes were `x_rate_limited`, not our local request-limit or batch-admission errors.
- `sessionRequest` marks an account's operation cooldown on a 429 and throws. `graphql` does not retry a 429. The collector propagates that error and does not return successful partial results or a resumable cursor for the unfinished collection. A single throttled page therefore causes the whole requested batch to fail.
- Existing per-account rate metadata does not establish whether X applied an additional account, IP, request-pattern, or other limit. That distinction was not proven, and no bypass or additional account access was attempted.

## Practical implication

The endpoint can fetch real fresh follower IDs from multiple accounts, but it cannot currently be represented as reliably returning 5,000 IDs under successive live requests. Improving batch admission, pacing and resumable progress around documented upstream limits needs further implementation and validation. Caching does not explain the successful small samples. No empty or fabricated HTTP 200 response was substituted for the failed batches.

Further X requests were stopped after confirming the 429 pattern. No credentials, session identifiers, customer identities, follower IDs, raw metrics, or response records are included here.
