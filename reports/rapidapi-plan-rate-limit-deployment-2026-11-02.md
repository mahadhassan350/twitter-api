# RapidAPI plan rate-limit deployment — 2 November 2026

## Outcome

- Production now enforces per-customer provider limits before upstream work:
  - Basic: 15 requests per minute
  - Pro: 2 requests per second
  - Ultra: 5 requests per second
  - Mega: 10 requests per second
- The current public monthly quotas are preserved: 1,000; 500,000; 1,500,000; and 3,800,000 requests.
- `/user/timeline` and `/user/tweets` share a separate 60-request-per-minute upstream-capacity guard.
- Rejected requests return HTTP 429 with `plan_rate_limited` or `upstream_capacity_rate_limited`, `Retry-After`, reset time, limit, and window details. They do not consume an upstream request.
- Metrics now distinguish customer-plan rejections from shared upstream-capacity rejections.

## Basis

- Production has 22 upstream accounts.
- The observed `UserTweets` allowance is 50 requests per 15 minutes per account: 1,100 total requests per 15 minutes.
- The 60-per-minute shared guard permits at most 900 timeline requests per 15 minutes, reserving 200 requests (18.2%) for timing variation and recovery.
- Competitor comparison:
  - Tweet API: Pro 60/minute, Ultra 120/minute, Mega 200/minute.
  - Twitter283 advertises 100/second on paid plans, which is not supportable by this upstream pool.
  - Twttr API advertises 10/second on paid plans, also above this upstream pool's sustained capacity.

## Verification

- All 186 local automated tests passed.
- The candidate image passed staging readiness.
- Staging and production both accepted exactly the configured number of concurrent requests and rejected the next request with HTTP 429 and `Retry-After` for all four plans.
- Production reports `ready`; the API container is healthy on image `sha256:c3426db73f92ea40f144a6927f91bfbf2f80f9aab3f48cdc6d4bf34d5eee2b1a`.
- The live `/plans` response reports the correct current quotas and rate windows.

## Rollback

- Current release: `plan-rate-limits-20261102-030701`
- The prior image and both replaced source files are stored under `/opt/twitter-api/backups/plan-rate-limits-20261102-030701`.

## Marketplace publication

- The server-side limits are live.
- RapidAPI's public pricing page was updated and verified to show Basic 15/minute, Pro 2/second, Ultra 5/second, and Mega 10/second.
