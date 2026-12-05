# Additional X batch routes

The local API definition has 59 public operations: the existing 55 plus four
new routes. They use ordinary customer authentication and RapidAPI proxy
verification, with no dedicated-customer restriction. The routes are deployed
and listed publicly as of 2026-10-26 (Istanbul). Follow/unfollow still requires
an explicitly connected customer account and is not live-action verified.
See the production deployment report for operational limitations.
The batch reliability update was deployed on 2026-10-28; see
[the release and live validation report](../reports/batch-reliability-release-2026-10-28.md).

## Providers

`BATCH_X_READ_PROVIDER=web` reuses the current session fleet and is the
default when `UPSTREAM_PROVIDER=x_graphql`. The separate `official`
provider uses `X_API_READ_BEARER_TOKEN` for public reads and customer OAuth
for account operations. Missing or inconsistent data produces a non-200 error.

## Four operations

### POST /batch/follow-ids

Body: `{"user_id":"2244994945","kind":"followers","limit":5000}`.
Kind is followers or following; limit is 1–5,000.

The web provider follows cursor pages and accepts IDs only from actual
membership entries. Recommendation modules are excluded. X can explicitly
list a membership ID while withholding its profile; that ID remains valid.
Advancing empty pages are tolerated briefly, while repeated cursors and
stalled collections fail. IDs are deduplicated within a request.

An upstream 404 triggers one bounded retry with freshly discovered X web
definitions; persistent rejection remains an error. Pagination follows an
available bottom cursor even when the initial response contains timeline
termination instructions. An empty membership page with a zero-boundary
bottom cursor confirms the end of an accessible list. A populated short page
does not by itself end collection. `limit` is a maximum, not a promised count:
when X exhausts the list earlier, the response contains the actual IDs and
`complete: true`. A profile's displayed follower counter may differ from the
number of membership IDs X makes accessible; the service does not pad results.

An explicit X unavailable-account result returns HTTP 404 `x_user_unavailable`.
When the first follower/following page contains an empty user envelope, the
provider checks a separate identity lookup before using that status. Only a
valid empty identity result confirms that the configured X source could not
resolve an accessible account. This does not prove that the account never
existed or identify whether it was deleted, suspended or restricted. A profile
that resolves but has no verifiable timeline, malformed replies, identity
mismatches and identity-lookup errors remain upstream errors. HTTP 4xx billing
retains the existing one-unit minimum; unavailable-account errors do not
promise a free call.

Return: `ids`, `count`, `next_cursor`, `complete`,
`upstream_requests`, `billing_units`, `source`. Cursor state preserves
the unused tail of the last page, is bound to customer/subject/kind, and
expires after one hour. New continuation state is stored on the API host's
persistent `/data/batch-x-state` volume (`BATCH_X_STATE_DIR` can override it).
Replicas must share this volume; separate hosts without a shared state backend
are not supported by this storage configuration. Lists can
change between separate customer calls; they are not immutable snapshots.

The batch reliability update paces follower/following page requests at one
per second by default (`BATCH_X_PAGE_INTERVAL_MS`) and admits one ID collection
at a time per API process. Profile and relationship reads retain the general
batch concurrency limit. Pacing increases the duration of a large collection;
it does not guarantee that X will accept every request.

ID collection no longer warms thousands of full-profile cache entries. Explicit
profile lookups use a bounded 2,000-entry in-process cache with a ten-minute TTL;
cold lookups still fetch and verify real profiles. New batch continuation and
cooldown state does not depend on the exhausted remote-cache command allowance.
Existing remote-cache continuation tokens may be unavailable while that service
is over its quota; start a new collection if an old token cannot be loaded.

On an upstream 429, new collection requests honor a shared operation cooldown.
`Retry-After` is based on X's retry/reset headers, with a 60-second fallback.
The service does not switch accounts to immediately retry a throttled page.
If verified IDs were already collected, the error includes `progress_saved`,
`resume_cursor`, `collected_count`, and `requested_count`. Wait for
`retry_after_seconds` or `Retry-After`, then send the original request body
with `cursor` set to `error.resume_cursor`. The resumed request includes the
saved IDs while continuing the unfinished page; it returns a normal successful
batch only when collection finishes or X genuinely exhausts the list.

The 150-request/time budget also pauses with HTTP 429 and a saved cursor
instead of discarding verified progress. No partial IDs are advertised as a
complete HTTP 200 result. Saved state is private to the customer, account and
collection kind, expires after one hour, and is not a shared result cache.
Successful resumed calls bill the new upstream calls made in that HTTP request;
existing minimum/error billing rules still apply to interrupted calls. A
`batch_collection_busy` response has `Retry-After: 5` and means no collection
slot was available.

A pre-pacing live 5,000-follower-ID test through this implementation took about
51 seconds and 104 upstream calls. A 5,000-following-ID test took about
46 seconds and 100 upstream calls. Do not attribute the official provider's
larger per-page maximum to web sessions. A smaller account may genuinely
have fewer than 5,000 available IDs.
With the reliability update's pacing, fresh 5,000-ID checks for NASA, GitHub
and OpenAI took approximately 100–107 seconds. Allow about 180 seconds in
clients for a large request; honor retry timing and resume a paused batch.

### POST /batch/users-by-ids

