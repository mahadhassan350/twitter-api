# Risk evaluation, 2026-11-29

Written after the search outage was traced to its real cause. This supersedes the
root-cause section of `production-remediation-2026-11-28.md`, which was wrong
twice before it was right.

## What actually brought /search down

X restricted the 11 surviving old accounts from `SearchTimeline`, and signals
that refusal with an **empty-bodied HTTP 404** — byte-for-byte what it returns
for a retired query ID. Every recovery mechanism in the codebase then read that
404 as "the operation is stale":

1. The provider asked X's web bundle for a "newer" query ID and wrote it into the
   operation store. That is the 2026-11-06 entry that looked like poisoning; it
   was a symptom.
2. `singleAttemptSearchError` ended the request, and `openSearchCircuit` locked
   `/search` for 15 minutes **for every customer**.
3. The next request repeated it. 63 consecutive failures, three weeks of 503s.

The query ID, the feature set and the transaction header were all fine the whole
time. The pool simply contained no account allowed to search.

### The proof

`scripts/probeOperationWithTransaction.js` and a per-account sweep, both run
against production with a valid transaction header:

| Accounts | Egress IP | SearchTimeline |
| --- | --- | --- |
| 11 old (slots 1-11) | `167.233.133.202` | **404** on all 11 |
| 11 new (slots 12-22) | `5.75.212.213` | **200** on all 11 |
| old, forced via `5.75.212.213` | floating | **404** — still fails |
| new, forced via `167.233.133.202` | main | **200** — still works |

The split follows the **account**, not the IP. That cross-test is what settled
it; without it the floating IP would have looked like the cause.

### Three wrong diagnoses, for the record

- *"The stored query ID went stale."* The codebase's own assumption, and the
  first version of the remediation report. Disproved: all three candidate IDs
  (June, bundle, browser) return 200 with a valid transaction header.
- *"X advertises query IDs its own API rejects."* Disproved by driving a real
  signed-in Chrome: it sends `vLHjqbDv7TPFMBkIIO1nOA`, the ID called dead, and
  gets 200.
- *"Transaction IDs are bound to the session that fetched the document."*
  Disproved by `scripts/probeTransactionBinding.js`: a generator built from
  account A mints IDs that work for account B.

The lesson worth keeping: **an empty 404 from X is not evidence about the query
ID.** It is evidence that something about the request or the account was refused,
and the cheapest hypotheses must be eliminated first.

## What is deployed now

Release `operation-guard-20261129-002845`, api and worker both on it.

**The 404 recovery ladder** (`xGraphqlProvider.js`), in order of likelihood, each
rung firing at most once per request:

1. Rebuild the transaction generator and retry — a stale generated ID.
2. Force a transaction header onto an operation that was not sending one, and
   persist `requiresTransactionHeaders` once it works — X gating a new operation.
3. Refresh the query ID, adopting it only after it returns verified data.
4. Park this account for this operation and let another serve it — a restricted
   account.

Protected search used to be thrown out of the catch *before* any of this could
run, which is why it never healed. Only a 404 triggers the ladder; every other
status still ends search on its single attempt, so account protection is intact.
A 404 costs at most three extra upstream calls.

**Guards against the same misreading recurring**

- `verifiedAt`: a template that has served real data cannot be displaced by an
  unverified bundle ID. Persisted, so it survives restarts.
- Parking requires `verifiedAt` and more than one eligible account, so the last
  account is never parked and a genuinely broken operation cannot walk the pool.
- Parking is in-memory: a restart re-tests the account, so a transient refusal
  cannot sideline a session permanently.

**Abuse and fleet safeguards**

- Per-account request budget: `X_ACCOUNT_REQUEST_BUDGET`, default 500 per hour.
  A spent account rests and the pool moves on; callers get a 503 carrying a real
  `retry_at`. 22 accounts = 11,000 reads/hour before anything rests. Set to 0 to
  disable. This is the direct protection against one busy customer burning the
  fleet, which nothing bounded before.
