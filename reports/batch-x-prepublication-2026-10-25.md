# Batch X pre-publication assessment — 2026-10-25

> Historical assessment. Read-provider, page-cost and live-validation findings
> below are superseded by [the 2026-10-26 validation](batch-x-live-validation-2026-10-26.md).
> The web-session implementation now passed real 5,000-ID, 100-profile and
> 100-relationship read tests. These historical synthetic official-provider
> timings and five-page estimates are not current web-provider estimates.

## Scope and status

Four additional routes were added locally, taking the generated RapidAPI
definition from 55 to 59 operations. The existing 55 handlers were not edited.
Nothing in this change was deployed or uploaded to RapidAPI.

`npm test`: 106 passed, 0 failed. Targeted tests cover maximum sizes,
pagination, authenticated actor binding, upstream 429 handling, unverified
responses, missing credentials, invalid input, timeout, upstream authentication
failure, concurrency admission, and weighted RapidAPI billing headers.

## Synthetic load run

`node scripts/batchXMockLoadTest.js` used 100 requests per route, four client
workers, and a local mock X server with a fixed 5 ms delay per upstream call.
Fastify injection avoided a real public network hop. The load test raised the
normal global local rate-limit cap only for this isolated run to measure the
batch route's own admission limit. These timings are **not** production latency
or a claim of improvement.

| Route | Successes | Mock p50 | Mock p95 | X calls for 100 customer calls |
| --- | ---: | ---: | ---: | ---: |
| `/batch/follow-ids` (5,000) | 100/100 | 141 ms | 167 ms | 500 |
| `/batch/users-by-ids` (100) | 100/100 | 23 ms | 38 ms | 100 |
| `/batch/relationships` (100) | 100/100 | 18 ms | 43 ms | 100 + 1 initial identity check |
| `/account/follow-action` | 100/100 | 20 ms | 33 ms | 100 |

Peak synthetic upstream concurrency was four. A separate automated test
confirmed the admission cap returns HTTP 429 for excess concurrent work.
The implementation now records upstream status counts and rolling latency p95
by bounded operation name, in addition to existing per-route HTTP metrics;
no customer identity or queried X ID is included in these new metric labels.

## Bounded production observation (existing route only)

The production `x_graphql` service reports 16 available upstream accounts.
Four isolated, non-customer-billed smoke calls to the **existing**
follower/following ID routes used a public X account ID. No IDs, identities,
cookies, or response bodies were retained in this report:

| Existing route | Requested count | HTTP | Numeric IDs returned | Origin duration | Cache |
| --- | ---: | ---: | ---: | ---: | --- |
| Followers IDs | 20 | 200 | 20 | 542 ms | miss |
| Followers IDs | 100 | 200 | 70 | 521 ms | miss |
| Followers IDs | 1,000 | 404 `bad_request` | none | 368 ms | — |
| Following IDs | 20 | 200 | 20 | 660 ms | miss |

This proves the current web-session fleet can return real follower IDs in a
small page. It **does not** prove 5,000-ID pagination, 100-profile lookup,
relationship checks, follow/unfollow, or the new routes. It also shows that
simply setting a high `count` on the existing route is not a viable 5,000-ID
implementation. The new routes use official X API bearer credentials, which
are not present on the production container; web-session cookies are not a
drop-in replacement. No production stress test was run.

## Weighted RapidAPI quota

RapidAPI documents `X-RapidAPI-Billing: Requests=N` as the way to charge
multiple quota units for one HTTP request. The new ID route now sets `N`
to its actual X page count (five for a full 5,000-ID result); the other
new routes set one on success and zero on failure. A local test confirms
`Requests=5` for five pages, `Requests=1` for a shorter completed list,
and `Requests=0` for an invalid request. Actual RapidAPI quota
deduction has not been verified, and the multiplier must be disclosed in
the listing plan before publication.

## Capacity implications

A full 5,000-ID call requires five sequential X pages under the implemented
1,000-per-page maximum. Two million customer calls/month average about 0.77
customer calls/second over 30 days. If *all* were full 5,000-ID requests,
that would mean about 10 million X page requests/month, or 3.86/second on
average, before bursts and retries. Other three routes generally use one X
operation per customer call. The actual mix, peak traffic, X entitlement,
rate windows, RapidAPI gateway timeout, bandwidth, and billable X costs have
not been verified. The four-in-flight cap is per server process, not global
across multiple replicas.

## Publication blockers

1. No `X_API_READ_BEARER_TOKEN` or per-customer X authorization is configured
   locally or on the production container. No real X request from a new route
   or live latency measurement of a new route was performed.
2. General customer OAuth connection, encrypted durable token storage, and
   token refresh/rotation are not implemented. The account-specific routes
   currently require provisioned server-side customer tokens.
3. X permissions and redistribution terms, 5,000-ID completeness, 100-user
   lookup coverage, and connection-status semantics need authorized live tests.
4. A bounded staging load test is needed for p50/p95 latency, rate-limit
   headroom, gateway timeouts, upstream cost, and old-route regression under
   mixed traffic. Production must not be stress-tested blindly.
5. Verify the weighted billing header through a RapidAPI staging transaction,
   including success, short result, and error handling, before publication.

Do not deploy or import the new routes into the public listing until those
gates pass. The existing public API remains unchanged in production.
