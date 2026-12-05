# Endpoint Refresh Classification

Measured on 2026-06-11 with application caching bypassed.

## Fresh metadata required per uncached request

These routes currently resolve to `SearchTimeline`. Reusing the same stored
`x-client-transaction-id` produced an initial success followed by consistent
upstream HTTP 404 responses.

- `/search`
- `/explore/search-twitter`
- `/explore/search-twitter-v2`
- `/explore/search-twitter-v3`
- `/post/quotes`

Only these routes should use the browser-backed transaction-header queue.
`/post/quotes` can move to the reusable category if a working dedicated
`QuoteTweets` operation is discovered instead of the `SearchTimeline` fallback.

## Reusable operation metadata and account session

These routes do not need browser metadata generation for each request. They
worked with fresh metadata capture disabled and with stored operation headers
replayed repeatedly.

### Users

- `/user/info`
- `/user/by-username`
- `/user/about`
- `/user/timeline`
- `/user/tweets`
- `/user/replies`
- `/user/replies-v2`
- `/user/media`
- `/user/followers`
- `/user/verified-followers`
- `/user/followers-ids`
- `/user/following`
- `/user/followings`
- `/user/following-ids`
- `/user/highlights`

### Posts

- `/tweet/info`
- `/post/details-v2`
- `/tweet/thread`
- `/post/comments`
- `/post/comments-v2`
- `/post/retweets`
- `/tweet/retweets`
- `/tweet/media`
- `/posts/details-by-ids`
- `/posts/details-by-ids-v2`

### Explore and timelines

- `/explore/autocomplete`
- `/explore/page`
- `/trends`
- `/trends/by-location`
- `/trends/locations`
- `/timeline/home`
- `/timeline/pinned`
- `/timeline/generic`

### Lists

- `/list/search`
- `/list/details`
- `/list/timeline`
- `/list/members`
- `/list/followers`

### Communities

- `/community/explore`
- `/community/popular`
- `/community/search`
- `/community/posts`
- `/community/timeline`
- `/community/tweets`
- `/community/members`
- `/community/members-v2`
- `/community/moderators`
- `/community/about`
- `/community/details`

### Other

- `/spaces/info`
- `/spaces/live-video-status`
- `/live-video/status`
- `/organization/affiliates`
- `/jobs/locations`
- `/jobs/search`
- `/jobs/details`

Some stored non-search operation templates were 42 days old and still worked.
This demonstrates that their operation metadata is reusable. The current
account cookies were newer, so cookie lifetime must be monitored separately.

## Currently unavailable

These routes have no usable discovered operation:

- `/users/by-ids`
- `/community/topics`

## Fixture or request-shape failures

The following routes returned HTTP 404 during some probes, but their failures
were not caused by transaction-header reuse:

- `/user/followers`
- `/user/followers-ids`
- `/user/replies`
- `/user/replies-v2`
- `/explore/autocomplete`
- `/spaces/live-video-status`
- `/live-video/status`

They need updated fixture IDs or request-variable investigation.

## Session refresh policy

- Do not refresh every account every ten minutes.
- Validate accounts using a low-cost reusable endpoint every 6-24 hours.
- Refresh a browser profile only after `401`, `403`, missing cookies, or a
  failed validation.
- Keep per-request browser metadata generation restricted to `SearchTimeline`.
- Treat `429` as an account cooldown, not a signal to refresh cookies.

Raw probe reports are stored under `tmp/endpoint-classification/`.
