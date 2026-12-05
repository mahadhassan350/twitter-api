# Fresh production responses — 30 October 2026 (Europe/Istanbul)

Stored customer-response reuse is disabled in the live API and worker. **178 tests passed; all 11 targeted checks passed in staging and through RapidAPI.** Repeats use the same request URL/body, with no cache-busting parameter.

Previously, only the five X search routes and user media bypassed response caching. Other reads could reuse stored or stale results; batch profiles also had a separate memory cache.

The production change disables response-cache reads/writes, stale fallback, materialized-response reads/writes, batch-profile reuse, and background response warming. Responses and redirects carry Cache-Control: no-store, max-age=0. Both processes report READ_THROUGH_CACHE_ENABLED=false and LIVE_DATA_PLANE_ENABLED=false. The X provider, account pool, authentication, quota logic, batch collection state and normalizer were protected by matching source hashes.

Sequential repeated profile/post requests fetched upstream again. Both repeated profile-batch examples used **2 upstream calls and 2 billing units**, with cache=bypass. Existing response contents and proportional billing rules were preserved.

Redis remains configured for operational state, including shared account cooldowns and temporary transaction-header queues. Direct-key counter paths also use Redis; RapidAPI customer subscription metering is separate. The Redis service's own command allowance was rechecked and still reports **allowance_exhausted**. Turning off response caching does not eliminate these internal operations or resolve that capacity issue. No Redis plan, quota, credentials or security settings were changed.

Explicit batch pagination/resume state remains necessary to continue a customer-requested collection. Identical requests that overlap may share the same ongoing upstream request; completed responses are not stored for later reuse. X's own internal data freshness is outside this cache policy. More fresh fetches can increase upstream demand; this is not a throughput benchmark or a latency-improvement claim.

API and worker image: 6290997c81d87ef08741b397797e2a00bb114f0ea884f4813b69848df44b464c. Configuration and source backups remain on the server for rollback. The temporary staging container is removed after verification.

| Request | Status | Response-cache state | no-store | Upstream calls | Billing units |
| --- | --- | --- | --- | --- | --- |
| /user/info (profile_first) | 200 | bypass | true | - | - |
| /user/info (profile_repeat) | 200 | bypass | true | - | - |
| /user/timeline (timeline) | 200 | bypass | true | - | - |
| /user/followers-ids (follower_ids) | 200 | bypass | true | - | - |
| /tweet/info (post_first) | 200 | bypass | true | - | - |
| /tweet/info (post_repeat) | 200 | bypass | true | - | - |
| /user/media (reported_media) | 200 | bypass | true | - | - |
| /list/search (list_search) | 200 | bypass | true | - | - |
| /media/download (media_redirect) | 302 | redirect | true | - | - |
| /batch/users-by-ids (batch_profiles_first) | 200 | bypass | true | 2 | 2 |
| /batch/users-by-ids (batch_profiles_repeat) | 200 | bypass | true | 2 | 2 |
