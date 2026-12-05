# Social Pulse API

## Short description

Reliable X/Twitter-derived profiles, posts, search, timelines, communities,
lists, trends, Spaces, jobs, media metadata, and live delivery from one
normalized REST API.

## Marketplace description

Social Pulse API gives developers a consistent REST interface for public
X/Twitter-derived data without requiring them to manage sessions, upstream
operation changes, caching, retries, or response normalization.

Use it to build social listening tools, research dashboards, creator
analytics, community discovery, content workflows, media tools, and monitoring
products.

### Highlights

- Profiles, posts, threads, replies, followers, following, and media
- Search, autocomplete, trends, lists, communities, Spaces, and jobs
- Stable normalized JSON responses
- Redirect-based media downloads to reduce latency and bandwidth
- Shared caching, request coalescing, retries, and stale-if-error protection
- Per-endpoint readiness reporting
- HTTPS transport and RapidAPI-native authentication

### Authentication

Subscribe through RapidAPI and send the generated `X-RapidAPI-Key` and
`X-RapidAPI-Host` headers. No additional API key is required.

### Reliability

The service uses a rotating upstream account pool, Redis-backed caching,
automatic retry policies, endpoint health classification, and container health
checks. Upstream platform limits can still affect freshness or availability for
individual operations.

## Suggested initial plans

These values are a draft and should not be published until pricing is approved.

| Plan | Monthly requests | Rate limit | Suggested price |
| --- | ---: | ---: | ---: |
| Basic | 100 | 1 request/second | Free |
| Pro | 200,000 | 1 request/second | $19/month |
| Ultra | 500,000 | 1 request/second | $49/month |
| Mega | 1,500,000 | 1 request/second | $99/month |

Use hard limits initially. Do not enable paid overages until production cost
and upstream-capacity measurements are available.

## Support text

For endpoint questions or incident reports, include the request path, timestamp,
HTTP status, and response error code. Never include RapidAPI keys, proxy
secrets, cookies, or X account credentials.