- Default route capacity: `RAPIDAPI_DEFAULT_ROUTE_CAPACITY`, default 600/minute
  per route, shared across all customers. Previously **only** `/search` (40 per
  15 min) and `/user/timeline` (60/min) had a global ceiling; every other route
  was bounded only per customer, so several customers together could drive far
  more traffic through the fleet than any one was allowed.
- `/readiness` now reports `usable / resting / cooling / suspected_dead` instead
  of a bare count. A bare count is what hid the decline from 22 accounts to 9.
  `ready` deliberately still keys on the pool being non-empty, so a fleet resting
  on its budget cannot fail the healthcheck and trigger restarts.

**Already in place before today** (verified, not changed): 500 requests/minute
per customer, per-plan admission limits, `SEARCH_MAX_IN_FLIGHT=1`,
`BATCH_X_MAX_CONCURRENT=2`, 1 request/second per account, a 24-hour cooldown on
auth failure, and the search circuit breaker.

## Verified in production

    /search      openai, nvidia, tesla, ai safety, spacex, apple -> 200, 20 items each
    /user/followers?user_id=11348282 -> 200, 69 users
    /readiness   ready, 22 accounts, 22 usable
    endpoint-readiness: /search and the three /explore/search-twitter routes ready

10 of the 11 restricted accounts parked themselves for `SearchTimeline` during
those six searches, without the endpoint failing once. `/user/followers` had been
written off as having no working template; it needed a transaction header, not a
new query ID, and its template is now stamped
`verifiedAt 2026-11-28T21:22:25.984Z`.

## Remaining risks, worst first

1. **Effective search capacity is 11 accounts, not 22**, and all 11 share one
   egress IP (`5.75.212.213`). The 11 old accounts are restricted and will stay
   restricted. If X restricts the new ones the same way, search goes dark again —
   and the shared IP makes a correlated restriction more likely, not less. This
   is the argument for the per-account proxies: dedicated IPs per account, not
   two groups of eleven.
2. **One user agent across the 11 new accounts.** Every capture predates the
   locale fix and shares one Chrome build. Real spread needs different browser
   builds or machines; spoofing the UA alone would contradict the client hints
   the same browser sends and look *more* anomalous.
3. **The old accounts may be restricted on more than search.** Parking now
   contains that per operation, but capacity shrinks quietly as it happens.
   Watch `excludedOperationNames` in `/accounts/stats`; a growing list means the
   fleet is degrading, and it is the earliest signal available.
4. **No automatic removal or replacement.** Suspended accounts still sit in the
   pool until someone deletes them by hand. The readiness breakdown makes the
   decline visible, but nothing acts on it.
5. **Budget and capacity defaults are untested against real peak traffic.** They
   were chosen from an hour of light traffic (1,808 requests across 20 accounts,
   much of it verification probes). If customers hit 503s with
   `account_pool_exhausted` and a `retry_at` an hour out, raise
   `X_ACCOUNT_REQUEST_BUDGET`; `upstream_capacity_rate_limited` means raise
   `RAPIDAPI_DEFAULT_ROUTE_CAPACITY`. Both are env-only changes, no redeploy.
6. **`/users/by-ids` stays blocked** — a Cloudflare interstitial, not a 404, so
   the ladder does not apply and the existing 503 is correct.
7. **`/post/quotes`** — `QuoteTweets` is absent from the local store and now
   worth re-testing with a header before assuming its ID is wrong.
8. **One account left to sign in**: `Mrbsw9w`, via
   `Open-X-Floating-Account-12.cmd`.

## Tooling added

- `scripts/probeOperationWithTransaction.js` — for any operation, tries each
  query ID with and without a transaction header and prints a verdict naming the
  cause. Use this before concluding anything from a 404.
- `scripts/captureRealSearchRequest.js` — captures what a real signed-in browser
  sends, secrets reported as presence and length only.
