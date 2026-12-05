# Endpoint repairs and production verification — 29 October 2026 (Istanbul)

> Follow-up correction: the 58-route pass covers sampled positive fixtures. It did not verify successful follower retrieval for Andrew’s original user_id 987654321. The assurance that his specific case was solved overstated that evidence. See [the exact-request follow-up](andrew-unavailable-fix-2026-10-29.md).

**Deployed. All 58 public read operations passed the final authenticated RapidAPI gateway audit.** The 59th operation, customer follow/unfollow, still requires customer OAuth authorization for its own end-to-end test. Separately, an explicitly authorized live follow/unfollow test between two owned upstream accounts succeeded and restored the original relationship.

Final gateway audit completed at 2026-10-28T22:38:16.782Z (29/10/2026, 01:38:16 Istanbul). It made 109 actual HTTP calls, including 58 positive read samples and 51 malformed/missing-input checks. Empty or malformed result collections were never counted as data passes. The media endpoint is an approved HTTPS CDN redirect; capabilities is a catalog, not an upstream data request.

## Repairs

- Multi-post lookup: the selected X fallback was a singular post operation. It now performs a bounded serial lookup for each requested ID, preserves request order, filters nested quoted posts, validates the complete requested set, and fails rather than returning a partial or unrelated successful response. Input accepts 1–100 distinct numeric post IDs.
- User records: recursive parsing was admitting nested metadata and opaque global IDs as user profiles. Public user collections now require numeric account IDs and an actual username. Valid posts and real profiles remain intact.
- Community search: replaced the unrelated community Explore operation with the real `CommunitiesSearchQuery`, dynamically discovered from X’s current community bundle. The actual result slice is validated; genuine no-match results produce HTTP 404 and undecodable responses fail. Search bypasses result caching.
- Community Explore/Popular: empty recommendation shells no longer become HTTP 200 results or usable cached/stale responses. The existing bounded attempt limit retries these empty shells once; if X still provides no verifiable recommendations, the request fails with an explicit upstream error.
- Explore: typed X trend entries are preserved when the upstream page contains trends instead of posts. No artificial trends or substitute posts are generated.
- Job locations: replaced a job-listing search that merely derived places from job results with X’s actual `LocationSelectorQuery`. Responses validate `location_type_ahead` and return real place IDs and display names. Genuine no-match results return HTTP 404. Old derived-location cache entries are bypassed by a versioned key.
- Published the corrected place-query guidance, default London example, and an actual captured 25-place response to the RapidAPI endpoint. Local specification/capture files were updated as well.

## Deployment and checks

Production image: sha256:4343ddb0f65fb0161c1326322e0fd41c2836bf85384505ac6559ebb1141a31dd. The prior image/source backup remains available for rollback. The main server, other route files, and all batch implementation files passed protected-file hash comparisons. The community search route and shared provider/normalizer/cache-validation services were intentionally updated. Worker configuration, pricing, subscription quotas, account access, and customer authorization rules were unchanged. Production health was healthy and readiness HTTP 200 after the audit. Temporary staging was removed.

- All 151 regression tests passed, including missing-ID detection, unrelated nested-post exclusion, incomplete user filtering, genuine empty results, typed trends, and current lazy-bundle query discovery.
- Final staging original-read pass: all 55 routes passed after matching the production search-header configuration. An earlier staging container lacked three Compose-provided search settings; those staging-only search failures were not attributed to production or silently ignored.
- Live batch staging checks passed for followers, 100 full profiles and 100 relationships. Gateway checks additionally verified a full 5,000-ID collection on a separate public account in 108.183 seconds with 108 reported upstream requests/billing units, and a smaller exhausted list with 2,547 unique IDs. The final release repeated all three batch reads through RapidAPI.
- Original gateway failures remain in the earlier logs. The first broad pass found the intermittent empty recommendation responses; the next confirmation found the wrong job-location source. Targeted repairs and live checks followed, then the entire final gateway audit was repeated on the final image. No failed sample was relabeled as a pass.

## Owned-account follow/unfollow verification

Used only accounts already present in the upstream store, verified the actor from authenticated X page state, and selected a distinct owned public account that was initially unfollowed. X returned HTTP 200 for follow; a separate relationship lookup confirmed following=true. X returned HTTP 200 for unfollow; another lookup confirmed following=false and restoration of the original state. Earlier identity-probe attempts using retired REST identity URLs returned 404 before any write; the successful run used authenticated page identity instead.

**This is not an end-to-end verification of `/account/follow-action` with customer OAuth.** That public route uses a customer OAuth token against the official X API. No customer token is configured for this test. Shared upstream sessions were used only for the authorized verification and were not granted to customers or substituted into public customer actions.

## Final gateway operation evidence

