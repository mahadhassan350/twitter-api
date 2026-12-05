# Production remediation, 2026-11-28

Deployed and verified in production on 2026-11-28 ~20:50 UTC. Release
`operation-guard-20261128-231757`.

**The original diagnosis in this report was wrong, and the corrected version is
below.** The search outage was never caused by a stale query ID. It was caused by
requests reaching X without a valid `x-client-transaction-id`, which X answers
with an empty-bodied `404` — a response that looks exactly like a bad query ID.
Every self-healing mechanism in the codebase then misattributed it.

## The evidence that settled it

`scripts/isolateSearchFailure.js` sends the same search three ways with a freshly
built transaction ID, against a real session:

| Query ID | Features | Transaction ID | Result |
| --- | --- | --- | --- |
| `vLHjqbDv7TPFMBkIIO1nOA` (bundle, "dead") | stale, 39 | fresh | **200**, 20 items |
| `vLHjqbDv7TPFMBkIIO1nOA` | fresh, 42 | fresh | **200**, 20 items |
| `hz_94eVAtrtQo_vO3my7Rw` (June) | fresh, 42 | fresh | **200**, 20 items |
| any of the above | either | **absent** | **404**, 0 bytes |

`scripts/captureRealSearchRequest.js` confirms it from the other side: a real
signed-in Chrome performing the same search sends `vLHjqbDv7TPFMBkIIO1nOA` —
the ID this report previously called dead — and receives **200**. Its request
carries `x-client-transaction-id`; ours did not.

So the discriminating variable is the transaction header alone. All three query
IDs work with it; none work without it.

## What was actually wrong

| # | Defect | State |
| --- | --- | --- |
| 1 | Search requests reached X without a valid transaction ID and got an empty `404`. The provider read `404` as "query ID is stale", refreshed the ID from the web bundle, wrote the result to the operation store, and opened a 15-minute circuit. That is how `x_web_bundle` came to own `SearchTimeline` on 2026-11-06, and why 63 consecutive attempts failed. The ID churn was a *symptom* of the misread, not the cause. | Fixed and verified |
| 2 | The upstream pool fell from 22 to 9. Removal is manual only and `/readiness` reports the file's length with no health filter, so the decline was invisible until someone deleted the suspended entries by hand. | 11 verified accounts merged; pool at 20 |
| 3 | The pool was one fingerprint cluster: a single egress IP, 5 user agents across 22 accounts, one Accept-Language, and no per-account egress anywhere in the code. | Per-account egress deployed; 2 distinct addresses live |
| 4 | `/users/by-ids` is blocked — `UserByRestId` and `UsersByRestIds` return a Cloudflare interstitial (403) for every session. | Not fixable from here; the 503 is correct |

## What is deployed

- `src/services/xGraphqlProvider.js` — a template that has served verified data
  carries `verifiedAt` and can no longer be displaced by an unverified bundle ID.
  A `404` on any operation refreshes the ID, is granted one extra attempt to try
  it, adopts it only after a verified response, and otherwise reverts to the
  known-good ID. A `404` on `SearchTimeline` also invalidates the local
  transaction generator.
- `src/services/xOperationRefresh.js` — resolved IDs cached for
  `X_OPERATION_REFRESH_TTL_MS` (default 5 min).
- `src/services/operationStore.js` — persists `verifiedAt`.
- `src/services/accountEgress.js` (new) — per-account egress, wired into both
  upstream call sites.
- `scripts/auditSessionIsolation.js` — reports `egress.distinctOutboundAddresses`.
- `scripts/captureAttachedXSession.js` — records each profile's real locale.
- New: `applyVerifiedOperations.js`, `mergeStagedUpstreamAccounts.js`,
  `captureRealSearchRequest.js`, `isolateSearchFailure.js`,
  `generateFloatingEgressPlan.js`, `probeEgressPath.js`.
- Tests: 216 pass.

Both `api` and `worker` run the release image. The worker matters: it also writes
the operation store, so leaving it on the old image would have let it re-poison
the store within minutes.

## Verified in production

    /readiness                 status ready, accounts 20
    /search?q=openai           200, 19 items
    /search?q=nvidia           200, 20 items
    /search?q=ai+safety        200, 20 items
    /endpoint-readiness        search routes ready, degraded 0

Stored template after live traffic — the guard stamped this itself on the first
verified response:

    SearchTimeline  vLHjqbDv7TPFMBkIIO1nOA  source browser_capture
                    verifiedAt 2026-11-28T20:47:58.653Z

Egress, from `auditSessionIsolation.js`:

    distinctOutboundAddresses 2
      default      slots 1-11   -> 167.233.133.202 (DE)
      172.29.0.10  slots 12-22  -> 5.75.212.213    (DE)

All 22 stored sessions pass an authenticated read (`UserByScreenName`, NASA
resolved, no Cloudflare challenge), 11 on each address.

## Still open

- **The retry gap that caused the outage.** On a `SearchTimeline` 404 the
  transaction generator is invalidated, but protected search runs with
  `attempts = 1` and only the query-ID branch raises it. So the rebuilt generator
  is never used inside that request: the circuit opens for 15 minutes and the
  next request starts from a cold generator. A restart is currently the only cure.
  The fix is to grant the same one extra attempt after invalidating the generator
  that the query-ID refresh already gets.
- **Two healthy accounts idle.** Slots 8 and 9 have no `profileDir`, and
  `X_REQUIRE_PROFILE_ASSIGNMENT=true` excludes them — which is why the pool loads
  20 of 22. Both answer authenticated reads fine. Assigning a fake profile path
  would defeat the isolation check; they need re-capturing in their own profiles.
- **One address for eleven accounts.** `5.75.212.213` is shared by slots 12-22.
  Better than the single cluster that killed 13 accounts, but still a cluster.
  Per-account proxies (`EGRESS_PROXY_POOL`) or more Floating IPs
  (`EGRESS_IPV4_POOL` via `generateFloatingEgressPlan.js`) remain the real fix.
- **One user agent across the eleven new sessions.** All captures predate the
  locale fix and share one Chrome build. Genuine spread needs different browser
  builds or machines.
- **`/user/followers`.** No known-good template; the stored and bundle IDs both
  404. Now worth re-testing with a valid transaction ID before assuming the ID is
  the problem — the same misread may apply.
- **`/post/quotes`.** `QuoteTweets` absent from the local store; re-check against
  production.
- **One account left to sign in.** Ten of twelve were staged; `account-011`
  (Maldivesuhpsr) was captured and merged. `Mrbsw9w` still needs a manual
  sign-in via `Open-X-Floating-Account-12.cmd`.
