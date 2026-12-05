# Operation allowances, 2026-11-29

X's rate limit is attached to the **operation**, not to the query ID: wherever a
newer browser query ID was tested beside the stored one, both returned the same
`x-rate-limit-limit`. So refreshing query IDs never buys capacity — only choosing
a different operation does.

Measured per account per 15 minutes, on a `standard` account so no protected
capacity was spent.

| Endpoint | Operation | Allowance | Verdict |
| --- | --- | --- | --- |
| `/user/tweets`, `/user/timeline` | ~~UserTweets~~ → **UserOriginalsTimeline** | ~~50~~ → **250** | **swapped, 5× capacity** |
| `/user/replies` | UserTweetsAndReplies | 500 | already generous |
| `/user/media` | UserMedia | 500 | already generous |
| `/user/following`, `/user/following-ids` | Following | 500 | already generous |
| `/user/verified-followers` | BlueVerifiedFollowers | 500 | already generous |
| `/tweet/retweets` | Retweeters | 500 | already generous |
| `/list/search` | ListSearchTimeline | 500 | already generous |
| `/explore/*`, trends | ExplorePage | 500 | already generous |
| `/timeline/home` | HomeTimeline | 500 | already generous |
| `/tweet/info`, `/tweet/thread` | TweetDetail | 300 | comfortable |
| `/user/info` | UserByScreenName | 150 | comfortable |
| **`/user/followers`, `/user/followers-ids`** | **Followers** | **50** | **tightest remaining; no richer alternative exists** |
| `/user/highlights` | UserHighlightsTweets | 50 | scarce; both query IDs give 50 |
| `/search`, `/explore/search-twitter*` | SearchTimeline | 50 | scarce by nature; no alternative operation |

## What this means

Fleet capacity at 22 accounts, per 15 minutes:

- 500-allowance operations: **11,000** (≈733/min) — effectively unlimited for
  current traffic.
- `UserOriginalsTimeline`: **5,500** (≈366/min) — was 1,100 before the swap.
- `Followers`: **1,100** (≈73/min) — this is now the endpoint most likely to
  exhaust under a crawl, exactly where `/user/tweets` was this morning.
- `SearchTimeline`: 550 across the 11 search-capable accounts (≈37/min),
  admitted at 500 per 15 minutes by `RAPIDAPI_SEARCH_SAFE_LIMIT`.

## Alternatives that did not work out

- `UserRepliesTimeline` and `UserVideoTimeline` — the operations X's own replies
  and media tabs use — returned 422 "must be defined": they require variables
  the browser sends that our templates do not carry. Not worth pursuing, because
  the operations we already use for those endpoints (UserTweetsAndReplies,
  UserMedia) are both at 500.
- `BlueVerifiedFollowers` has a 500 allowance but returns only verified
  followers, so it cannot stand in for `Followers`.
- Newer query IDs for `Followers` and `UserHighlightsTweets` were tested and gave
  the same 50. X caps follower enumeration deliberately.

So `Followers` at 50 has no operation-level fix. Raising it needs either more
accounts or response caching.
