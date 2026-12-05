# User media

GET `/user/media?user_id=<numeric X ID>&count=40` returns posts from the account’s
current X media-grid page. `count` is an optional maximum number of returned
posts; it is not an exact count or a request for the account’s entire media
history. The upstream page may contain fewer posts than requested.

This route bypasses the response cache, stale fallback, and materialized views.
Successful replies include `meta.cache: bypass` and
`Cache-Control: no-store, max-age=0`. Other API routes retain their respective
cache policies; search was already configured to bypass caching.

Actual image/video attachments remain in `media`. A media-grid post with a
real image card retains that content in `card.image_url`; attachments are not
invented to make the post look like a different type of media.

X error bodies, missing timelines, undecodable media entries and mismatched
account identities produce errors. A verified timeline without accessible
media results returns HTTP 404 `no_user_media_results` instead of an empty
successful response. An unavailable-account result returns `x_user_unavailable`.

The 29 October 2026 repair removes captured pagination cursors from initial
media requests. A caller-supplied cursor is used explicitly rather than
silently replaced by an old capture. The response format is otherwise
preserved; this repair does not add an entire-history download or a new
public pagination-token service.

See the [live verification report](../reports/user-media-fix-2026-10-29.md).