Body: `{"user_ids":["123456789","987654321"],"detail":"full"}`.
Accepts 1–100 distinct IDs. Detail defaults to full; basic permits fewer fields.

The web path resolves IDs using friendships/lookup, then calls
UsersByScreenNames. Every requested ID and username is checked; extra
profiles are excluded. Modern relationship_counts/tweet_counts are mapped
to public count fields using actual values, without inventing zero for
missing data. Full mode can individually enrich incomplete profiles.

Full public profiles retrieved by these routes can be reused for ten
minutes with a per-profile `retrieved_at` timestamp. Following/blocking/
muting state relative to a provider account is excluded. Search caching
is unchanged.

Return: ordered `results`, `returned`, `failed`, `detail`,
`cache`, `upstream_requests`, `billing_units`, `source`.
A live cold 100-profile batch returned all profiles and counts in two
X data requests, about 1.8 seconds. The official provider can return HTTP
207 for X-explicit unavailable profiles. Unexplained omissions fail.

### POST /batch/relationships

Body: `{"source_user_id":"123456789","target_user_ids":["987654321"]}`.

The web implementation checks one public source against 1–100 targets
using friendships/show, with four pairs in flight per batch. Source ID,
target ID, and both direction flags must be explicit and match. A live
100-pair test verified all expected relationships in about 6.3 seconds
and used 100 upstream calls.

The successful one-call friendships/lookup probe describes relationships
to its own authenticated account. It must never be mislabeled as
relationships to an arbitrary customer-selected source. The optional
official provider instead uses the connected customer's authorization.

### POST /account/follow-action

Body: `{"action":"follow","target_user_id":"987654321"}`; action can
also be unfollow. Acts only as the customer's authorized X account.

Current code uses server-provisioned tokens in `X_CUSTOMER_ACCOUNTS_JSON`
and checks the token against /2/users/me. Missing connection returns HTTP
409. A shared read account cannot act on a customer's behalf. General
OAuth onboarding, durable encrypted token storage, and refresh are still
needed. No real follow/unfollow write has been claimed verified.

## Quotas and capacity

Successful RapidAPI responses send `X-RapidAPI-Billing: Requests=N`,
where N is actual X data requests including bounded retries, with a minimum
of one service unit. A web 5,000-ID collection can therefore cost 104 units,
a cold profile batch typically two, and a public 100-pair relationship batch
100. Profile/cursor reuse with zero upstream calls costs one service unit.
Live gateway checks verified deductions of two and 100 units for two and
100 X data requests respectively. RapidAPI still deducted one unit for a
409 response despite a Requests=0 override. The implementation now reports
that observed one-unit minimum on 4xx responses and zero on 5xx. A real
gateway 502 response left Requests usage unchanged, but RapidAPI replaced
the structured origin error with its generic unreachable-API message.
Do not promise that all errors are free. Hard-limit boundary behavior has
not been exhausted/tested. The public README and new operation descriptions
disclose the proportional cost, minimum and error behavior.

General admission is capped per process by `BATCH_X_MAX_CONCURRENT` (four by
default), with a separate one-at-a-time ID collection limit. The existing pool schedules accounts and operation quotas.
New batch reads reserve `BATCH_X_RATE_RESERVE` (ten) of an observed
allowance for other traffic. They stop on rate limits/access denial;
transient GraphQL 404, server, and network failures receive bounded retries
(`BATCH_X_WEB_ATTEMPTS`, two attempts by default). Whole ID collections
check a 150-data-request/150-second budget between pages by default;
in-flight calls and their bounded retries are not instantaneous cancellation.
Production admission is configured to two batches per API process.

Per-route HTTP metrics and bounded upstream status/latency/retry metrics
contain no identities, queried IDs, cookies, or tokens. One observed
endpoint duration is not an endpoint p95 or sustained service-level proof.
The existing 16 accounts proved read functionality. Capacity depends on
actual operation allowances, weighted usage, competing traffic, and headroom.

## Verification and release

Tests cover membership accuracy, profile identity and fields, missing data,
pagination tails, cursor ownership, errors, billing, and concurrency.
`scripts/runBatchWebLiveProof.ps1` streams the candidate implementation
into an isolated server process with memory-only test caches. It does not
deploy code. `-Full -ColdProfiles100 -Relationships100` exercises the
read workloads; `-Full -FollowingOnly` checks the following-list path.
Only aggregate counts, timing, and status are emitted.

Authorized write/OAuth validation, hard-limit boundary validation and a
controlled mixed-traffic staging load test remain outstanding. An initial
full production HTTPS collection hit an upstream 429 after 99 successful
page responses; a later staging run encountered two transient upstream 404s.
Do not represent the web-session service as continuously available or these
four operations as completely verified.
The original 55 handlers are unchanged.

See [the dated validation report](../reports/batch-x-live-validation-2026-10-26.md)
for real-read evidence, the pre-deployment regression result, synthetic concurrent
load results, quota details, and explicit release gates. The synthetic load
runner is `node scripts/batchWebMockLoadTest.js`; it never calls X.
Current deployment and live billing evidence are in
[the production deployment report](../reports/batch-weighted-production-deployment-2026-10-26.md).
The final deployed billing correction passed all 120 regression tests. A full
5,000-ID request through RapidAPI subsequently completed in 47.4 seconds,
used 105 X data requests and deducted exactly 105 Requests units.
