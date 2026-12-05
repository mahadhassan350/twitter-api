# Production endpoint latency audit — 2026-10-24

All 55 published GET endpoints were called twice through the production HTTPS origin using the public OpenAPI examples. Calls were made from inside the production API container, so times include the live application and Nginx but exclude the RapidAPI gateway and customer networks. A two-call sample describes this check, not a stable p95 or service-level guarantee. No endpoint response content or credentials are stored here.

| Endpoint | First (ms) | Second (ms) | HTTP | Cache first / second |
|---|---:|---:|---|---|
| `/community/about` | 362 | 12 | 200/200 | miss / hit |
| `/community/details` | 11 | 11 | 200/200 | hit / hit |
| `/community/explore` | 671 | 11 | 200/200 | miss / hit |
| `/community/popular` | 13 | 11 | 200/200 | hit / hit |
| `/community/posts` | 815 | 13 | 200/200 | miss / hit |
| `/community/search` | 794 | 13 | 200/200 | miss / hit |
| `/community/timeline` | 14 | 11 | 200/200 | hit / hit |
| `/community/tweets` | 24 | 11 | 200/200 | hit / hit |
| `/explore/autocomplete` | 207 | 203 | 200/200 | bypass / bypass |
| `/explore/page` | 704 | 10 | 200/200 | miss / hit |
| `/explore/search-twitter` | 1662 | 828 | 200/200 | bypass / bypass |
| `/explore/search-twitter-v2` | 711 | 752 | 200/200 | bypass / bypass |
| `/explore/search-twitter-v3` | 295 | 310 | 200/200 | bypass / bypass |
| `/jobs/details` | 207 | 11 | 200/200 | miss / hit |
| `/jobs/locations` | 533 | 11 | 200/200 | miss / hit |
| `/jobs/search` | 320 | 11 | 200/200 | miss / hit |
| `/list/details` | 243 | 11 | 200/200 | miss / hit |
| `/list/followers` | 368 | 10 | 200/200 | miss / hit |
| `/list/members` | 362 | 11 | 200/200 | miss / hit |
| `/list/search` | 609 | 12 | 200/200 | miss / hit |
| `/list/timeline` | 905 | 15 | 200/200 | miss / hit |
| `/live/capabilities` | 12 | 11 | 200/200 | — / — |
| `/media/download` | 12 | 11 | 302/302 | — / — |
| `/post/comments` | 15 | 11 | 200/200 | hit / hit |
| `/post/comments-v2` | 16 | 13 | 200/200 | hit / hit |
| `/post/details-v2` | 11 | 11 | 200/200 | hit / hit |
| `/post/quotes` | 1018 | 12 | 200/200 | miss / hit |
| `/post/retweets` | 13 | 11 | 200/200 | hit / hit |
| `/posts/details-by-ids` | 293 | 10 | 200/200 | miss / hit |
| `/posts/details-by-ids-v2` | 12 | 10 | 200/200 | hit / hit |
| `/posts/media` | 12 | 12 | 200/200 | hit / hit |
| `/search` | 836 | 896 | 200/200 | bypass / bypass |
| `/timeline/home` | 1048 | 14 | 200/200 | miss / hit |
| `/trends` | 911 | 12 | 200/200 | miss / hit |
| `/trends/by-location` | 624 | 10 | 200/200 | miss / hit |
| `/trends/locations` | 184 | 12 | 200/200 | miss / hit |
| `/tweet/info` | 1429 | 11 | 200/200 | miss / hit |
| `/tweet/media` | 1220 | 10 | 200/200 | miss / hit |
| `/tweet/retweets` | 348 | 10 | 200/200 | miss / hit |
| `/tweet/thread` | 1050 | 11 | 200/200 | miss / hit |
| `/user/about` | 12 | 10 | 200/200 | hit / hit |
| `/user/by-username` | 12 | 10 | 200/200 | hit / hit |
| `/user/followers` | 491 | 14 | 200/200 | miss / hit |
| `/user/followers-ids` | 166 | 523 | 200/200 | hit / miss |
| `/user/following` | 478 | 11 | 200/200 | miss / hit |
| `/user/following-ids` | 790 | 12 | 200/200 | miss / hit |
| `/user/followings` | 13 | 11 | 200/200 | hit / hit |
| `/user/highlights` | 589 | 528 | 200/200 | miss / miss |
| `/user/info` | 388 | 11 | 200/200 | miss / hit |
| `/user/media` | 376 | 11 | 200/200 | miss / hit |
| `/user/replies` | 735 | 11 | 200/200 | miss / hit |
| `/user/replies-v2` | 16 | 663 | 200/200 | hit / miss |
| `/user/timeline` | 767 | 11 | 200/200 | miss / hit |
| `/user/tweets` | 16 | 786 | 200/200 | hit / miss |
| `/user/verified-followers` | 339 | 13 | 200/200 | miss / hit |

