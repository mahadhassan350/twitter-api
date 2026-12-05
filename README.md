# README.md

# Social Data API Platform

Domain-based FastAPI and Node.js system for a multi-tenant social data API platform. The platform provides tenant-aware routing, persistent API-key authentication, quota metering, rate limiting, normalized response contracts, materialized live views, request coalescing, and configurable upstream providers.

This project is designed for customer-authorized upstream access workflows, operational reliability, normalized response delivery, and cache-efficient API distribution. The platform is intended for lawful deployments that respect upstream provider requirements, customer authorization boundaries, and applicable platform policies.

## Production Live Data Plane

The production architecture separates acquisition from delivery: one authorized upstream stream or provider update is materialized once and delivered to every subscribed customer. Existing REST paths retain compatibility, and authenticated clients can consume server-sent events from `/live/stream`.

See [LIVE_DATA_PLANE.md](LIVE_DATA_PLANE.md) for the endpoint strategy registry, official stream worker configuration, and delivery contract. Use Redis in production.

## Node Fastify Runtime

This repository includes a Node.js implementation optimized for the primary API and worker runtime path:

```text
/src
  /api
    server.js
    routes/
      user.js
      tweet.js
      search.js
  /services
    cache.js
    fetcher.js
    sessionPool.js
    dedupe.js
  /workers
    fetchWorker.js
  /browser
    browserPool.js
    sessionManager.js
  /utils
    hash.js
    headers.js
```

Install and run:

```powershell
npm install
npm start
```

Worker:

```powershell
$env:HOT_USERS="123,456,789"
npm run worker
```

Useful environment variables:

```text
PORT=3000
REDIS_URL=redis://localhost:6379/0
UPSTREAM_PROVIDER=demo
GRAPHQL_BASE_URL=https://your-authorized-upstream/graphql
GRAPHQL_BEARER_TOKEN=optional-token
X_REQUEST_TEMPLATE_PATH=D:\mahad1\twitter api\templates\graphql-template.txt
X_REQUEST_TEMPLATE_DIR=D:\mahad1\twitter api\templates
X_GRAPHQL_ATTEMPTS=2
X_SESSION_MAX_FAILURES=5
X_SESSION_MIN_INTERVAL_MS=1000
X_SESSION_ACQUIRE_TIMEOUT_MS=5000
X_SESSION_FAILURE_COOLDOWN_MS=10000
X_SESSION_RATE_LIMIT_COOLDOWN_MS=60000
X_SESSION_AUTH_FAILURE_COOLDOWN_MS=300000
X_AUTHORIZATION_BEARER=Bearer ...
X_BROWSER_PROFILE_DIRS=D:\x-profiles\account-1,D:\x-profiles\account-2
X_SESSION_REFRESH_INTERVAL_MS=600000
SESSION_STORE_PATH=sessions/accounts.json
OPERATION_STORE_PATH=sessions/x-operations.json
X_OPERATION_SYNC_ENABLED=true
X_OPERATION_SYNC_INTERVAL_MS=1800000
X_DISCOVERY_TARGETS=https://x.com/search?q=cbs&src=typed_query,https://x.com/CBSSportsGolazo/with_replies
GUEST_TOKENS=token1,token2
MIN_GUEST_TOKENS=2
GUEST_TOKEN_TTL_MS=21600000
TOKEN_MAX_FAILURES=3
TOKEN_REFILL_MAX_ATTEMPTS=4
HOT_USERS=123,456
API_AUTH_ENABLED=true
API_KEYS=customer1:plain-dev-key:pro:100000:2592000:2
DEFAULT_API_KEY_BURST_PER_SECOND=2
CUSTOMER_DB_ENABLED=false
POSTGRES_DSN=postgresql://...
ADMIN_API_TOKEN=change-me
```

The Node runtime uses shared public cache keys for non-personalized data:

```text
public:{domain}:{endpoint}:{params_hash}
```

## Legacy Browser-Backed Provider

Do not use browser automation, scraped sessions, or unofficial methods as a production X data source. X's current developer guidelines require the official API and prohibit scraping, browser automation, and rate-limit circumvention. This code remains only for local diagnostics or explicitly authorized internal workflows; production live ingestion should use the official stream worker or a licensed provider.

For customer-authorized upstream workflows, set:

```powershell
$env:UPSTREAM_PROVIDER="x_graphql"
$env:X_REQUEST_TEMPLATE_PATH="D:\mahad1\twitter api\templates\graphql-template.txt"
npm start
```

