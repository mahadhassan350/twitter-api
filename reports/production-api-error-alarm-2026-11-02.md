# Production API 10-error alarm

- Deployed: 2026-11-02
- Production threshold: 10 consecutive customer-facing HTTP 5xx responses
- Scope: global API streak and independent per-endpoint streaks
- Excluded: HTTP 4xx responses, including validation errors and rate limits
- Recovery: a successful HTTP 2xx/3xx response resets the applicable streak
- Privacy: snapshots contain no customer identity, query, credentials, or response body
- Notification automation: `production-api-10-error-alarm`
- Schedule: every minute
- Automation status: active
- Initial production state: healthy; zero consecutive 5xx responses and no active incident
- RapidAPI Provider Alerts: not active because RapidAPI's alert page rejected creation with HTTP 400

Verification:

- Full test suite: 191 passed, 0 failed
- Staging container readiness: passed
- Production container health: healthy
- Production detector snapshot: threshold 10, no active incident
