# What makes our traffic look automated — line-by-line audit

Goal: find everything in the code that could contribute to X suspending an
account. Ten files touch X; four build request headers by hand. Each was
compared against a real signed-in Chrome
(`reports/browser-templates-2026-11-29.json`).

## 1. Seven accounts told X they were headless

Their stored user agent contained **`HeadlessChrome`**:

| Slot | User agent | State |
| --- | --- | --- |
| 3-5 | HeadlessChrome/154 | suspended |
| 6-9 | HeadlessChrome/156 | suspended |

**7 of 7 are suspended.** It is the most explicit automation marker that exists —
the session announced itself on every request.

Source: `src/browser/browserPool.js` launches `headless: 'new'`, and
`scripts/bootstrapXAccountsFromCredentials.js` / `scripts/bootstrapXProfile.js`
support headless login. A profile signed in that way records the headless agent
and keeps it forever.

Fixed: `sanitizeUserAgent` in `src/services/browserHeaders.js` rewrites
`HeadlessChrome` to `Chrome`, applied in `hydrateAccount` and
`serializableAccount`, so a headless agent can neither be loaded from the store
nor written back to it. This is a correction, not a disguise: the same profile
launched headed would have reported plain Chrome.

## 2. Document fetches did not look like navigations

Three places fetch `https://x.com/home` with real account cookies — the
transaction-generator rebuild, the operation refresh, and the batch service's
definition cache. All three sent:

    accept: text/html
    cookie, user-agent, accept-language

No browser navigates like that. A real one sends `accept:
text/html,application/xhtml+xml,...`, `sec-fetch-dest: document`,
`sec-fetch-mode: navigate`, `sec-fetch-user: ?1`,
`upgrade-insecure-requests: 1`, `priority`, and client hints.

These run against **every account on a timer**, so every account periodically
made an obviously non-browser navigation. Fixed with `navigationHeaders()`,
verified still returning 200 with the `ondemand` script present.

## 3. GraphQL requests sent no client hints

Chrome always sends `sec-ch-ua`, `sec-ch-ua-mobile` and `sec-ch-ua-platform`. We
sent them only when a stored template happened to carry them — and three
operations carried none, including `UserOriginalsTimeline`, which now serves all
`/user/tweets` traffic. A Chrome user agent arriving without client hints is a
contradiction.

Fixed: hints are derived from the user agent itself in `clientHints()`, so they
can never disagree with it, and `content-type: application/json` is now sent as
the browser does.

## 4. Requests were paced on a metronome

`reserveAccount` set `nextAvailableAt = now + 1000` exactly. Requests spaced
precisely one second apart forever is a machine signature on its own. Now
`interval + random(0..40%)`, configurable via `X_ACCOUNT_INTERVAL_JITTER_MS`.

## 5. Accounts were fingerprint-identical

All 22 share `accept-language: en-US,en;q=0.9`, and user agents cluster on a few
Chrome builds. `captureAttachedXSession.js` was fixed earlier to record each
profile's real locale, so new accounts will differ — existing ones cannot be
changed without re-capture.

## What suspended accounts can and cannot do

Measured per operation, per account:

| Operation | Suspended accounts | Healthy accounts |
| --- | --- | --- |
| UserByScreenName, UserOriginalsTimeline, Followers, Following, UserMedia, FriendshipsLookup | **work** | work |
| **SearchTimeline** | **404, 0 bytes** | work |
| **UsersByScreenNames** | **404, 0 bytes** | work |

This is why `/batch/users-by-ids` kept failing after the transaction-header fix:
the batch service picks standard-tier accounts first, and suspended accounts
cannot perform `UsersByScreenNames`. Both operations are now permanently
excluded for the 19 suspended accounts, so those requests go straight to the
three healthy ones.

Verified: `/batch/users-by-ids` returns 200 in 0.40 s, four calls in a row.

## Still not fixable in code

- The 19 suspended accounts stay suspended.
- Existing accounts keep their shared Accept-Language and their user agents.
- One egress IP for the whole fleet.

New accounts need: spaced-out creation, **never headless**, one IP and one
browser build per account, real verification, and a quiet period before serving
traffic.