All 55 returned HTTP 200 or a valid 302 media redirect on both passes. The five search routes were not cached. Other endpoints often reused existing cached data on the second call; route aliases can share a cache entry, and some cache entries expired between calls.

## Compression and latency

The paired A/B test used 15 gzip/identity pairs per route against the same warm production origin. Decoded JSON content was already verified byte-identical in the deployment audit. These measurements do not prove a remote customer latency change.

| Endpoint | Identity bytes | Gzip bytes | Transfer reduction | Identity median (ms) | Gzip median (ms) |
|---|---:|---:|---:|---:|---:|
| `/plans` | 1490 | 338 | 77% | 3.7 | 3.5 |
| `/user/tweets` | 64900 | 15089 | 77% | 11.6 | 12.8 |
| `/list/timeline` | 233788 | 47060 | 80% | 14.3 | 18.3 |

The gzip change improves transfer size, not the measured same-host latency. A later signed-in Playground check sampled the RapidAPI gateway; see below. It was not a controlled pre/post gzip comparison.

## Bottleneck

Production search-phase telemetry (rolling samples since the API process started on 2026-10-16) shows account wait about 7 ms average, transaction-header generation 32 ms average, upstream X HTTP 740 ms average, and normalization 2 ms average. Search 404 recovery sometimes adds an X operation refresh of about 396 ms. These are different sample windows and should not be summed into an exact request time. Production CPU and memory were not saturated during this audit (API CPU 0%, memory 117.7 MiB).

The historical metrics include earlier internal probes and load tests; they are not a customer-only failure rate. A later snapshot showed 11,262 search HTTP 200 responses, 897 HTTP 404 no results, 255 HTTP 503 account unavailable, 6 HTTP 503 upstream rate limited, 14 HTTP 502 upstream operation not found, and 2 HTTP 502 inconclusive since process start. Current account check: 16 loaded, no global or SearchTimeline cooldown, no accounts with a current failure count.

## Next performance work

1. Collect sustained customer-side latency through the RapidAPI gateway from representative geographies. The Playground samples below are useful spot checks, not a distribution or an SLA.
2. For search, record upstream status and retry count per request in bounded aggregate metrics. Investigate the 404 operation refresh and account-unavailable events during a fresh traffic window before changing retries or account selection.
3. Keep successful search fresh. For non-search endpoints, the existing cache already reduces many repeated requests from hundreds of milliseconds to roughly 10–15 ms at the origin. A shorter response or search cache would change the product behavior and has not been applied.
4. If upstream X HTTP remains dominant, investigate network location/route and X-side response time. Compression tuning or local JSON code changes can only affect a small fraction of those calls.

No application behavior or production configuration was changed during this latency audit.

## Fresh external checks, later on 2026-10-24

Two existing RapidAPI Test suites were manually rerun from N. Virginia against the production HTTPS origin. Suite A covered 27 published endpoints and passed 54/54 steps in 25,620 ms. Suite B covered the other 28 and passed, taking 32,206 ms. All 54 ordinary requests returned HTTP 200 with their checks passing. `/media/download` returned the *expected* HTTP 404 for the suite's deliberately invalid media index; the earlier valid-index origin audit returned the expected HTTP 302 redirect. These are origin checks from a remote region, **not** RapidAPI gateway calls.

One earlier execution of each suite had a combined per-request median of 791 ms and p90 of 1,609 ms. The fresh executions had a median of 936 ms and p90 of 1,719 ms. This is a 55-route spot comparison at different times, with varying upstream and cache state; it does **not** establish a regression or an improvement caused by the gzip deployment. No latency improvement is proven today.

