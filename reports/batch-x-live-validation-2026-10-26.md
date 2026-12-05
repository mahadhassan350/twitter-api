# Additional batch operations — validation, 2026-10-26

> This is the pre-deployment evidence record. Later deployment, actual
> RapidAPI weighted deductions, the corrected 4xx minimum, and production
> failure observations are recorded in
> [the production report](batch-weighted-production-deployment-2026-10-26.md).

## Outcome

The existing session fleet can support the three requested read workloads in
bounded real-X tests. More accounts were not needed to prove functionality.
Four public routes are implemented locally; the RapidAPI definition has 59
operations, with no dedicated-customer restriction. Nothing from this batch
change has been deployed or published. Follow/unfollow is not live-verified.

This report supersedes the read-provider, live-validation, and cost assumptions
in `batch-x-prepublication-2026-10-25.md`. In particular, the official API's
1,000-ID page size must not be attributed to the web-session provider.

## Real-X results

The candidate service implementation was streamed into an isolated process in
the production container, using existing sessions and memory-only test caches.
These were real read requests, not mocked payloads, but did not traverse the
public RapidAPI gateway or replace the running API. No follow/unfollow action
was performed. No identities, requested/result IDs, raw bodies, or credentials
are retained in this report.

The follower/profile/relationship run completed at 2026-10-25 22:14:42 UTC
(2026-10-26 01:14:42 Istanbul). The following-list run completed at 22:17:17 UTC
(01:17:17 Istanbul).

| Workload | Verified output | Observed duration | X data requests | Proposed quota units |
| --- | --- | ---: | ---: | ---: |
| Followers | 5,000 IDs, all unique | 51,003 ms | 104 | 104 |
| Following | 5,000 IDs, all unique | 45,617 ms | 100 | 100 |
| 100 profiles, full, no profile cache | All 100 IDs matched; all had follower metrics | 1,812 ms | 2 | 2 |
| 100 profiles, basic, no profile cache | All 100 IDs matched; all had follower metrics | 1,674 ms | 2 | 2 |
| 100 public-source relationship pairs | All 100 expected follower relationships confirmed | 6,257 ms | 100 | 100 |
| 100 full profiles from freshly warmed cache | All IDs, names and follower metrics present | In-process cache hit; not a network benchmark | 0 | 1 |

Both collection runs also passed a buffered one-ID continuation check: the
returned ID did not overlap the previous 5,000 and required no additional X
data request. This checks the sampled boundary, not an immutable snapshot of
an entire changing follower graph.

The first run observed 208 X data requests; reported costs summed to 208.
The second observed and reported 100. All observed data-request HTTP statuses
in these final successful runs were 200. Authentication/bootstrap HTML and
JavaScript fetches are not counted as billable X data requests.

Per-upstream-operation latency, within these runs:

| Operation | Samples | Mean | Rolling p95 |
| --- | ---: | ---: | ---: |
| Followers | 104 | 476 ms | 697 ms |
| Following | 100 | 442 ms | 649 ms |
| ID-to-handle lookup | 2 | 190 ms | 213 ms |
| Batch profiles by handle | 2 | 1,536 ms | 1,583 ms |
| Relationship pair lookup | 100 | 193 ms | 232 ms |

Two samples are not a reliable latency distribution. These are upstream-call
statistics, not endpoint p95. One successful run per full workload is not a
sustained capacity test, availability guarantee, or controlled proof of a
latency improvement.

## Why this now works

- The old small ID page was not a per-account total limit. The new collector
  follows cursors and aggregates actual membership entries across small pages.
- Recommendation users are excluded. An explicit membership ID remains usable
  when X withholds the associated profile; contradictory IDs fail validation.
- Brief empty pages with advancing cursors are tolerated. Repeated cursors or
  a stalled collection fail rather than claiming completion.
- The unused end of a page is retained in an opaque customer-bound continuation
  cursor, avoiding truncation at the requested batch boundary.
- Legacy bulk profile routes were unavailable from this server. The working
  path resolves IDs to handles and then uses the current batch-profile query,
  checking both ID and handle before returning each profile.
- Modern count fields are preserved, including real zeros. Missing metrics are
  not silently fabricated as zero. Full mode enriches genuinely incomplete
  records and fails if the required fields remain unavailable.
- Relationship lookup relative to an upstream session is not mislabeled as a
  relationship to a different customer-selected source. Arbitrary public
  source/target checks currently need one verified pair request each.
