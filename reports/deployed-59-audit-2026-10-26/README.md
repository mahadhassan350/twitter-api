# Deployed RapidAPI audit — 26 October 2026 (Istanbul)

Target: https://twitter-x-api8.p.rapidapi.com. Every HTTP test used the public RapidAPI gateway, not a local server or direct-origin substitute. Main audit results were saved at 2026-10-25T23:26:27.521Z; bounded follow-up checks were completed before this report was generated.

## Result

- All 58 read operations returned their expected data or response in this controlled audit: 57 on the initial pass and one after retry.
- `/list/timeline` initially returned HTTP 404 (`bad_request`). It subsequently returned real posts with a fresh list and with the original list. This is an observed intermittent failure, not evidence of a permanently invalid example or a route-wide outage. Its precise cause was not established.
- `/account/follow-action` returned HTTP 409 (`x_account_not_connected`). The authorization guard passed; real follow/unfollow functionality remains unverified and unavailable to an unconnected customer. No X follow/unfollow action was performed. Production customer authorization configuration was independently confirmed absent before the guard check.
- 63 actual gateway requests, including bounded retests and the authorization guard. No production code, settings, listing, or accounts changed.

## Search

All five search routes returned nonempty result collections. Each reported `meta.cache: bypass` and `Cache-Control: no-store, max-age=0`.

| Route | Results | Gateway latency |
| --- | ---: | ---: |
| /search | 19 | 1042 ms |
| /explore/search-twitter | 20 | 1153 ms |
| /explore/search-twitter-v2 | 20 | 900 ms |
| /explore/search-twitter-v3 | 20 | 623 ms |
| /explore/autocomplete | 8 | 480 ms |

## Batch evidence

- Followers: 5,000 distinct numeric IDs, exact count validated, HTTP 200, 47.737 seconds, 104 upstream requests and 104 billing units.
- Following variant: 100 distinct numeric IDs, HTTP 200, 0.866 seconds, 2 upstream requests / billing units.
- Profiles: 100 requested IDs matched 100 full returned profiles with numeric follower/following counts, HTTP 200, 0.220 seconds. These profiles had just been populated by the ID collection: 0 additional upstream requests, 1 billing unit. This is a warm-cache measurement, not cold-lookup performance.
- Separate uncached profile lookup: 2 requested/returned full profiles, HTTP 200, 0.534 seconds, cache miss, 2 upstream requests / billing units.
- Relationships: 100 targets returned 100 explicitly verified following/followed-by boolean results, HTTP 200, 6.387 seconds, 100 upstream requests / billing units.

## All 59 operations

Statuses are shown in test order. Latency is the last sample for that operation, including any supplementary variant; it is not a sustained-load percentile.

| Method | Route | Outcome | HTTP samples | Last latency |
| --- | --- | --- | --- | ---: |
| GET | /user/info | Passed | 200 | 725 ms |
| GET | /user/by-username | Passed | 200 | 129 ms |
| GET | /user/about | Passed | 200 | 161 ms |
| GET | /user/timeline | Passed | 200 | 945 ms |
| GET | /user/tweets | Passed | 200 | 147 ms |
| GET | /user/followers | Passed | 200 | 627 ms |
| GET | /user/verified-followers | Passed | 200 | 504 ms |
| GET | /user/followers-ids | Passed | 200 | 281 ms |
| GET | /user/following | Passed | 200 | 616 ms |
| GET | /user/followings | Passed | 200 | 147 ms |
| GET | /user/following-ids | Passed | 200 | 627 ms |
| GET | /user/replies | Passed | 200 | 1416 ms |
| GET | /user/replies-v2 | Passed | 200 | 135 ms |
| GET | /user/media | Passed | 200 | 492 ms |
| GET | /user/highlights | Passed | 200 | 658 ms |
| GET | /tweet/info | Passed | 200 | 1467 ms |
| GET | /post/details-v2 | Passed | 200 | 109 ms |
| GET | /posts/details-by-ids | Passed | 200 | 379 ms |
| GET | /posts/details-by-ids-v2 | Passed | 200 | 121 ms |
| GET | /tweet/thread | Passed | 200 | 1233 ms |
| GET | /post/comments | Passed | 200 | 200 ms |
| GET | /post/comments-v2 | Passed | 200 | 205 ms |
| GET | /post/quotes | Passed | 200 | 1940 ms |
| GET | /tweet/retweets | Passed | 200 | 724 ms |
| GET | /post/retweets | Passed | 200 | 201 ms |
| GET | /tweet/media | Passed | 200 | 1273 ms |
| GET | /posts/media | Passed | 200 | 103 ms |
| GET | /media/download | Passed | 302 | 141 ms |
| GET | /search | Passed | 200 | 1042 ms |
| GET | /explore/search-twitter | Passed | 200 | 1153 ms |
| GET | /explore/search-twitter-v2 | Passed | 200 | 900 ms |
| GET | /explore/search-twitter-v3 | Passed | 200 | 623 ms |
| GET | /explore/autocomplete | Passed | 200 | 480 ms |
| GET | /trends | Passed | 200 | 859 ms |
| GET | /trends/by-location | Passed | 200 | 886 ms |
| GET | /trends/locations | Passed | 200 | 313 ms |
| GET | /community/explore | Passed | 200 | 1529 ms |
| GET | /community/popular | Passed | 200 | 293 ms |
| GET | /community/posts | Passed | 200 | 1031 ms |
| GET | /community/timeline | Passed | 200 | 231 ms |
| GET | /community/tweets | Passed | 200 | 175 ms |
| GET | /community/search | Passed | 200 | 905 ms |
| GET | /community/about | Passed | 200 | 362 ms |
| GET | /community/details | Passed | 200 | 168 ms |
| GET | /list/search | Passed | 200 | 926 ms |
| GET | /list/details | Passed | 200 | 604 ms |
| GET | /list/timeline | Passed; intermittent failure observed | 404 → 200 → 200 | 2262 ms |
| GET | /list/members | Passed | 200 | 636 ms |
| GET | /list/followers | Passed | 200 | 620 ms |
| GET | /explore/page | Passed | 200 | 880 ms |
| GET | /timeline/home | Passed | 200 | 2288 ms |
| GET | /jobs/locations | Passed | 200 | 773 ms |
| GET | /jobs/search | Passed | 200 | 528 ms |
| GET | /jobs/details | Passed | 200 | 315 ms |
| GET | /live/capabilities | Passed | 200 | 205 ms |
| POST | /batch/follow-ids | Passed | 200 → 200 | 866 ms |
| POST | /batch/users-by-ids | Passed | 200 → 200 | 534 ms |
| POST | /batch/relationships | Passed | 200 | 6387 ms |
| POST | /account/follow-action | Blocked: X account not connected | 409 | 546 ms |

## Limits of this conclusion

This verifies sampled behavior at the time of testing, not every input, continuous availability, sustained load, or a latency improvement. The normal deployed cache behavior was preserved: 16 original GET responses were cache hits; fresh search results bypassed caching. One route is a capability catalog and the media download route was verified as an HTTPS redirect to video.twimg.com; the media file was not downloaded. Returned objects were checked by expected collection/identity shape, and batch results received stricter count/identity/boolean checks. No test can independently prove the external truth of every upstream record.

No credentials, customer identities, search queries, returned IDs, message content, raw response bodies, or customer-specific cursors are included in these audit files. The reusable audit requires the existing application key supplied only through the process environment. It deliberately blocks actual follow/unfollow execution.
