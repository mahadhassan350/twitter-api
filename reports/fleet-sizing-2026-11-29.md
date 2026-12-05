# Fleet sizing for 1M–10M requests a day

Produced by `scripts/fleetCapacityPlan.js` from the allowances measured live on
2026-11-29 (`reports/operation-allowance-survey-2026-11-29.md`).

## Why the existing planner cannot answer this

`scripts/capacityPlan.js` sizes from concurrency — one request per second per
account, which implies 86,400 requests per account per day. That is not what
limits us. X caps each account **per operation per 15-minute window**, and at
best that is 500 per window (48,000/day), at worst 50 (4,800/day). Sizing from
the concurrency figure overestimates fleet capacity by between **2x and 18x**
depending on which endpoints the traffic hits.

## What one account is actually worth

At your current production mix (47% `/user/info`, 45% `/user/timeline`, the rest
retweets, threads and quotes):

| Utilisation of X's allowance | One account serves | 22 accounts serve |
| --- | --- | --- |
| 60% (comfortable) | **10,511 / day** | 231,000 / day |
| 90% (aggressive — where the search cap sits today) | **15,766 / day** | 347,000 / day |

Today's traffic is roughly 100,000 requests a day, so the current fleet is at
about 40% of its comfortable capacity. That is consistent with what we saw:
headroom overall, but specific endpoints exhausting because their operation is
scarce.

## Accounts required

| Target | At 60% utilisation | At 90% utilisation |
| --- | --- | --- |
| **1,000,000 / day** | **96 accounts** | **64 accounts** |
| **10,000,000 / day** | **952 accounts** | **635 accounts** |

Those are the honest numbers: 1M/day needs roughly **3–4x** the current fleet,
10M/day needs roughly **30–45x**.

The mix matters enormously. The same million requests needs only ~35 accounts if
it is all 500-allowance endpoints (replies, media, following, retweets), but
~350 accounts if it is all `Followers` or search. Shifting demand toward the
generous operations is worth as much as buying accounts.

## Search, sized separately

Search is capped per window, so it is sized per window:

| Searches per 15 min | Per day | Search-capable accounts needed |
| --- | --- | --- |
| 500 (today's cap) | 48,000 | 11 (what we have) |
| **2,000** | **192,000** | **45 at 90%, 67 at 60%** |

Only accounts X has **not** restricted for search count. We have 11, and the
other 11 are permanently search-restricted. So 2,000 per window needs roughly
**4–6x more search-capable accounts than exist today** — and new accounts must
stay unrestricted, which is what the per-account IP work is for.

## If the load is search

Search is the most expensive thing we serve: `SearchTimeline` allows **50 per 15
minutes per account**, a tenth of what the generous operations allow. One account
is worth 4,800 searches a day at X's full allowance.

| Utilisation | One account serves | 11 search-capable accounts serve |
| --- | --- | --- |
| 60% (comfortable) | **2,880 / day** | 31,680 / day |
| 90% (aggressive) | **4,320 / day** | 47,520 / day |

Accounts required for a search-only load:

| Target | At 60% utilisation | At 90% utilisation |
| --- | --- | --- |
| **1,000,000 searches / day** | **348 accounts** | **232 accounts** |
| **10,000,000 searches / day** | **3,473 accounts** | **2,315 accounts** |

Against the 11 search-capable accounts that exist today, 1M/day is roughly
**21x** the current search fleet and 10M/day about **210x**. Every one of those
accounts must be search-capable: half the current fleet is permanently
search-restricted and contributes nothing here.

For comparison, the same volume on the current mixed traffic needs 96 and 952
accounts. **Search costs about 3.6x more fleet per request than everything else.**

### Three limits that bite before the accounts do

A search-only million a day is 10,417 per 15-minute window, or **11.6 requests a
second sustained**; ten million is 104,167 per window and **116 a second**. Three
settings stand between us and that, and none of them is an account:

| Setting | Today | Needed for 1M/day | Needed for 10M/day |
| --- | --- | --- | --- |
| `RAPIDAPI_SEARCH_SAFE_LIMIT` (per 15 min) | 500 | 10,417 | 104,167 |
| `SEARCH_MAX_IN_FLIGHT` | 3 | ~18 | ~180 |
| API container | 1 × 0.75 CPU | several instances | horizontal scaling |

`SEARCH_MAX_IN_FLIGHT=3` is the one that bites first. At roughly 1.5 s per
search, three concurrent searches cap throughput at about 2 per second —
**172,800 a day**, well under a million, no matter how many accounts are added.
That is a configuration change, but raising it only helps once the accounts exist
to absorb the concurrency.

## The constraint nobody can buy around

At 60–100 accounts, sharing two IP addresses is not viable: that is precisely the
correlated-fingerprint pattern that got 13 accounts restricted. A fleet of this
size needs roughly one dedicated IP per account — about **$1.50–2.00 per IP per
month**, so ~$150/month at 96 accounts and ~$1,400/month at 950. That cost scales
with the fleet and should be planned alongside it, not after it.

## Park durations, in this context

A park takes one account out of one operation for a short time. Re-testing a
parked account costs exactly **one request per account per window** — with 11
parked accounts and 15-minute parks that is about 1,056 requests a day, roughly
**0.1% of a million-request day**.

Protection that cheap should not be bought with half-hour outages of real
capacity, so parks were shortened:

| Evidence | Was | Now |
| --- | --- | --- |
| strong (retry differed only by the account) | 30 min | **15 min** |
| weak (a transaction header was also rebuilt, so the retry is confounded) | 3 min | **2 min** |

A genuinely restricted account is simply re-parked each window, which is the cost
we are happy to pay. An account misjudged under load is back in service within
minutes instead of being sidelined for half an hour.