The provider loads stored upstream request templates, extracts operation metadata, groups cookies and CSRF headers by authorized session, and distributes upstream workload behind the existing cache and dedupe layer. Session cookies, authentication headers, CSRF tokens, and bearer credentials are treated as secrets and should never be committed to source control.

For multiple authorized sessions, add one template per authorized session to `X_REQUEST_TEMPLATE_DIR`, or point `X_BROWSER_PROFILE_DIRS` at separate logged-in browser profile directories. The worker refreshes those profiles on `X_SESSION_REFRESH_INTERVAL_MS`, updates cookies and CSRF tokens in the session pool, refreshes operation metadata, and keeps browser automation outside API request handlers.

Session ingestion for larger deployments:

```powershell
$env:X_REQUEST_TEMPLATE_DIR="D:\mahad1\twitter api\templates"
$env:X_BROWSER_PROFILE_DIRS="D:\x-profiles\account-1,D:\x-profiles\account-2"
$env:X_OPERATION_SYNC_ENABLED="true"
npm run sessions:refresh
npm run sessions:health
```

Use one template file per authorized session in `X_REQUEST_TEMPLATE_DIR`, or one logged-in browser profile per session in `X_BROWSER_PROFILE_DIRS`. The system imports sessions, persists them in `SESSION_STORE_PATH`, refreshes cookies from profiles, synchronizes operation metadata, and distributes upstream workload at request time.

## Multi-Session Deployment Design

* Keep persisted authorized sessions in `SESSION_STORE_PATH`.
* Keep logged-in Chrome profile directories under `sessions/x-profiles/`.
* Do not keep large numbers of Chromium instances open during normal API serving.
* Normal customer traffic uses session-backed upstream requests from the persisted session pool.
* Open Chromium only in small batches for onboarding, session refresh, operation synchronization, and required request metadata refresh.
* Recommended local batch size is `3-5` Chrome profiles per machine. Increase only after validating RAM and CPU stability.
* Start upstream requests at `X_SESSION_MIN_INTERVAL_MS=1000`, which is approximately one upstream request per second per authorized session before cache and dedupe.
* Cool down sessions after failures: `429` uses `X_SESSION_RATE_LIMIT_COOLDOWN_MS`, `401/403` uses `X_SESSION_AUTH_FAILURE_COOLDOWN_MS`, and transient failures use `X_SESSION_FAILURE_COOLDOWN_MS`.
* API startup warms persisted sessions and operation metadata immediately. Use `GET /readiness` before sending production traffic.

Batch onboarding:

```powershell
$env:X_SESSION_PROFILE_COUNT="50"
$env:X_SESSION_BATCH_SIZE="3"
$env:X_SESSION_PROFILE_OFFSET="0"
$env:X_SESSION_START_PORT="9300"
npm run chrome:launch:sessions
```

Log in to the opened profiles, then import their sessions:

```powershell
$env:X_SESSION_BATCH_SIZE="3"
$env:X_SESSION_PROFILE_OFFSET="0"
$env:X_SESSION_START_PORT="9300"
npm run attach:refresh:sessions
```

Move through the session set by changing `X_SESSION_PROFILE_OFFSET` to `3`, `6`, `9`, and so on.

For a running browser pool used by operations requiring refreshed request metadata, pass all open debug endpoints:

```powershell
$env:X_CHROME_DEBUG_URLS="http://127.0.0.1:9300,http://127.0.0.1:9301,http://127.0.0.1:9302"
$env:X_REQUEST_METADATA_REFRESH_ENABLED="true"
$env:X_REQUEST_METADATA_QUEUE_TARGET_SIZE="5"
```

The request metadata pool distributes work across `X_CHROME_DEBUG_URLS`. It pre-generates required upstream request metadata in the background and stores it in Redis when `REDIS_URL` is configured, with local memory used as the development fallback.

Refresh stale operation metadata:

```powershell
$env:X_BOOTSTRAP_PROFILE_DIR="sessions/x-profiles/account-1"
$env:X_BOOTSTRAP_BROWSER_CHANNEL="chrome"
npm run bootstrap:x
```

This opens a visible Chrome window. Log in manually; the script waits for logged-in cookies, closes the browser, stores the profile and session locally, and synchronizes fresh GraphQL operation metadata. Do not put account passwords in source code, `.env` files, shell history, or chat logs.

If X loops on the email step in bundled Chromium, use installed Chrome:

```powershell
$env:X_BOOTSTRAP_BROWSER_CHANNEL="chrome"
$env:X_BOOTSTRAP_CLEAN_PROFILE="true"
npm run bootstrap:x
```