- `scripts/isolateSearchFailure.js`, `scripts/probeTransactionBinding.js` — the
  two experiments that disproved the wrong diagnoses.
- `scripts/backfillAccountProfiles.js` — gives accounts a profile marker so none
  is silently excluded. Already applied: slots 8 and 9 were healthy but idle, and
  the pool now loads 22 of 22.
- `scripts/captureAllTemplates.js` — drives a signed-in browser across the whole
  endpoint surface and records, per operation, the query ID X uses, the feature
  set it sends, whether `x-client-transaction-id` is attached and what X returns.
- Tests: 228 pass, including the protected-search 404 path, which had no coverage
  and is exactly where this failed.

---

# Browser ground truth, 2026-11-29

`scripts/captureAllTemplates.js` walked a signed-in profile across home, profile,
replies, media, highlights, followers, verified followers, following, search,
explore and communities. 21 operations captured, all HTTP 200.

## The finding that matters most

**All 21 of 21 operations carry `x-client-transaction-id`.** X attaches it to
every GraphQL request, not to a special few. The API was sending it on five
operations: two from `X_TRANSACTION_HEADER_OPERATIONS` and three hardcoded. Every
other operation was one X policy change away from the same empty-404 →
"stale query ID" → store-churn → circuit-open failure that took search down.

That is now fixed at the root: the header goes on **every** GraphQL operation
(`X_TRANSACTION_HEADER_ALL_OPERATIONS`, default on). Operations that are
explicitly required keep strict behaviour — no header, no request. For the rest
it is best-effort, so a generator fault degrades those calls instead of taking
every endpoint down at once, and the 404 ladder still recovers them.

## X's real ceilings, per account per 15 minutes

Measured from `x-rate-limit-limit` on live responses, 22 accounts × 9 operations:

| Operation | Per account / 15 min | Per account / hour |
| --- | --- | --- |
| UserByScreenName | 150 | 600 |
| **SearchTimeline** | **50** | **200** |
| Followers | 50 | 200 |
| UserTweets | 50 | 200 |
| UserHighlightsTweets | 50 | 200 |
| UserTweetsAndReplies | 500 | 2,000 |
| UserMedia | 500 | 2,000 |
| Following | 500 | 2,000 |
| BlueVerifiedFollowers | 500 | 2,000 |

**Search: X's hard ceiling is 50 per 15 minutes, 200 per hour, per account.**

There is no published number for what keeps an account *unrestricted* — that is
behavioural, and the only evidence available is that 11 accounts were
search-restricted while running at volume from one IP with identical
fingerprints. So the useful answer is a margin, not a limit: **stay at roughly
half of X's ceiling, 25 per 15 minutes per account.** Across the 11
search-capable accounts that is ~275 per 15 minutes, or 1,100/hour.

Worth knowing: `RAPIDAPI_SEARCH_SAFE_LIMIT` currently caps search at **40 per 15
minutes for all customers combined** — about 7× more conservative than the fleet
could sustain at that margin. That is a reasonable setting immediately after
losing 13 accounts, but it is a business decision, not a technical limit.

## Hidden restrictions: there are none beyond search

198 requests, 22 accounts × 9 operations, each with a valid transaction header
(`reports/account-operation-sweep-2026-11-29.json`):

| Outcome | Count |
| --- | --- |
| 200 with data | 186 |
| 404 — `SearchTimeline`, all 11 old accounts | 11 |
| 429 — `UserTweets`, one new account (rate limit, not restriction) | 1 |

**The old accounts are restricted on search only.** They serve all eight other
operations 11/11. They are not dead weight, and they should not be retired: they
are full-strength for everything except search.

## Template drift, and why nothing was bulk-changed

Ten of the fourteen operations we share with the browser now use a different
query ID upstream, and the stored feature sets are typically missing the same
four newer switches. But the sweep proves **every stored query ID still returns
200** — X keeps older IDs alive. Nothing is broken, so nothing was swapped:
replacing ten working templates to chase cosmetic parity is the kind of churn
that caused this outage.

