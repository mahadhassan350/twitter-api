# Live Data Plane

This service separates customer delivery from upstream acquisition. A customer request should normally read a current materialized view, not trigger an upstream request.

## Endpoint Strategies

| Strategy | Current endpoints | Delivery behavior |
| --- | --- | --- |
| `stream` | User timelines, replies, media, highlights, tracked search, list timelines, community posts | Ingest once, materialize, and fan out through REST or SSE. |
| `snapshot` | Post/details/thread views, profiles, follower graph, list/community membership, Spaces | Share a current object or collection with explicit observation time. |
| `refresh` | Trends, explore, autocomplete, discovery, jobs, live-video status | Share scheduled refreshes and expose their observation time. |
| `personal` | Home, pinned, and generic timelines | Never globally materialize. Require a customer-authorized provider. |

`GET /live/capabilities` exposes the canonical registry used by the service.

## Serving Existing REST Routes

Set `LIVE_DATA_PLANE_ENABLED=true`. A route classified as `stream`, `snapshot`, or `refresh` first checks its materialized view. The existing route URL stays unchanged and returns:

```json
{
  "data": {},
  "meta": {
    "cache": "materialized",
    "mode": "stream",
    "source_event_at": "2026-07-18T06:00:00.000Z",
    "observed_at": "2026-07-18T06:00:01.000Z"
  }
}
```

`materialized` is not a stale-response cache. It is the current state created by an incoming event or a shared refresh. The timestamps let clients enforce their own freshness requirement.

## Authorized Filtered Stream

Use an authorized X Filtered Stream or licensed provider. X documents Filtered Stream as the real-time alternative to polling: <https://docs.x.com/x-api/posts/filtered-stream/introduction>.

Configure stream rules in the X Developer Console with stable tags. Bind each tag to a public materialized view:

```powershell
$env:X_OFFICIAL_STREAM_BEARER_TOKEN="<authorized bearer token>"
$env:X_STREAM_BINDINGS_JSON='[
  {
    "tag": "timeline:44196397",
    "domain": "user",
    "endpoint": "timeline",
    "params": { "user_id": "44196397" }
  },
  {
    "tag": "search:ai",
    "domain": "search",
    "endpoint": "search",
    "params": { "q": "AI" }
  }
]'
npm run worker:stream
```

The worker receives a post once, appends it to every view bound to its matching rule tag, and publishes the update. Run Redis in production so materialized views and live events work across API instances.

`GET /live/capabilities` includes the latest official-stream heartbeat. Alert when `source.connected` is false; this tells you the ingestion source is not currently connected.

## Customer Delivery

Existing REST routes return the latest view. Customers that need push delivery can open an authenticated SSE connection:

```text
GET /live/stream?domain=user&endpoint=timeline&user_id=44196397
```

The connection emits `ready`, `update`, and keep-alive events. Personal endpoints are rejected from the shared stream.

## Ingesting From Another Provider

An authorized worker or licensed provider can publish a complete current view through the admin ingress:

```text
POST /admin/live-events
x-admin-token: <admin token>

{
  "domain": "user",
  "endpoint": "timeline",
  "params": { "user_id": "44196397" },
  "data": { "items": [] },
  "source_event_at": "2026-07-18T06:00:00.000Z"
}
```

This makes the ingestion layer replaceable without changing RapidAPI-facing routes.