| Endpoint | Fresh N. Virginia origin (ms) | HTTP |
|---|---:|---:|
| `/community/about` | 593 | 200 |
| `/community/details` | 480 | 200 |
| `/community/explore` | 682 | 200 |
| `/community/popular` | 354 | 200 |
| `/community/posts` | 1958 | 200 |
| `/community/search` | 1383 | 200 |
| `/community/timeline` | 1085 | 200 |
| `/community/tweets` | 709 | 200 |
| `/explore/autocomplete` | 726 | 200 |
| `/explore/page` | 1049 | 200 |
| `/explore/search-twitter` | 1518 | 200 |
| `/explore/search-twitter-v2` | 1222 | 200 |
| `/explore/search-twitter-v3` | 770 | 200 |
| `/jobs/details` | 511 | 200 |
| `/jobs/locations` | 2518 | 200 |
| `/jobs/search` | 768 | 200 |
| `/list/details` | 1149 | 200 |
| `/list/followers` | 1289 | 200 |
| `/list/members` | 2014 | 200 |
| `/list/search` | 1103 | 200 |
| `/list/timeline` | 2384 | 200 |
| `/live/capabilities` | 340 | 200 |
| `/media/download` | 1530 | 404 (expected invalid-index case) |
| `/post/comments` | 574 | 200 |
| `/post/comments-v2` | 776 | 200 |
| `/post/details-v2` | 1483 | 200 |
| `/post/quotes` | 1373 | 200 |
| `/post/retweets` | 411 | 200 |
| `/posts/details-by-ids` | 611 | 200 |
| `/posts/details-by-ids-v2` | 479 | 200 |
| `/posts/media` | 317 | 200 |
| `/search` | 958 | 200 |
| `/timeline/home` | 1721 | 200 |
| `/trends` | 963 | 200 |
| `/trends/by-location` | 971 | 200 |
| `/trends/locations` | 597 | 200 |
| `/tweet/info` | 1719 | 200 |
| `/tweet/media` | 1419 | 200 |
| `/tweet/retweets` | 881 | 200 |
| `/tweet/thread` | 1972 | 200 |
| `/user/about` | 434 | 200 |
| `/user/by-username` | 479 | 200 |
| `/user/followers` | 936 | 200 |
| `/user/followers-ids` | 619 | 200 |
| `/user/following` | 1204 | 200 |
| `/user/following-ids` | 917 | 200 |
| `/user/followings` | 745 | 200 |
| `/user/highlights` | 1106 | 200 |
| `/user/info` | 552 | 200 |
| `/user/media` | 1010 | 200 |
| `/user/replies` | 1178 | 200 |
| `/user/replies-v2` | 757 | 200 |
| `/user/timeline` | 1212 | 200 |
| `/user/tweets` | 546 | 200 |
| `/user/verified-followers` | 695 | 200 |

Signed-in RapidAPI Playground gateway spot checks: `/search` returned verified X GraphQL data with 16 results in 1,756 ms and another query returned 20 results in 1,445 ms; `/explore/search-twitter-v3` returned 20 results in 520 ms; `/list/timeline` returned 184 items in 1,379 ms; `/user/tweets` returned 46 items in 1,000 ms. Search reported `cache: bypass`. The Playground's measured location and the exact parameters differ from the Test suites, so those numbers cannot be subtracted to calculate a gateway-only penalty. An initial `/user/tweets` Playground attempt returned HTTP 400 while its required parameter was still loading; rerunning with `user_id` populated returned HTTP 200, so it is not counted as a service failure.

Current-day Nginx access logs showed 30 search-route HTTP 200 responses, one HTTP 400, and no search 502/503/404 at the snapshot time. The preceding day's log showed 13 search 200s and two 502s; the concentrated 503s were in older October 16–17 logs. The same rolling metrics snapshot showed no new search-operation refresh count during today's checks. Historical error counters do not distinguish all owner/internal probes from customers. This evidence does not support a current account-pool exhaustion or retry storm. The dominant measured search phase remains the X upstream HTTP request (~740 ms average in a historical sample); local account wait (~7 ms) and normalization (~2 ms) are much smaller.

No speculative production retry, account-selection, cache, or response-content change was made. The current 16-account pool was healthy at inspection. A safe next optimization requires per-request origin/gateway timing and upstream status/retry counts over a representative traffic window, then targeting a reproducible bottleneck.