Instead, `reports/browser-template-recovery-kit-2026-11-29.json` holds all 19
browser-captured templates in `applyVerifiedOperations.js` format, dry-run
validated against production. If one endpoint ever starts returning 404 and the
automatic ladder has not healed it, apply that single operation. Every entry has
`verifiedAt: null`, so applying one can never pin a template that does not work.

The refresh path only ever changes a query ID, never the feature set. If X
retires an old ID *and* the replacement demands the newer switches, the refresh
gets a 400 rather than a verified response — which the guard refuses to adopt, so
it reverts to the known-good template and surfaces the error. That fails safely
rather than silently, and the recovery kit is the manual fix.

## A regression I introduced and fixed in the same session

Account parking, as first written, parked an account whenever a verified template
returned 404. During a `UserTweets` template repair, concurrent worker requests
parked **21 of 22 accounts** and took `/user/timeline` down with
`account_pool_exhausted`.

Parking now requires proof: the operation must have returned data for a
*different* account within the last 15 minutes. A template mid-repair works for
nobody, so nobody is parked. Three further bounds: one account per request (was
three), never the last eligible account, and proof is discarded whenever a
template's query ID changes, so evidence from an old ID cannot justify parking
against a new one. Covered by
`test/accountOperationExclusion.test.js`, including the mass-parking case.

Because parking is in-memory, the deploy itself cleared the damage: `UserTweets`
went from 21 parked to 1, and all eight user endpoints returned data immediately.

## Verified after all of this

    /search /user/timeline /user/replies /user/media /user/followers
    /user/verified-followers /user/following /user/highlights /user/info  -> all 200
    readiness: 22 accounts, 21 usable, 1 cooling
    parked: SearchTimeline 10 (the restricted old accounts) + 5 singles

The five single parks (`CommunitiesRankedTimeline` 2, `ListLatestTweetsTimeline`,
`SearchTypeahead`, `UserByRestId`, `UserTweets`) each happened only after another
account proved the operation works, so they are per-account restrictions behaving
exactly as intended. `UserByRestId` is the Cloudflare-blocked endpoint, where
parking is harmless.

## Capacity tiering, 2026-11-29 (release `operation-guard-20261129-011146`)

Two classes of account, because they carry different risk:

| Tier | Who | Local budget | Selection |
| --- | --- | --- | --- |
| `standard` | the 11 X already restricted (search) | **none** — bounded only by X's own rate limits and the 1 req/s pacing | **used first** for anything they can still do |
| `protected` | the 11 healthy, search-capable | 500/hour | used when standard accounts are busy, or for work only they can do |

Spending the already-restricted accounts first is the point: holding them back
protects nothing and only shrinks what customers get, while it preserves the
scarce search-capable accounts for the one thing only they can do. Unlabelled
accounts default to `protected` — the cautious side of the choice. Tiers are set
from sweep evidence by `scripts/setAccountProtectionTiers.js`, and
`X_ACCOUNT_PREFER_STANDARD_TIER=false` restores one flat rotation.

Observed immediately after deploy: 16 requests served by standard accounts
against 3 by protected ones, and those 3 were the searches only protected
accounts can serve.

### The global caps, raised to real capacity

`upstream_capacity_rate_limited` is a **global** counter per route group, shared
across all customers — not per account. It was the 40-per-15-minutes search cap,
which the measurements showed was ~6× too conservative:

| Setting | Was | Now | Why |
| --- | --- | --- | --- |
| `RAPIDAPI_SEARCH_SAFE_LIMIT` | 40 / 15 min | **250 / 15 min** | 11 search-capable accounts × 50 = 550 upstream ceiling; 250 keeps a ~50% margin |
| `SEARCH_MAX_IN_FLIGHT` | 1 | **3** | serialising search made bursts queue into `search_capacity_busy` for no upstream benefit |