If Chrome is installed in a non-standard location, set `X_BOOTSTRAP_EXECUTABLE_PATH` to `chrome.exe`.

If Puppeteer cannot open the normal Chrome profile because Chrome reports that the profile is already running, use the remote-debugging attach flow instead:

```powershell
$env:X_CHROME_DEBUG_PORT="9222"
$env:X_ATTACH_USER_DATA_DIR="sessions/chrome-attach"
npm run chrome:launch
```

Log in to X in the Chrome window that opens. After login succeeds, refresh the backend session store and synchronize current GraphQL operation metadata:

```powershell
npm run attach:refresh
npm run sessions:health
```

This uses a dedicated reusable Chrome profile so Puppeteer can attach without locking the normal personal Chrome profile.

Some GraphQL operations require refreshed browser-generated request metadata. Enable the request metadata pool when handling those operations:

```powershell
$env:X_CHROME_DEBUG_PORT="9223"
$env:X_REQUEST_METADATA_REFRESH_ENABLED="true"
$env:X_REQUEST_METADATA_OPERATIONS="SearchTimeline,UserTweetsAndReplies"
$env:X_REQUEST_METADATA_PREFETCH_ENABLED="true"
$env:X_REQUEST_METADATA_QUEUE_TARGET_SIZE="5"
$env:X_REQUEST_METADATA_TTL_SECONDS="120"
```

When enabled, the API first consumes queued request metadata for operations requiring refreshed values. A background synchronization loop keeps each operation queue filled by observing authorized browser requests and refreshing current upstream request metadata.

Useful knobs:

```text
X_REQUEST_METADATA_PREFETCH_INTERVAL_MS=10000
X_REQUEST_METADATA_PREFETCH_CONCURRENCY=1
X_REQUEST_METADATA_QUEUE_TARGET_SIZE=5
X_REQUEST_METADATA_QUEUE_MAX_SIZE=25
X_REQUEST_METADATA_TARGETS_JSON={"SearchTimeline":"https://x.com/search?q=news&src=typed_query"}
```

Monitor it with:

```text
GET /request-metadata/stats
```

Manual operation synchronization after a profile already exists:

```powershell
$env:X_BROWSER_PROFILE_DIRS="D:\x-profiles\account-1"
$env:X_DISCOVERY_TARGETS="https://x.com/search?q=cbs&src=typed_query,https://x.com/CBSSportsGolazo/with_replies"
npm run discover:ops
```

The synchronization command observes authorized browser traffic, stores fresh operation metadata in `OPERATION_STORE_PATH`, and does not persist cookies, authentication headers, or CSRF tokens in the operation store.

Currently mapped operations:

* `GET /search` -> `SearchTimeline`
* `GET /trends` -> `ExplorePage`
* `GET /user/info` -> `UserByScreenName`
* `GET /user/timeline` -> `UserTweets`
* `GET /user/followers` -> `Followers`
* `GET /user/following` -> `Following`
* `GET /user/replies` -> `UserTweetsAndReplies`
* `GET /user/media` -> `UserMedia`
* `GET /tweet/info` and `GET /tweet/thread` -> `TweetDetail`
* `GET /tweet/retweets` -> `Retweeters`
* `GET /community/explore` -> `CommunitiesRankedTimeline`
* `GET /community/posts` -> `CommunityTweetsTimeline`
* `GET /community/search` -> `CommunitiesExploreTimeline`
* `GET /list/timeline` -> `ListLatestTweetsTimeline`
* `GET /list/members` -> `ListMembers`
* `GET /list/followers` -> `ListSubscribers`
* `GET /explore/page` -> `ExplorePage`
* `GET /timeline/home` -> `HomeTimeline`
* `GET /timeline/pinned` -> `PinnedTimelines`
* `GET /timeline/generic` -> `GenericTimelineById`

Routes whose operation metadata has not been synchronized return `501 endpoint_unavailable` with the missing operation name. Use `GET /capabilities` to see current route availability.

## Browser Session Management

The `/src/browser` modules support customer-authorized browser session management for upstream connectivity. This subsystem is responsible for session refresh workflows, request metadata synchronization, and upstream integration maintenance. Interactive browser workflows are isolated from customer-facing API request handlers and are used only for operational maintenance and session continuity.

```text
BROWSER_REFILL_ENABLED=true
BROWSER_POOL_SIZE=2
BROWSER_SESSION_URL=https://your-authorized-service.example
BROWSER_SESSION_COOKIE_NAME=session_cookie_name
BROWSER_NAVIGATION_TIMEOUT_MS=30000
BROWSER_SETTLE_MS=1000
```

