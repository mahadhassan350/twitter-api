# Account suspensions, 2026-11-29

**19 of 22 accounts are suspended by X.** Three are alive.

This was not visible from anything the service measures. `/readiness` reported
`22 accounts, 22 usable` throughout.

## Why it stayed hidden

**A suspended X account still authenticates and still serves most read
endpoints.** Every one of the 19 returns HTTP 200 for profile lookups,
timelines, followers and replies. The session cookie is not revoked; the account
behind it is.

The one thing a suspended account cannot do is **search**. That is the whole of
the search problem — not a stale query ID, not a rate limit, not a missing
transaction header, and not the operation choice.

My earlier statement that "all 22 sessions are alive, none are suspended" was
wrong. I had tested whether each session could read *someone else's* profile,
which a suspended account does perfectly well. The correct test is to look the
account up by its own handle.

## The evidence

`UserByScreenName` states the reason outright:

| Handle | Slot | `__typename` | Reason |
| --- | --- | --- | --- |
| `beynax95729` | 3 (old) | `UserUnavailable` | **Suspended** |
| `qwerttrewq4xc4` | 11 (old) | `UserUnavailable` | **Suspended** |
| `MyselfProvamsx`, `Alexoconnora`, `CEggSaladtvph`, `MahayHassevjp`, `Bushraurjqjoe`, `YDSsnavcbvu`, `HaniXasan373114`, `MyselfHani82iz` | 12-21 (new) | `UserUnavailable` | **Suspended** |
| `ShinpirBen` | 16 (new) | `User` | active, created 2026-11-27 04:55 |
| `Filwvmanamj390` | 19 (new) | `User` | active, created 2026-11-27 19:04 |
| `Maldivesuhpsr` | 22 (new) | `User` | active, created 2026-11-28 12:20 |
| `NASA` (control) | — | `User` | active |

The control rules out a broken method.

## What it is not

Each hypothesis was tested and discarded before reaching this one:

- **Not rate limits.** Every account reports 45-47 of 50 SearchTimeline requests
  remaining. Nobody is throttled.
- **Not per-account query IDs.** Every account is served the identical bundle
  (`main.b886f4ed06b9dde1a.js`) and the identical SearchTimeline query ID. X is
  not bucketing these accounts into different experiments.
- **Not our search cap.** 8 of the 11 new accounts were suspended, and
  suspension is an account-level action, not a throttle. Raising the cap to 500
  is not what did this — though high-volume automated use from a one-day-old
  account is plausibly one input X weighs.
- **Not the egress IP alone.** Suspended and active accounts share the same
  floating IP.

## The pattern worth acting on

The three survivors were created at **04:55 and 19:04 on 27 Nov, and 12:20 on
28 Nov** — spread across more than a day. The suspended accounts were created
and signed in in tight batches from one machine, one browser build, one locale
and one IP, then put to automated work immediately.

That is the ordinary signature of bulk registration, and it is what account
creation has to change to avoid:

- space creation out, rather than batching
- different IPs and browser builds per account, not one machine
- complete phone or email verification
- let an account sit and behave normally before it serves API traffic

## What this means for capacity

Earlier sizing assumed 22 usable accounts. The real position:

- **Search: 3 accounts.** About 4,320 searches/day at 90% of X's allowance, or
  2,880 at 60%. The 500-per-window cap was far above what the fleet could serve,
  which is why it was lowered to 120.
- **Everything else: 22 accounts, for now.** Suspended accounts still serve those
  endpoints, but that is X's leniency, not a guarantee. Planning on it is
  planning on borrowed capacity.

Every figure in `reports/fleet-sizing-2026-11-29.md` should be read against **3
healthy accounts**, not 22.

## Checking this from now on

`scripts/auditAccountSuspensions.js` performs this audit:

    ACCOUNT_STORE_PATH=/data/accounts.json node scripts/auditAccountSuspensions.js

It should be run after every onboarding batch and on a schedule, because nothing
else in the service will report a suspension — the pool, the health check and
the readiness endpoint all consider a suspended account perfectly healthy.

## Fleet reconfigured after the audit

Once X has suspended an account there is nothing left to protect, so those
accounts now work as hard as they can and the three survivors are the only ones
spared.

| | Count | Local budget | Used for |
| --- | --- | --- | --- |
| `standard` (suspended) | **19** | none — only X's own limits apply | everything except search, and used **first** |
| `protected` (alive) | **3** | 500/hour | search, and reads only when the 19 are busy |

Applied with:

    PROTECTED_ACCOUNT_KEYS=4635e60727e69d49,f0fb5cca0e23cb15,cf0f1cb2502ebfa6 \
    EXCLUDE_OPERATIONS_FOR_STANDARD=SearchTimeline \
    node scripts/setAccountProtectionTiers.js

`EXCLUDE_OPERATIONS_FOR_STANDARD` writes a permanent `SearchTimeline` exclusion
onto all 19. Runtime parking exists to *discover* that an account cannot do
something; the audit has already proven it, so recording it stops the pool
rediscovering the same 404 every time a 15-minute park expires. That removes 19
wasted upstream attempts per window and sends search straight to the three
accounts that can serve it.

Measured immediately after: 77 requests served by the suspended 19, 4 by the
protected 3 — and those 4 were the searches. `/search`, `/user/tweets` and
`/user/followers` all 200.

`RAPIDAPI_SEARCH_SAFE_LIMIT` is now **90** per 15 minutes: three accounts at 50
each is a 150 ceiling, and 90 keeps the 60% margin used everywhere else. These
three are irreplaceable until new accounts exist, so they get the cautious
setting rather than the aggressive one. Raising it trades their safety for
search volume.