`/user/timeline` stays at 60/min: UserTweets allows 50 per 15 min per account, so
the standard tier alone supplies ~36/min and the protected tier backs it up.
Endpoints whose ceiling is 500 per 15 min (replies, media, following, verified
followers) are covered by the generous 600/min default route cap.

`account_pool_exhausted` now means every account that can do that operation is
either inside X's own rate limit or resting — not that one account was busy. The
error carries `retry_at` from the earliest real reset.

### Feature-set drift now self-repairs

The gap flagged earlier is closed. When X answers with HTTP 400 and "The
following features cannot be null: ...", `src/services/xFeatureDefaults.js` reads
the switch names out of X's own complaint, fills them from the 48 feature values
observed in the browser capture (unknown switches default to `false`: present,
without enabling response shapes the normalizer has never parsed), and retries
once. A feature problem never touches the query ID, so it cannot churn the store.
Covered by `test/featureRepair.test.js`.

## Live customer failures, 2026-11-29 (release `operation-guard-20261129-013141`)

A customer on `rapidapi_pro_500k` was getting repeated 503
`account_pool_exhausted` on `/user/tweets` — ~5.5 s per failure (the account
acquire timeout) while `/user/by-username` succeeded beside it.

**Cause: `UserTweets` is X's tightest allowance of all — 50 per 15 minutes per
account.** Across 22 accounts that is 1,100 per window, about 73/min, and a
customer crawling many user IDs exhausts it. Nothing was misconfigured; the
endpoint simply had the least upstream capacity of anything we serve, and the
global admission cap (60/min) sat close enough to that ceiling that bursts were
admitted and then failed slowly.

### The fix: a different operation for the same data

X's own profile tweets tab does not use `UserTweets`. It uses
`UserOriginalsTimeline`, and that carries **250 per 15 minutes per account** —
measured live, on the restricted accounts too:

| Operation | Per account / 15 min | Fleet (22 accounts) |
| --- | --- | --- |
| `UserTweets` | 50 | 1,100 / window ≈ 73/min |
| **`UserOriginalsTimeline`** | **250** | **5,500 / window ≈ 366/min** |

Same variables, same timeline shape, same normalizer paths — **five times the
capacity for the endpoint customers were failing on**, with no caching, no
freshness change and no new accounts. `user:timeline` now resolves to it, with
`UserTweets` kept as the fallback, so deleting the `UserOriginalsTimeline`
template from the store reverts the change with no deploy.

Verified after activation: 10 of 10 real user IDs returned 20-24 items,
**including `89474054`, the exact ID from the customer's failing request**, and
six consecutive searches returned 20 items each.

(The first burst test showed 502s because the IDs were fabricated — 11348280-89
are not real accounts. Real IDs all passed.)

### Search cap raised again, at the owner's direction

`RAPIDAPI_SEARCH_SAFE_LIMIT` 250 → **500 per 15 minutes**. X's hard ceiling is
~550 (11 search-capable accounts × 50), so this runs the fleet at about 91% of
it. That is a deliberate trade: more throughput, less behavioural headroom.
At this level accounts will meet X's own 429s during bursts and the pool's
cooldowns become the real limiter, so the failure mode shifts from "we refused
you" to "X refused us".

### Two things found while testing, not caused by it

- **`REDIS_URL` in `.env.production` points at an Upstash instance whose
  500,000-request allowance is fully spent** (`ERR max requests limit
  exceeded`). Production is unaffected because `docker-compose.production.yml`
  overrides it to the local Redis, but anything started from the env file alone
  — as the staging container is — 500s on every request. That is a live
  landmine: remove the dead URL from `.env.production` or repoint it at
  `redis://redis-local:6379`.
- **The worker's hot-user refresh loop is already inert**, because it returns
  early when response caching is off. It is not competing for upstream capacity.
  Worth knowing it also writes to `public:user:timeline:<hash>` while the API
  reads `...:reliability-v4`, so those entries would never be read even with
  caching enabled.