The token pool handles:

* balanced allocation across available upstream credentials
* duplicate-token rejection
* failure scoring and automatic removal at `TOKEN_MAX_FAILURES`
* expiry pruning via provider `expiresAt` metadata or `GUEST_TOKEN_TTL_MS`
* concurrency-safe refill
* batch refill attempts until `MIN_GUEST_TOKENS` is reached or `TOKEN_REFILL_MAX_ATTEMPTS` is exhausted

## Business Controls

Enable customer authentication and quota enforcement:

```powershell
$env:API_AUTH_ENABLED="true"
$env:API_KEY_HASH_SALT="change-me"
$env:API_KEYS="customer1:plain-dev-key:pro:100000:2592000:2"
```

`API_KEYS` format:

```text
customer_id:api_key_or_sha256=<hash>:plan:quota:window_seconds:burst_per_second
```

If `quota` or `burst_per_second` are omitted, the runtime uses the built-in plans:

* `basic`: 1,000 requests/month, 1 request/second burst
* `pro`: 100,000 requests/month, 2 requests/second burst
* `ultra`: 1,500,000 requests/month, 2 requests/second burst
* `mega`: 10,000,000 requests/month, 2 requests/second burst

Generate a customer key:

```powershell
npm run keys:generate -- customer_acme ultra
```

For Postgres-backed customers:

```powershell
$env:POSTGRES_DSN="postgresql://postgres:<password>@db.example.co:5432/postgres"
$env:CUSTOMER_DB_ENABLED="true"
npm run db:migrate
```

Admin APIs require `X-Admin-Token: <ADMIN_API_TOKEN>`.

Operational endpoints:

* `GET /plans`
* `GET /health`
* `GET /readiness`
* `GET /capabilities`
* `GET /usage/me`
* `GET /metrics`
* `GET /sessions/stats`
* `GET /tokens/stats`
* `GET /keys/stats`
* `GET /operations/stats`

## Stable Response Contract

The GraphQL provider normalizes upstream payloads into customer-facing objects:

* tweets: `id`, `text`, `author`, `created_at`, `metrics`, `media`, `urls`
* users: `id`, `username`, `name`, `description`, `profile_image_url`, `verified`, `metrics`
* timelines/searches: `items`
* trends: `trends`

Set `RETURN_RAW_PROVIDER_DATA=true` only for internal debugging.

## Architecture

```mermaid
flowchart LR
    Client[API Client] --> Gateway[FastAPI Gateway]
    Gateway --> Auth[API Key Auth]
    Gateway --> Metering[Rate Limit + Quota Metering]
    Metering --> Router[Domain Routers]
    Router --> User[user_service]
    Router --> Tweet[tweet_service]
    Router --> Graph[graph_service]
    Router --> Search[search_service]
    Router --> Community[community_service]
    Router --> Realtime[realtime_service]
    User --> Cache[Redis Hot Cache]
    Tweet --> Cache
    Graph --> Cache
    Search --> Cache
    Community --> Cache
    Realtime --> Cache
    Cache --> Coalescer[Request Coalescer]
    Coalescer --> Provider[Upstream Provider Interface]
    Provider --> External[Authorized External Sources]
    Worker[Refresh Worker] --> Cache
    Metering --> Postgres[(Postgres)]
```

## PROJECT_VAULT.md

# Project Vault

## Purpose

This file records durable project context so future sessions can quickly recover the goal, architecture, operational constraints, and execution plan.

## Current Goal

Build a production API service capable of serving approximately 2,000 customer users and approximately 500,000 customer API requests per month.

The service behaves as an API gateway:

1. A customer sends an API request.
2. The platform authenticates the customer and validates quota and rate limits.
3. The platform routes the request through a managed pool of authorized upstream sessions.
4. The platform retrieves upstream data.
5. The platform normalizes the response into stable JSON contracts.
6. The customer receives a consistent API response without needing to understand upstream implementation details.

## Operational Priorities

This project should prioritize reliability, scalability, operational stability, cache efficiency, observability, deployment security, and customer-authorized upstream connectivity while respecting applicable platform policies and operational boundaries.

To achieve this, the project should emphasize:

* efficient caching
* resilient session management
* request deduplication
* graceful degradation
* workload distribution
* stable response contracts
* operational visibility
* secure secret handling
* production-safe deployment defaults

## Load Model

