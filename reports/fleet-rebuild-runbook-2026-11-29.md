# Rebuilding the account fleet

Nineteen of twenty-two accounts were suspended. The audit traced it to **how
they were created**, not how they were used, so this is the procedure that
changes. Everything below that can be enforced in code now is.

## What is enforced automatically

| Rule | Where | Effect |
| --- | --- | --- |
| Sign-in is never headless | `scripts/bootstrapXAccountsFromCredentials.js` | throws; the option was removed, not defaulted off |
| A headless session is never captured | `scripts/captureAttachedXSession.js` | throws, naming the profile to redo |
| A headless agent never reaches X | `accountStore.js` via `sanitizeUserAgent` | rewritten on read and write |
| A session failing admission never serves traffic | `scripts/mergeStagedUpstreamAccounts.js` | skipped unless `ALLOW_UNSAFE_ACCOUNTS=true` |
| Requests match a real Chrome | `test/chromeParity.test.js` | fails the build if a header Chrome sends goes missing |

`src/services/accountAdmission.js` refuses a capture outright when it reports a
headless browser or an automation tool, or when it lacks a session, a csrf
token, a user agent, a locale or its own profile directory. It warns — without
blocking — when a session shares a user agent, a locale or an egress address
with the rest of the fleet, and flags a batch that is uniform in any of those.

## Signing in from the server

An account signed in from one country and then operated from another is an
anomaly X can see. The onboarding browser removes that: a real, visible Chrome
runs on the server itself and leaves from the same address the account will use.

    ./deploy/onboard-account.sh start <name> <locale> [proxy-url]

It launches Chrome 158 on a virtual display — **not headless**, so the user
agent carries no automation marker — inside a container capped at 0.6 CPU and
1.1 GB, because the host has one CPU shared with the live API. Supplying a
proxy makes the sign-in leave from that account's own address, which is the
point: one shared IP is the single correlation X can draw across a whole fleet.
Without one it uses the shared floating IP.

To sign in, tunnel the view and open it in an ordinary browser:

    ssh -i <key> -N -L 6080:127.0.0.1:6080 root@167.233.133.202
    # then open http://localhost:6080/vnc.html

**A person types the credentials.** Nothing in this tooling does.

Afterwards:

    ./deploy/onboard-account.sh capture <name>   # reads the session over DevTools
    ./deploy/onboard-account.sh merge   <name>   # admission checks, dry run first
    ./deploy/onboard-account.sh stop             # frees the CPU and memory

The capture refuses a profile that is not fully authenticated, and refuses one
reporting a headless browser. The merge applies the admission rules and prints
any fleet-level warning before anything is written.

Verified end to end on 2026-11-29: Chrome 158 with no "Headless" in its user
agent, leaving from `5.75.212.213` — the fleet's address — DevTools reachable
from the API container, and the capture correctly refusing an unauthenticated
profile.

## Creating accounts

1. **One profile, one machine identity, one address.** A separate Chrome profile
   directory per account, and a different egress IP per account. Creating ten
   accounts from one IP in an afternoon is the pattern that produced this.
2. **Never headless.** A visible window, always. The code now refuses, but the
   reason matters: `HeadlessChrome` in the user agent is a declaration.
3. **Space them out.** The three survivors were created at 04:55 and 19:04 on
   27 Nov and 12:20 on 28 Nov — hours apart. The suspended ones came in tight
   batches. Hours between accounts, not minutes.
4. **Vary the fingerprint.** Different `--lang` per profile, and different
   Chrome builds where possible. All 22 accounts currently share one
   Accept-Language.
5. **Complete verification.** Email and phone, before the account is used.
6. **Let it settle.** Sign in, browse normally, leave it alone for a day. An
   account whose entire history is API reads from minute one has no cover story.

## Admitting them

    STAGED_ACCOUNTS_DIR=/data/staged-<date> ACCOUNT_STORE_PATH=/data/accounts.json \
      EGRESS_PROXY_POOL="http://u:p@ip1:port,http://u:p@ip2:port" \
      DRY_RUN=1 node scripts/mergeStagedUpstreamAccounts.js

The dry run prints a verdict per account and any fleet-level warning. Read them
before dropping `DRY_RUN`. `EGRESS_PROXY_POOL` gives each account its own
address; without it they all share one, which is what the warnings will say.

Then confirm X agrees the accounts are alive:

    ACCOUNT_STORE_PATH=/data/accounts.json node scripts/auditAccountSuspensions.js

Run that after every batch and on a schedule. Nothing else reports a suspension:
the pool, the health check and `/readiness` all count a suspended account as
healthy, which is how the last decline stayed invisible.

## What cannot be fixed, only avoided next time

- The 19 suspended accounts stay suspended.
- Existing accounts keep the Accept-Language and user agents they were captured
  with; only a re-capture changes those.
- One egress IP for the whole fleet until per-account proxies are bought. At
  60-100 accounts this stops being optional — it is the single correlation X has
  across the whole fleet.

## The fleet as it stands

The suspension audit found a **fourth** live account the earlier check had
missed: `Wembmhm2` (slot 1, created June 2026), the oldest in the fleet. It was
tiered expendable and being worked hardest.

| | Count | Who |
| --- | --- | --- |
| Live, protected | **4** | Wembmhm2, ShinpirBen, Filwvmanamj390, Maldivesuhpsr |
| Suspended, expendable | 18 | the rest |

Wembmhm2 is alive but cannot serve `SearchTimeline` or `UsersByScreenNames`
(both 404), so it keeps those exclusions while still being budgeted — losing a
live account to overuse would cost more than the throughput it gives up.

Search therefore runs on three accounts, and the batch operation on three.

## Sizing

`reports/fleet-sizing-2026-11-29.md` has the arithmetic. Briefly: one account is
worth about 10,500 requests a day at the current traffic mix, so 1M/day needs
roughly 96 accounts and 10M/day roughly 950. A search-only million needs 348.
Every one of those needs its own IP.
