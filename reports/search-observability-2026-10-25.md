# Production search observability — 2026-10-25 (Europe/Istanbul)

The production API now records low-cardinality, query-free telemetry for the five uncached search routes: `/search`, `/explore/search-twitter`, `/explore/search-twitter-v2`, `/explore/search-twitter-v3`, and `/explore/autocomplete`. The deployed API process began its current measurement window at `2026-10-24T21:57:05.016Z`. Only the API service was restarted; the worker remained running. The previous source files and image were retained on the server for rollback.

The new metrics are:

- `search_requests_total{route,status}` — exact origin request counts by published route and HTTP status.
- `search_request_duration_ms{route,status}` — last 1,000 origin durations per label, including average and p95.
- `search_upstream_attempts_total{endpoint}`, `search_upstream_responses_total{endpoint,status}`, `search_retries_total{endpoint,reason}`, and `search_account_acquire_failures_total{endpoint,reason}` — fixed-label upstream diagnostics.
- Existing `search_phase_duration_ms{endpoint,phase}` still measures account wait, transaction header, upstream HTTP, operation refresh, and normalization.

No query text, account name, token, cookie, response body, or customer ID is added to these search metrics. The API JSON and cache policy were not changed. `/metrics` is an origin view, so it cannot measure latency inside the RapidAPI gateway or a customer's network; that requires gateway-side data.

Security note: the pre-existing HTTPS `/metrics` endpoint currently answers unauthenticated requests with HTTP 200, and its older `http_*` metric labels contain customer identifiers. The new `search_*` labels do not. Restricting `/metrics` to an authenticated or private monitoring path is recommended, but was not included in this latency-only deployment because it could interrupt existing monitors; the user should approve that separate access change.

## Deployment verification

The full test suite passed after deployment: 93 tests, 0 failures, including the new search-specific and route-level counter tests. The production `/readiness` endpoint returned HTTP 200, and the API container became healthy.

A brief authenticated origin smoke check at `2026-10-24T21:57:21Z` returned HTTP 200, non-empty data, and `cache: bypass` for all five routes:

| Route | Items | End-to-end origin check (ms) |
|---|---:|---:|
| `/search` | 20 | 1,686 |
| `/explore/search-twitter` | 20 | 1,172 |
| `/explore/search-twitter-v2` | 20 | 707 |
| `/explore/search-twitter-v3` | 20 | 314 |
| `/explore/autocomplete` | 10 | 220 |

The fixed-label request counters each recorded one successful response. Search upstream attempts and successful responses each recorded four; autocomplete recorded one. An immediately preceding smoke check on the first deployment caught one X upstream HTTP 404, one retry, and a 365 ms operation refresh; the route recovered with real data but took 2,123 ms. That single event demonstrates a possible tail-latency cost, not its frequency in customer traffic. The second deployment reset process-local metrics, so that event is **not** in the current 24-hour window.

## Follow-up

A read-only scheduled follow-up will examine the current process after at least 24 hours of uptime. It will not generate requests, change production, or call the initial five test requests customer traffic. If organic volume is too low, the result will say that no representative conclusion is possible. The follow-up should compare route status counts, upstream 404/429/5xx counts, retries, account-acquisition failures, and rolling origin p95. It must not infer a RapidAPI gateway-only delay from origin metrics.

For a manual redacted snapshot, stream `scripts/productionSearchTelemetrySnapshot.js` into `node --input-type=module` inside the API container. The script prints only `search_*` counters and latencies.

No retry policy, account rotation, caching, or response-content behavior was changed. A production optimization should wait for a reproducible pattern in the new telemetry.