* Target monthly customer requests: 500,000
* Approximate daily average: 16,700 requests/day
* Approximate average requests per second: 0.19 rps
* With a distributed upstream session pool, average upstream load per session remains operationally manageable.

Primary engineering risks:

* traffic spikes
* cache misses
* upstream rate limiting
* session expiry
* operation metadata changes
* customer abuse
* operational visibility gaps
* degraded cache performance
* stale upstream metadata

## Current Codebase Observations

* The Node/Fastify implementation under `src/` appears to be the stronger production path.
* The Python/FastAPI implementation under `app/` still exists, but Docker currently runs the Python app.
* `package.json` starts the Node API with `node src/api/server.js`.
* Node tests passed: 36/36.
* Python tests passed only with environment setup: `PYTHONPATH=.` and `PYTEST_DISABLE_PLUGIN_AUTOLOAD=1`.
* The dashboard proxy currently needs production hardening because it can use a server-side dashboard key.
* `.env.example` currently shows development defaults such as `API_AUTH_ENABLED=false` and `ADMIN_API_TOKEN=change-me`; production should fail closed instead.
* Runtime artifacts such as `sessions/`, logs, SQLite DBs, templates, browser profiles, and `node_modules/` should not be committed or deployed as source.

## Success Criteria

The project is successful when:

1. Customers can authenticate with API keys.
2. Each customer has a plan, monthly quota, and burst limit.
3. The system can safely distribute upstream workload across available authorized upstream sessions.
4. The API returns stable normalized JSON instead of raw upstream GraphQL payloads.
5. Cache hit rate is high enough to reduce upstream pressure.
6. Failed, rate-limited, or expired sessions are cooled down or removed from active scheduling.
7. Operators can monitor session health, customer usage, upstream errors, cache performance, and readiness.
8. Production deployment uses one clear runtime, preferably Node/Fastify unless intentionally changed.
9. Secrets, session material, templates, and browser profiles are protected.
10. Deployment and operational risks have been reviewed before commercial scaling.

## Execution Plan Snapshot

Phase 1: Choose production runtime and deployment target.

Phase 2: Lock down authentication, admin access, dashboard access, and production environment validation.

Phase 3: Build customer accounting around API keys, plans, quotas, invoices, and usage.

Phase 4: Harden the upstream session scheduler with fair distribution, cooldowns, concurrency limits, health scoring, and session refresh.

Phase 5: Expand normalized response contracts and stabilize endpoint schemas.

Phase 6: Improve cache strategy, stale fallback, request coalescing, and endpoint TTL tuning.

Phase 7: Make readiness and monitoring production-grade.

Phase 8: Load test realistic traffic peaks and failure scenarios.

Phase 9: Secure deployment, backups, secrets, and operations.

Phase 10: Launch with a controlled beta rollout, observe metrics, tune systems, and scale incrementally.

## Next Recommended Work

1. Make Node/Fastify the Docker production runtime.
2. Add production environment validation that refuses unsafe defaults.
3. Protect or disable the dashboard proxy in production.
4. Require customer API authentication in production.
5. Keep admin APIs behind a strong admin token.

## Current Endpoint Scope

Priority 1 endpoints:

* `GET /usage/me`
* `GET /plans`
* `GET /capabilities`
* `GET /search`
* `GET /user/info`
* `GET /user/timeline`
* `GET /tweet/info`

Priority 2 endpoints:

* `GET /trends`
* `GET /user/replies`
* `GET /user/media`
* `GET /user/followers`
* `GET /user/following`
* `GET /tweet/thread`
* `GET /tweet/retweets`

Priority 3 endpoints:

* `GET /explore/page`
* `GET /community/explore`
* `GET /community/posts`
* `GET /list/timeline`
* `GET /list/members`
* `GET /list/followers`

## Session Onboarding

Automated onboarding flow:

1. Copy `X_ACCOUNTS.example.json` to `X_ACCOUNTS.local.json`.
2. Fill real credentials locally only.
3. Run `npm run bootstrap:x:accounts`.
4. The script stores browser sessions under `sessions/x-profiles`.
5. The script does not attempt to bypass CAPTCHA, 2FA, or account-lock workflows.

Manual onboarding flow:

1. Run `npm run bootstrap:x` with a unique `X_BOOTSTRAP_PROFILE_DIR`.
2. Log in manually inside Chrome.
3. Allow the project to store the resulting browser session under `sessions/`.
4. Keep `sessions/` out of source control and deployment image builds.

If account credentials were previously shared in chat or insecure systems, treat them as exposed secrets and rotate them before production usage.