### The lever deliberately left alone

`READ_THROUGH_CACHE_ENABLED=false` and the stale-on-error fallback were switched
off on purpose on 2026-10-30 (`reports/fresh-responses-2026-10-30.md`) to make
this a live-only product: `no-store` responses, billing per upstream call. Those
switches are the largest remaining throughput lever — the stale fallback alone
would turn exhaustion 503s into slightly-old 200s — but turning them back on
changes what the product promises and how it bills, so it is a decision for the
owner, not a fix to apply quietly.

## Allowance survey, stale bounds and the two landmines (release `operation-guard-20261129-015815`)

### How old a stale answer would be: at most 2 minutes

As configured before today it would have been **up to 15 minutes**
(`STALE_IF_ERROR_SECONDS=900`), with a 1-hour hard ceiling. That is too old to
present as current, so:

- the code default is now **120 seconds**, and the production env file is set to
  120 as well;
- the stale response declares its own bound — `meta.stale_max_age_seconds` plus
  a warning naming the age — so a customer never has to guess;
- `STALE_CACHE_MAX_TTL_SECONDS` still caps whatever is configured.

Beyond that age there is no stale copy to serve and the request fails honestly.

### The stale fallback is now independent of response caching

They used to be one switch, which is why enabling stale answers meant accepting
full response reuse — a change to what every successful request returns and how
it bills. `staleFallbackEnabled()` now stands alone:

| `READ_THROUGH_CACHE_ENABLED` | `STALE_FALLBACK_ENABLED` | Successful requests | Failed requests |
| --- | --- | --- | --- |
| false | unset (**today**) | always fresh upstream | 503 |
| false | **true** | always fresh upstream, billing unchanged | answered from a copy ≤120 s old |
| true | unset | may be reused | answered from a copy |

So turning it on costs nothing on the happy path: every successful call still
goes to X, still bills per upstream call, still carries `no-store`. Only a call
that would have 503'd gets a recent copy instead. Off by default, so the
live-only policy stands until it is chosen. Covered by
`test/staleFallback.test.js`.

### Both landmines fixed

- **`REDIS_URL`** in `.env.production` pointed at `enabling-spaniel-186110.upstash.io`,
  whose 500,000-request allowance is fully spent — every request from a container
  started from that env file alone returned 500. It now points at
  `redis://redis-local:6379`, the same Redis the compose services already use.
  Verified: a container launched from the env file alone now serves
  `/user/timeline` 200, where it previously 500'd on everything.
- **The worker's refresh loop** wrote `public:user:timeline:<hash>` while the API
  reads `...:reliability-v4`, so every warm-up spent upstream allowance on an
  entry that could never be read. The version suffix now lives in one place,
  `RESPONSE_CACHE_VERSION` in `responseCachePolicy.js`, imported by both the API
  and the worker, so they cannot drift apart again. The loop also still exits
  early while caching is off, and now exits early when no hot users are
  configured.

### The allowance survey

Full table in `reports/operation-allowance-survey-2026-11-29.md`. The headline:
**X's limit is attached to the operation, not the query ID** — every operation
tested with both its stored and its current browser query ID returned the same
ceiling. Refreshing query IDs therefore never buys capacity; only choosing a
different operation does.

Of everything we serve, only three operations are scarce, and two of them have no
richer alternative:

| Operation | Allowance | Alternative |
| --- | --- | --- |
| ~~UserTweets~~ → UserOriginalsTimeline | 50 → **250** | **done — 5×** |
| **Followers** (`/user/followers`, `/user/followers-ids`) | **50** | none found; X caps follower enumeration deliberately |
| UserHighlightsTweets | 50 | none; both query IDs give 50 |
| SearchTimeline | 50 | none; search has no substitute operation |

Everything else — replies, media, following, verified followers, retweets, list
search, explore, home timeline — is already at 500, and `TweetDetail` is 300,
`UserByScreenName` 150. There is no further swap of the `UserTweets` kind
available: that was the one genuinely mispicked operation.

