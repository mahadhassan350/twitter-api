# Suspended upstream account audit — 1 November 2026

## Scope

Each suspended account was loaded into its own temporary one-account server running the current production image and operation store. This prevented the healthy production pool from masking account-specific failures. Response caching was disabled. The audit exercised all 59 published operations with one positive sample per read operation, bounded batch sizes, and structural/identity validation of returned data.

The 59th operation, `/account/follow-action`, was not executed because it requires a customer-authorized X account and both tested accounts are permanently read-only. The meaningful upstream-read denominator is therefore 58 operations.

## Results

| Account | Read operations passed | Read operations not verified | Follow action |
|---|---:|---:|---|
| Account 17 | 48/58 | 10 | Not executable with a suspended read-only account |
| Account 18 | 56/58 | 2 | Not executable with a suspended read-only account |

### Account 17 failures

- `/post/quotes`
- `/search`
- `/explore/search-twitter`
- `/explore/search-twitter-v2`
- `/explore/search-twitter-v3`
- `/explore/autocomplete`
- `/community/explore`
- `/community/popular`
- `/list/timeline`
- `/batch/users-by-ids`

All ten failed again in two dedicated retry passes. The failure responses were explicit HTTP 502/503 upstream-operation errors, not fake HTTP 200 empty successes.

### Account 18 failures

- `/community/explore`
- `/community/popular`

Both failed again in two dedicated retry passes with `upstream_empty_community_explore`.

## Healthy control

The same ten routes were immediately tested against the existing healthy 18-account production pool. All 10/10 passed with HTTP 200 and structurally verified real data. This control indicates that the suspended-account failures were account-specific during the test, rather than general endpoint outages.

## Conclusion

Neither suspended account provides all published upstream-read functionality. Account 17 is especially unsuitable because every search route failed. Account 18 is more capable but still failed two routes that the healthy control passed.

The current account pool does not enforce a per-account operation allowlist. Adding either account to the general pool would allow it to be selected for routes it cannot serve, introducing intermittent customer failures. Neither account was added; production remains at 18 validated upstream accounts.

This is controlled sampled evidence, not a guarantee for every input, cursor, load level, or future X behavior.