| Method | Route | Result | Records | Gateway duration |
| --- | --- | --- | ---: | ---: |
| GET | /user/info | 200 / data_verified | 1 | 1665 ms |
| GET | /user/by-username | 200 / data_verified | 1 | 137 ms |
| GET | /user/about | 200 / data_verified | 1 | 147 ms |
| GET | /user/timeline | 200 / data_verified | 44 | 988 ms |
| GET | /user/tweets | 200 / data_verified | 44 | 163 ms |
| GET | /user/followers | 200 / data_verified | 70 | 694 ms |
| GET | /user/verified-followers | 200 / data_verified | 20 | 802 ms |
| GET | /user/followers-ids | 200 / data_verified | 20 | 325 ms |
| GET | /user/following | 200 / data_verified | 70 | 822 ms |
| GET | /user/followings | 200 / data_verified | 70 | 361 ms |
| GET | /user/following-ids | 200 / data_verified | 20 | 921 ms |
| GET | /user/replies | 200 / data_verified | 41 | 3615 ms |
| GET | /user/replies-v2 | 200 / data_verified | 41 | 115 ms |
| GET | /user/media | 200 / data_verified | 3 | 522 ms |
| GET | /user/highlights | 200 / data_verified | 25 | 922 ms |
| GET | /tweet/info | 200 / data_verified | 1 | 1423 ms |
| GET | /post/details-v2 | 200 / data_verified | 1 | 216 ms |
| GET | /posts/details-by-ids | 200 / data_verified | 2 | 821 ms |
| GET | /posts/details-by-ids-v2 | 200 / data_verified | 2 | 187 ms |
| GET | /tweet/thread | 200 / data_verified | 1 | 1439 ms |
| GET | /post/comments | 200 / data_verified | 1 | 145 ms |
| GET | /post/comments-v2 | 200 / data_verified | 1 | 114 ms |
| GET | /post/quotes | 200 / data_verified | 23 | 1321 ms |
| GET | /tweet/retweets | 200 / data_verified | 20 | 526 ms |
| GET | /post/retweets | 200 / data_verified | 20 | 434 ms |
| GET | /tweet/media | 200 / data_verified | 1 | 1411 ms |
| GET | /posts/media | 200 / data_verified | 1 | 347 ms |
| GET | /media/download | 302 / redirect_verified | redirect | 307 ms |
| GET | /search | 200 / data_verified | 20 | 1294 ms |
| GET | /explore/search-twitter | 200 / data_verified | 20 | 1352 ms |
| GET | /explore/search-twitter-v2 | 200 / data_verified | 20 | 1487 ms |
| GET | /explore/search-twitter-v3 | 200 / data_verified | 20 | 1284 ms |
| GET | /explore/autocomplete | 200 / data_verified | 9 | 481 ms |
| GET | /trends | 200 / data_verified | 9 | 924 ms |
| GET | /trends/by-location | 200 / data_verified | 9 | 849 ms |
| GET | /trends/locations | 200 / data_verified | 471 | 408 ms |
| GET | /community/explore | 200 / data_verified | 3 | 887 ms |
| GET | /community/popular | 200 / data_verified | 3 | 165 ms |
| GET | /community/posts | 200 / data_verified | 49 | 1029 ms |
| GET | /community/timeline | 200 / data_verified | 49 | 496 ms |
| GET | /community/tweets | 200 / data_verified | 49 | 145 ms |
| GET | /community/search | 200 / data_verified | 10 | 2189 ms |
| GET | /community/about | 200 / data_verified | 1 | 711 ms |
| GET | /community/details | 200 / data_verified | 1 | 151 ms |
| GET | /list/search | 200 / data_verified | 16 | 1074 ms |
| GET | /list/details | 200 / data_verified | 1 | 602 ms |
| GET | /list/timeline | 200 / data_verified | 206 | 3356 ms |
| GET | /list/members | 200 / data_verified | 20 | 577 ms |
| GET | /list/followers | 200 / data_verified | 18 | 515 ms |
| GET | /explore/page | 200 / data_verified | 27 | 827 ms |
| GET | /timeline/home | 200 / data_verified | 102 | 1481 ms |
| GET | /jobs/locations | 200 / data_verified | 25 | 183 ms |
| GET | /jobs/search | 200 / data_verified | 22 | 505 ms |
| GET | /jobs/details | 200 / data_verified | 1 | 453 ms |
| GET | /live/capabilities | 200 / catalog_verified | 41 | 214 ms |
| POST | /batch/follow-ids | 200 / data_verified | 2547 | 52562 ms |
| POST | /batch/users-by-ids | 200 / data_verified | 100 | 2139 ms |
| POST | /batch/relationships | 200 / data_verified | 100 | 6597 ms |
| POST | /account/follow-action | Missing-input guard passed; customer OAuth action unverified | — | — |

## Limits

These are sampled correctness checks, not a guarantee of every future query or upstream availability, a sustained-load capacity benchmark, or a controlled latency comparison. Normal cache hits are labeled in the evidence. The checks verify response structure, identity, requested-set completeness, uniqueness, explicit flags, and expected content; they do not independently establish external truth for every upstream field.

A deliberately missing requested post failed with HTTP 502 instead of returning an unrelated partial HTTP 200. RapidAPI did not expose the origin’s structured error fields in that particular 502 sample; detailed 5xx forwarding is not claimed verified. A genuine no-match community query returned HTTP 404 with the explicit `no_community_search_results` message. Header/body batch billing values agree in these checks; proportional monthly deduction across interrupted/resumed calls was not changed or re-established by this repair.

No authentication material, upstream account identities, customer searches, opaque pagination cursors, or returned personal records are included in the audit logs. The example file contains only public place names and their X location IDs. No new recurring monitor was created or modified in this task.

The reusable semantic audit emits `all_endpoints_verified: false` and exits with code 2 while the customer action remains unverified. A completed run therefore cannot be mistaken for a claim that all 59 production operations have full end-to-end proof.

![RapidAPI returned HTTP 200 with 25 actual place matches](location-playground-result-2026-10-29.png)
