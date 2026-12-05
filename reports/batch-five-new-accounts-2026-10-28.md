# Five new account tests — 28 October 2026

Completed 2026-10-28T16:16:44.183Z / 19:16:44 Istanbul. No production code, settings, credentials, accounts or listing changed during this retest.

## Outcome

Five different public accounts were resolved and tested: SpaceX, YouTube, Google, Microsoft and WHO. All five eventually returned 5,000 distinct numeric follower IDs. **None completed in one HTTP call.** Each first attempt exceeded our 150-second collection time budget, returned HTTP 429 with code x_collection_budget_exceeded and a saved continuation, then completed after the advertised five-second wait and one resumed request.

| Account | HTTP sequence | Unique IDs returned | HTTP calls | Collection time including retry wait | X data calls | Reported billing units |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| SpaceX | 429 → 200 | 5,000 | 2 | 207.285 s | 100 | 27 |
| YouTube | 429 → 200 | 5,000 | 2 | 209.275 s | 101 | 28 |
| Google | 429 → 200 | 5,000 | 2 | 209.210 s | 101 | 28 |
| Microsoft | 429 → 200 | 5,000 | 2 | 209.243 s | 101 | 28 |
| WHO | 429 → 200 | 5,000 | 2 | 207.209 s | 100 | 27 |

Times exclude initial username/profile lookup and orchestration overhead. All first requests started without a continuation cursor. Resumes reused only verified progress from that same fresh collection, not a preexisting cached result. Every successful response reported Cache-Control: no-store, max-age=0.

The pause saved between 3,693 and 3,713 IDs in each case. The final batch was verified to contain exactly 5,000 unique numeric IDs. Recovery did not duplicate or discard the saved records. There were ten collection HTTP calls: five time-budget pauses and five successful resumptions. The endpoint returned no fabricated empty HTTP 200 result.

## Remaining production problems

This is **not** a complete resolution of the original one-call 5,000-ID expectation. The new recovery mechanism works, but the repeated first-call timeout remains a service-side performance/completion issue across valid accounts.

Production health checked afterward:

- Docker API status: unhealthy.
- Basic /health: HTTP 200, approximately 0.003 seconds.
- /readiness: HTTP 500, approximately 0.890 seconds.
- 160 log-line matches for max requests limit exceeded in the preceding five minutes. Only the count was emitted; raw logs/customer data were not printed.
- The known shared remote-cache command quota remains unresolved. Readiness awaits transaction-header queue statistics, which use the shared cache without catching command failures. A cache-limit exception can therefore fail readiness even when ordinary API requests still respond.

The final aggregate Followers metric contained 919 upstream HTTP 200 responses and no recorded upstream HTTP 429 entry since the current process started. Successful X HTTP data requests averaged 404 ms, p95 564 ms, across that process-wide sample. Those figures are not end-to-end request percentiles. In this five-account test, each initial collection took about 151 seconds for 74 X calls, so time between data requests also needs investigation; account-pool cache checks are a plausible contributor, not an isolated and proven timing attribution.

## Billing observation

The API reported 503 total upstream data calls and 138 total billing units across these ten HTTP attempts. Each paused 429 response reported the existing one-unit minimum; resumed responses reported only newly made upstream calls. Earlier work is not carried forward into the resumed response's billing amount. Thus current billing is not proportional to all upstream work across an entire resumed logical collection. This follows the implemented per-response error policy, but requires attention if the intended business rule is to recover every upstream call's cost across pauses and resumptions. No authenticated RapidAPI quota-counter deduction was measured in this test.

## Scope and interpretation

All tests used the deployed public HTTPS origin. The RapidAPI browser session was signed out, so an authenticated gateway test was not performed. These observations demonstrate recovery on five new valid accounts, not continuous availability or elimination of X limits. They also confirm remaining service health/performance and cross-resume billing concerns. Returned follower IDs, opaque continuation tokens, credentials and raw customer records were not saved in these reports.