- Transient GraphQL 404/server/network-timeout failures have bounded retries.
  Access-denied and rate-limited responses are not bypassed or retried across
  accounts. A transient 404 and an unavailable-profile membership shape were
  observed during development before the final successful runs.

## Automated and simulated concurrency verification

Final regression suite: **119 passed, zero failed**. It includes profile
identity, real-zero preservation, recommendation filtering, cursor ownership
and buffering, 5,000-ID aggregation, missing relationship directions, actor
authorization, errors, admission control, and HTTP weighted-billing wiring.

`scripts/batchWebMockLoadTest.js` exercised the new web engine through local
HTTP injection: four concurrent clients, 25 requests per workload, 100 total.
Every response's output and billing header were checked. No X requests were
made by this test; upstream fixtures had a synthetic 5 ms delay.

| Synthetic workload | Validated responses | Synthetic p50 | Synthetic p95 | Simulated X calls | Peak simulated X concurrency |
| --- | ---: | ---: | ---: | ---: | ---: |
| Followers, 5,000 | 25/25 | 1,379 ms | 1,696 ms | 2,500 | 4 |
| Following, 5,000 | 25/25 | 1,330 ms | 1,475 ms | 2,500 | 4 |
| Full profiles, 100, cold | 25/25 | 43 ms | 48 ms | 50 | 4 |
| Relationships, 100 | 25/25 | 342 ms | 372 ms | 2,500 | 16 |

These numbers validate concurrency behavior and accounting, not production
speed. The test does not simulate real account scheduling, X quotas, customer
traffic, public networking or RapidAPI. Four admitted relationship batches
can generate up to 16 concurrent upstream pair requests.

A read-only SHA-256 comparison, normalizing line endings, confirmed that all
eight existing route modules (user, tweet, search, community, list, explore,
misc, live) match production. The new web module is absent from production.
The original 55 handler files were not changed for this work. This does not
establish that sharing finite upstream capacity has no effect under load.

## Quotas and fleet capacity

The local batch HTTP responses carry `X-RapidAPI-Billing: Requests=N`, using
actual X data requests including bounded retries, minimum one service unit.
Errors emit zero. Header wiring is tested; actual marketplace deduction,
zero-unit treatment, and hard-limit enforcement are **not verified**.
RapidAPI documents weighted response headers and recommends explaining their
meaning explicitly in the subscription description:
[Custom quotas](https://docs.rapidapi.com/v2/docs/custom-quotas).

Do not publish these as five units for 5,000 IDs. The current observed cost is
100–104 units. Nor should two million quota units be advertised as two million
full 5,000-ID HTTP batches. A different commercial unit policy is possible,
but must be chosen, costed and disclosed rather than silently applied.

Discovery observed operation-specific allowance headers, including Followers
50 and Following 500; these are not interchangeable with Search's allowance.
One fresh Followers window was approximately 15 minutes. Observed headers
are not guaranteed future entitlements or a fleet-wide throughput promise.

The new reads use the existing pool and normal cooldowns. Their observed-rate
reserve defaults to ten and admission defaults to four batches per process.
This is not a global distributed capacity guarantee or an isolated allocation
for existing customers. At least one controlled mixed-traffic staging test is
still needed to evaluate contention, p50/p95, rate exhaustion, burst behavior,
and recovery. Buying more accounts alone does not prove this workload safe.

## Remaining release gates

1. **Customer-authorized follow/unfollow:** the provisioned-token code and
   mocked tests exist, but a valid customer connection with the necessary X
   write permission is missing. Complete secure onboarding/token lifecycle
   handling and verify follow and unfollow on a mutually agreed test target.
   Never substitute a shared read account as Andy's acting account.
2. **RapidAPI gateway validation:** verify real weighted deduction, failure
   charging, hard limits and long-response behavior on a private test version.
   RapidAPI documents a configurable proxy timeout up to a default 180 seconds;
   this listing's actual setting and every intermediate proxy must be checked.
   [Gateway documentation](https://docs.rapidapi.com/docs/hub-listing-gateway-tab).
3. **Controlled mixed-load staging:** test the session scheduler and the
   original workloads alongside the new expensive batches. Do not flood the
   production fleet. Establish limits from the customer's actual endpoint mix
   and peak rate, not monthly call count alone.
4. **Customer contract and documentation:** confirm one source versus 100
   targets is Andy's intended relationship format, agree field requirements,
   disclose actual unit costs and profile timestamps, and verify provider
   permissions/redistribution terms before commercial release.

The three read requirements have a real-data implementation proof. The full
four-requirement service must not be represented as live, completely tested,
or ready for Andy until these gates pass.