`Followers` at 50 is now the likeliest endpoint to exhaust under a crawl —
1,100 per 15 minutes fleet-wide, about 73/min — in exactly the position
`/user/tweets` was in this morning. It cannot be fixed by operation choice. The
options are more accounts, or the stale fallback above.

## Audit of every mechanism added this session (release `operation-guard-20261129-024816`)

Each safeguard was checked against live production behaviour for three things:
does it waste upstream capacity, can it hurt customers, and what happens to it
under stress. Three real gaps were found in my own work and fixed.

### Gap 1 — parks never expired (silent, permanent capacity loss)

`excludedOperationNames` had no expiry. An account parked once stayed parked
until a restart, so a wrong park — or a restriction X later lifted — cost that
account's capacity for that operation **forever**, and nothing reported it.

Parks now live in `parkedOperations` with an expiry and are reported with the
time they lift. A still-restricted account is simply re-parked at the cost of one
request; a healthy one returns to service by itself.

### Gap 2 — the parking evidence was confounded

Even with "another account served the same request" as proof, the burst metrics
showed the flaw plainly: 5 `transaction_generator_rebuild` steps and 5
`account_suspected_retry` steps in one burst. The ladder had rebuilt the
transaction header *between* the two attempts, so the retry may have succeeded
because of the fresh header, not the different account — and the first account
was blamed for it.

Parks are now graded by evidence:

| Evidence | When | Park |
| --- | --- | --- |
| **strong** | the retry differed only by the account | 30 minutes |
| **weak** | the ladder also rebuilt or forced a transaction header on this request | 3 minutes |

After the same burst on the fixed build: **zero accounts parked**, all endpoints
200. The confounded suspicions now cost minutes instead of half an hour.

### Gap 3 — recovery work was invisible outside search

`recordSearchRetry` returns early unless `domain === 'search'`, so every rung of
the 404 ladder running on user and tweet endpoints recorded nothing. The
amplification I was worried about could not be measured at all.

Every rung now also emits `upstream_recovery_total{operation,reason}`. First live
measurement: **11 recovery steps against 64 successful fetches — 1.17×
amplification**, not the 4× the ladder theoretically allows. The ladder is cheap
in practice.

### A brake for when it is not cheap

Recovery costs up to four upstream attempts per request, which is exactly the
wrong behaviour during a broad outage. After repeated whole-ladder failures for
one operation, recovery is now suppressed for 60 seconds and requests fail on
their first attempt (`X_RECOVERY_BREAKER_FAILURES`, `X_RECOVERY_BREAKER_MS`),
emitting `upstream_recovery_suppressed_total`.

### The rest, checked and left alone

| Mechanism | Finding |
| --- | --- |
| Universal transaction header | best-effort for non-required operations, so a generator fault degrades those calls instead of every endpoint. Generator is cached 10 min and single-flighted. No waste found. |
| Tier preference (standard first) | working as intended: 103 requests on standard accounts against 1 on protected during the audit. |
| Per-account budget (protected only) | never triggered in production; protected accounts sit far below 500/hour. |
| Default route capacity 600/min | well above observed traffic; no customer rejection attributable to it. |
| `verifiedAt` guard | cannot pin a dead template — the ladder refreshes and only adopts on verified data. |
| Feature repair on 400 | one retry, no query-ID churn, covered by tests. |
| Stale fallback | still off; bounded to 120 s when enabled. |

### Not a fault in our system

`rapidapi_plan_rate_rejected_total{plan=rapidapi_pro_500k}` = **39**. That
customer's plan carries `x-provider-ratelimit-limit: 2` — two requests per
second. A crawler running above that gets 429s from the plan gate regardless of
how much upstream capacity exists. If that customer is meant to crawl faster,
their plan's `providerRateLimitRequests` is the thing to raise, not anything in
the service.

## What would still hurt

