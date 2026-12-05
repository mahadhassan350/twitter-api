# Endpoint Inventory

All customer-facing data endpoints are `GET` endpoints for third-party/public target data unless marked as account endpoints. The upstream X accounts are our access pool; customers pass target identifiers such as `username`, `user_id`, `tweet_id`, `list_id`, and `community_id`.

Status meanings:

- `Live`: route exists and maps to a currently supported upstream operation or an alias of one.
- `Live`: route is wired into the API pipeline. With `UPSTREAM_PROVIDER=x_graphql`, the matching X operation must still be present in the operation store or discovery captures; otherwise the route returns `501 endpoint_unavailable`.

## Account

| Status | Method | Path | Purpose |
| --- | --- | --- | --- |
| Live | GET | `/usage/me` | Customer usage/quota |
| Live | GET | `/plans` | Available plans |
| Live | GET | `/capabilities` | Current operation capabilities |

## Users

| Status | Method | Path | Params |
| --- | --- | --- | --- |
| Live | GET | `/user/by-username` | `username` |
| Live | GET | `/users/by-ids` | `user_ids` |
| Live | GET | `/user/replies` | `user_id`, `count` |
| Live | GET | `/user/replies-v2` | `user_id`, `count` |
| Live | GET | `/user/media` | `user_id`, `count` |
| Live | GET | `/user/tweets` | `user_id`, `count` |
| Live | GET | `/user/followings` | `user_id`, `count` |
| Live | GET | `/user/following-ids` | `user_id` |
| Live | GET | `/user/followers` | `user_id`, `count` |
| Live | GET | `/user/verified-followers` | `user_id`, `count` |
| Live | GET | `/user/followers-ids` | `user_id` |
| Live | GET | `/user/highlights` | `user_id` |
| Live | GET | `/user/about` | `username` |

Existing compatibility paths:

```text
GET /user/info
GET /user/timeline
GET /user/following
```

## Posts

| Status | Method | Path | Params |
| --- | --- | --- | --- |
| Live | GET | `/post/comments` | `tweet_id` |
| Live | GET | `/post/comments-v2` | `tweet_id` |
| Live | GET | `/post/quotes` | `tweet_id` |
| Live | GET | `/post/retweets` | `tweet_id`, `count` |
| Live | GET | `/post/details-v2` | `tweet_id` |
| Live | GET | `/posts/details-by-ids` | `tweet_ids` |
| Live | GET | `/posts/details-by-ids-v2` | `tweet_ids` |

Existing compatibility paths:

```text
GET /tweet/info
GET /tweet/thread
GET /tweet/retweets
GET /tweet/media
```

## Explore

| Status | Method | Path | Params |
| --- | --- | --- | --- |
| Live | GET | `/explore/search-twitter` | `q`, `count` |
| Live | GET | `/explore/search-twitter-v2` | `q`, `count` |
| Live | GET | `/explore/search-twitter-v3` | `q`, `count` |
| Live | GET | `/explore/autocomplete` | `q` |
| Live | GET | `/explore/page` | optional |

Existing compatibility path:

```text
GET /search
```

## Spaces

| Status | Method | Path | Params |
| --- | --- | --- | --- |
| Live | GET | `/spaces/info` | `space_id` |
| Live | GET | `/spaces/live-video-status` | `video_id` |
| Live | GET | `/live-video/status` | `video_id` |

## Organization

| Status | Method | Path | Params |
| --- | --- | --- | --- |
| Live | GET | `/organization/affiliates` | `organization_id`, `user_id`, or `username` |

## Lists

| Status | Method | Path | Params |
| --- | --- | --- | --- |
| Live | GET | `/list/search` | `q` |
| Live | GET | `/list/details` | `list_id` |
| Live | GET | `/list/timeline` | `list_id`, `count` |
| Live | GET | `/list/followers` | `list_id`, `count` |
| Live | GET | `/list/members` | `list_id`, `count` |

## Community

| Status | Method | Path | Params |
| --- | --- | --- | --- |
| Live | GET | `/community/search` | `q`, `count` |
| Live | GET | `/community/topics` | `community_id` |
| Live | GET | `/community/timeline` | `community_id`, `count` |
| Live | GET | `/community/popular` | optional |
| Live | GET | `/community/members` | `community_id` |
| Live | GET | `/community/members-v2` | `community_id` |
| Live | GET | `/community/moderators` | `community_id` |
| Live | GET | `/community/tweets` | `community_id`, `count` |
| Live | GET | `/community/about` | `community_id` |
| Live | GET | `/community/details` | `community_id` |

Existing compatibility paths:

```text
GET /community/explore
GET /community/posts
```

## Jobs

| Status | Method | Path | Params |
| --- | --- | --- | --- |
| Live | GET | `/jobs/locations` | `q` |
| Live | GET | `/jobs/search` | `q`, `location` |
| Live | GET | `/jobs/details` | `job_id` |

## Trends

| Status | Method | Path | Params |
| --- | --- | --- | --- |
| Live | GET | `/trends/locations` | optional |
| Live | GET | `/trends/by-location` | `woeid` |

Existing compatibility path:

```text
GET /trends
```

