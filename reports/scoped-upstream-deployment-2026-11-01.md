# Scoped upstream deployment — 1 November 2026

## Outcome

- Production pool increased from 18 to 20 distinct authenticated X accounts.
- Account 17 is excluded from `SearchTimeline`, `SearchTypeahead`, `CommunitiesRankedTimeline`, `ListLatestTweetsTimeline`, and `UserByRestId`.
- Account 18 is excluded from `CommunitiesRankedTimeline`.
- Shared customer follow/unfollow actions remain customer-authorized and do not use these upstream sessions.

## Verification

- All 184 local regression tests passed.
- Candidate store: 20 accounts, 20 distinct actors, two scoped accounts, exclusion sizes 1 and 5.
- Isolated production-image proof using only Accounts 17 and 18:
  - two profile reads returned HTTP 200 with verified records;
  - search returned HTTP 200 with five verified records, using only the eligible account;
  - Community Explorer returned HTTP 503 `account_pool_exhausted` before an upstream request because both accounts were excluded.
- Production readiness returned HTTP 200 and `ready`.
- API container is healthy; worker is running; both use image `sha256:1e6e746e8aabd07a8fe854cefe52b592d0b4542ee97bff696838b753c12c211e`.
- Temporary uploaded session files and candidate data were removed after activation.

## Rollback

The prior image, source files, and 18-account store are preserved under `/opt/twitter-api/backups/scoped-upstreams-20261101-041500`.

## Limitation

The server could not resolve the external readiness hostname during activation. This did not affect the in-container readiness check, which passed, or the Docker health checks. No claim is made that an external DNS path was verified by this deployment step.