1. **Search capacity is 11 accounts on one IP** (`5.75.212.213`), each capped at
   50 per 15 minutes. If X restricts these the way it restricted the old 11,
   search goes dark again — and a shared IP makes a correlated restriction more
   likely. Per-account proxies remain the single highest-value fix.
2. **One user agent across those 11 accounts.** Unchanged; needs different
   browser builds or machines, not UA spoofing.
3. **The standard tier is deliberately unbudgeted.** That is what makes those 11
   accounts fully productive, but sustained max-rate use is exactly the
   behaviour that got them restricted on search in the first place. If they
   start getting refused on other operations, the parking will contain it per
   operation — and capacity shrinks quietly as it happens. Watch
   `excludedOperationNames`. Setting `X_ACCOUNT_REQUEST_BUDGET` applies only to
   the protected tier, so capping the standard tier would need a per-tier
   budget, which is not built.
4. **No automatic replacement** for restricted accounts. The signal is now
   visible (`excludedOperationNames`, readiness breakdown); nothing acts on it.
5. **`/users/by-ids`** stays blocked behind a Cloudflare interstitial.
6. **One account left to sign in**: `Mrbsw9w`.

## The batch service never sent a transaction header (release `operation-guard-20261129-141605`)

Live metrics over 18 minutes: 1,112 successful upstream fetches against 597
customer-facing errors — and **454 of those errors, 76% of the total, came from
one endpoint**, `/batch/users-by-ids`. Capacity-related denials across the whole
service were 25.

| Count | Error | Verdict |
| --- | --- | --- |
| 454 | `x_operation_rejected` on `/batch/users-by-ids` | **a real defect** |
| 93 | `x_user_unavailable` on `/user/tweets` | correct — the requested X user does not exist |
| 42 | `no_search_results` on `/search` | correct — the query had no matches |
| 27 | plan rate limit | that customer's plan allows 2 requests/second |
| 17 + 8 | search capacity and circuit | our own caps, working as intended |

### The cause

`src/services/batchWebX.js` builds its own request headers in `sessionRequest`,
and that header set **never included `x-client-transaction-id`**. It is a
separate code path from the provider, so the universal-header work earlier today
never touched it.

This is the same root cause as the three-week search outage, surviving in a
different file: X answers a GraphQL request without a transaction header with an
empty-bodied 404, and every `/batch/*` route was making exactly that mistake on
every call.

The header is now attached best-effort — if the generator is unavailable the
request still goes out, because a batch route degrading is better than it
disappearing.

### Result

| Route | Before | After |
| --- | --- | --- |
| `/batch/users-by-ids` | 503 on every call | **200**, 2 of 2 profiles, 0.41 s |
| `/batch/relationships` | — | **200** |
| `/batch/follow-ids` | — | **200**, 5 ids with a cursor |
| `/users/by-ids` | 503 (feature-flagged off) | **200**, 2 of 2 profiles |

`/users/by-ids` had been disabled behind `X_USERS_BY_IDS_ENABLED` because X
refuses `UserByRestId` and `UsersByRestIds` with 403 — which I re-confirmed today
on healthy and suspended accounts, with and without a transaction header. The
endpoint is now served the way the batch service already did it: one REST
`friendships/lookup.json` call turns ids into handles (200, 100 ids per call,
500 per 15 minutes), then `UserByScreenName` returns each profile. The flag is on
and the endpoint works.

Full GET sweep after the change: `/user/info`, `/user/tweets`, `/user/timeline`,
`/user/replies`, `/user/media`, `/user/followers`, `/user/following`,
`/user/verified-followers`, `/user/highlights`, `/search`, `/users/by-ids` — all
200.

### On the RapidAPI dashboard

Provider error rate is **42%, down from 55%** this morning. The Logs panel,
however, returns "No Data" at every range — 1 hour, 3 hours, 24 hours, 7 days —
and after an explicit reload, while the call counter increments live. Per-request
detail is not available there, so the error breakdown above comes from the
service's own metrics instead.
