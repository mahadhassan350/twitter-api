# Getdomino release verification — 11 November 2026

Production release: `getdomino-20261111`. The runtime changes are deployed; RapidAPI OpenAPI import succeeded on retry. The public Search playground shows `product` and `cursor`, and the community membership endpoint is listed.

## Verified through the customer RapidAPI gateway

- `/tweet/info`: HTTP 200, exact reported tweet has 298 characters and ends `to create Starlink.`.
- `/post/details-v2`, `/posts/details-by-ids-v2`, `/tweet/thread`: HTTP 200; matching tweet text is complete in each response.
- `/search?product=Latest`: HTTP 200, 20 results with populated author descriptions. Following `meta.next_cursor` returned 20 further distinct items.
- `/batch/users-by-ids`: HTTP 200, numeric favourites count. Listed count remains unavailable from the tested source.
- `/community/member`: HTTP 200 with `member: true` for a known community creator and `member: false` for the separately tested nonmember. Positive roster verification was also performed in staging before deployment. An incomplete roster scan returns HTTP 202, `member: null`, and a continuation cursor; it does not pretend a negative result.

Evidence: `getdomino-gateway-verification.json`, `getdomino-gateway-continuation.json`, `getdomino-search-docs.png`.

## Implementation and checks

The normalizer now reads split-profile bio and action-count fields. Batch profile normalization preserves listed and favourites counts when actually present. Community membership uses explicit relationship results or a verified paginated roster. The operation-refresh dependency was included in the production release. The existing test suite passed 195 tests before deployment.

OpenAPI changes document cursor parameters for search, user tweets/replies, comments, threads and following IDs; Search documents Latest and the default Top. Community membership includes the HTTP 202 continuation contract. Existing endpoint examples and origin settings were preserved.

## Remaining external dependency

The tested source does not expose listed counts, and its legacy bulk-ID operation rejects requests (HTTP 404/code 34). No official read token is configured. No zero count was invented, and no one-unit/5,000-ID claim or billing change was made. The user confirmed an additional provider exists; its name or documentation is still required to implement and verify these two capabilities.

These are bounded functional checks, not a guarantee of every account, every query, continuous availability, or load capacity. The browser playground's Run action encountered a browser fetch failure; the authenticated direct RapidAPI gateway tests above succeeded independently.
