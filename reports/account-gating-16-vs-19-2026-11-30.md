# Why slot 16 was gated and slot 19 was not — 30 November 2026

Five accounts were gated out of search in about 24 hours (X answers
`ProductDisabled: Closed gate stopped execution of the pipeline (LatestTab)`).
Slots 16 and 19 are the cleanest comparison in the fleet, so they were taken
apart on every axis available. Each finding below is marked as **verified**
(measured or reproduced) or **lead** (consistent with all data, not proven).

Everything except section 5 cost zero requests to X. Section 5 cost seven
profile reads, one per account, from each account's own session and through
the egress address it always uses.

## 1. Identical at the session level — verified

| | slot 16 | slot 19 |
|---|---|---|
| created (from X id) | 27 Nov 04:54 | 27 Nov 19:03 |
| merged into pool | 28 Nov 20:29:52 | 28 Nov 20:29:52 (same minute) |
| cookies | 14, same set of names | 14, same set of names |
| user agent | Windows, Chrome 158 | identical |
| Accept-Language | en-US,en;q=0.9 | identical |
| bearer | shared | shared |
| sign-in source | attached_chrome | attached_chrome |
| egress | floating, 5.75.212.213 | identical |
| position in pool | slot 16 in every backup | slot 19 in every backup |

Nothing stored about the session distinguishes them.

## 2. Our account picker gave 16 more work — verified

There is one rotating position shared by every request type
(`nextAvailableInTier` in `src/services/accountPool.js`). A search request takes
the first search-capable account at or after that position. From 29 Nov 11:45
until new accounts joined, only slots 16, 19 and 22 could search, and slot 16
sat directly after fourteen slots that cannot (1–15). Ordinary traffic walks
the position through those fourteen, so the next search lands on 16 more often.

Reproduced by running the real `accountPool.js` against the exact production
layout, with random arrivals in the measured customer mix (36% search, 6%
batch, 58% other):

| regime | slot 16 | slot 19 | slot 22 |
|---|---|---|---|
| cap 90 — searches per window | 34.7 (69% of X limit) | 27.9 (56%) | 27.4 (55%) |
| cap 240 — searches per window | 50 (100%, every window) | 50 (100%, every window) | 50 (100%) |
| cap 240 — batch `UsersByScreenNames` per window | **16.1** | 7.1 | 9.0 |

Batch lookups use the same picker and are also blocked on standard accounts,
so they pile onto the same slot. The skew is real and comes from our code, but
it is modest: about 25% more search, and 2.3× the batch lookups.

## 3. Hidden from everyone else — verified

Looking up `ShinpirBen` (16) or `AkramAbdurin3m` (23) from a healthy account
returns "not found or unavailable". Slots 19 and 22 resolve normally. The gate
is an account-level visibility restriction, not only a search block. This is
also why the suspension audit reports gated accounts as "gone".

## 4. Nothing recorded per account — verified gap

No log line has ever named the account that served a request, and container
logs (json-file, 5 × 10 MB) are discarded whenever the container is recreated.
What 16 actually did before it was gated cannot be reconstructed.

## 5. The one account-level difference: who they follow — lead

Each account's own profile, read from its own session:

| slot | account | following | followers | posts | likes | outcome |
|---|---|---|---|---|---|---|
| 19 | Filwvmanamj390 | 30 | 0 | 0 | 0 | ok |
| 22 | Maldivesuhpsr | 20 | 0 | 0 | 0 | ok |
| 16 | ShinpirBen | 15 | 0 | 0 | 0 | gated |
| 24 | YusufAbdur6e2p | 11 | 0 | 0 | 0 | gated, default avatar |
| 26 | ArwaAbdikvaj | 11 | 0 | 0 | 0 | gated |
| 23 | AkramAbdurin3m | 0 | 0 | 0 | 0 | gated |
| 25 | HananHassen7za | 0 | 0 | 0 | 0 | gated |

Every survivor follows 20 or more accounts; every gated account follows 15 or
fewer. That split holds for all seven accounts and is the only account-level
attribute found that separates them. It fits how trust scoring usually works:
an account with no posts, no likes and almost no follows, sending heavy search
traffic, looks like a scraper rather than a person.

It is seven accounts, so it is a lead, not proof. It is also not the whole
story: 19 and 22 carried the same search load and still survived, so load and
profile together are the likeliest combination.

## Ruled out as the deciding factor

- Browser: four of the five gated accounts were Windows, not Linux.
- Account age at merge: 22 went in at 8 hours old and survived; 16 went in at
  40 hours and was gated.
- Egress IP: 19 and 22 share it.
- Search load alone: 19 was at X's limit in every window under cap 240 and survived.

## What this points to

1. Fix the picker skew (certain, our code): choose the search-capable account
   with the most remaining allowance, not the first one after a shared
   position, and give every account a hard per-account search limit that no
   global cap can override.
2. Record which account served each request, and keep it across restarts, so
   the next gate can be traced instead of reconstructed.
3. Test the lead cheaply: warm the next account the way 19 and 22 look
   (follow 30 or more accounts, some likes or posts, a real avatar) before it
   takes any search, and keep its search load light. Compare it against an
   account added without warming.
