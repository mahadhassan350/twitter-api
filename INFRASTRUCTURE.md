# Infrastructure Blueprint

## Target

Build and operate a social data API platform for:

- 2,000 customer users
- 500,000 customer API requests per month
- 2 requests per second burst limit per customer API key by default
- About 300 authorized upstream X accounts used as the upstream account pool
- Normalized, concise API responses returned to customers

The product model:

```text
Customer -> Our API -> Auth/Quota/Cache -> X Account Pool -> X GraphQL -> Normalizer -> Customer
```

The platform should behave like a waiter. Customers ask the API for clean data. The platform fetches the required upstream data, normalizes it, and serves a stable response without exposing X internals.

## Capacity Math

500,000 requests per month is moderate traffic if distributed well.

```text
500,000 requests / 30 days = about 16,667 requests/day
16,667 requests/day / 24 hours = about 694 requests/hour
694 requests/hour / 3600 seconds = about 0.19 requests/second average
```

With 300 upstream X accounts:

```text
500,000 / 300 = about 1,667 upstream requests/account/month
1,667 / 30 = about 56 upstream requests/account/day
```

The average is safe. The real risk is burst traffic, low cache hit rate, upstream account lockouts, operation changes, stale sessions, and customer abuse.

## Recommended Production Architecture

```text
Internet
  |
  v
DNS
  |
  v
TLS / Reverse Proxy / Load Balancer
  |
  v
Node Fastify API Containers
  |
  +--> Redis
  |     - response cache
  |     - stale cache
  |     - request coalescing
  |     - burst counters
  |     - transaction-header queues
  |
  +--> Postgres
  |     - customers
  |     - API keys
  |     - quotas
  |     - usage events
  |     - account inventory metadata
  |     - operation templates
  |
  +--> Worker Containers
  |     - account refresh
  |     - operation discovery
  |     - transaction-header prefetch
  |     - fleet health checks
  |
  +--> X Account Pool
        - about 300 authorized accounts
        - cookies/session material stored securely
        - fair rotation
        - cooldowns
        - health scoring
```

## Services

### 1. API Service

Runtime:

- Node.js
- Fastify
- Production command: `npm start`

Responsibilities:

- Accept customer requests.
- Authenticate customer API keys.
- Enforce customer burst limits.
- Enforce monthly quotas.
- Check cache.
- Coalesce duplicate in-flight requests.
- Acquire a healthy upstream X account.
- Fetch upstream data.
- Normalize the response.
- Return stable JSON.
- Record usage and metrics.

Minimum instance count:

- Start with 1 API container for beta.
- Run 2 API containers for production redundancy.
- Scale horizontally if sustained CPU or latency requires it.

Initial sizing:

```text
API container:
  CPU: 1-2 vCPU
  RAM: 1-2 GB
  replicas: 2
```

### 2. Worker Service

Runtime:

- Node.js
- Existing scripts under `scripts/` and worker logic under `src/workers/`

Responsibilities:

- Refresh account sessions.
- Discover changed X GraphQL operations.
- Warm operation templates.
- Prefetch transaction headers.
- Run fleet health checks.
- Mark unhealthy accounts.

Initial sizing:

```text
Worker container:
  CPU: 1-2 vCPU
  RAM: 2-4 GB
  replicas: 1
```

Browser automation can be memory-heavy. Do not run large browser batches inside the API process.

### 3. Redis

Use Redis for high-speed operational state.

Responsibilities:

- Public response cache.
- Stale fallback cache.
- Per-customer burst counters.
- Monthly quota counters if Postgres aggregation is not used for every request.
- Request coalescing locks.
- Transaction-header queues.
- Short-lived account locks.

Initial sizing:

```text
Redis:
  RAM: 1-2 GB minimum
  Persistence: optional for cache, recommended if storing important queues
  Managed Redis preferred
```

Key families:

```text
public:{domain}:{endpoint}:{params_hash}
stale:public:{domain}:{endpoint}:{params_hash}
burst:{customer_id}:{second_start}
quota:{customer_id}:{window_start}
dedupe:{domain}:{endpoint}:{params_hash}
transaction_header:{operation_name}
account_lock:{account_id}
```

### 4. Postgres

Use Postgres as the durable source of truth.

Responsibilities:

- Customers.
- API keys.
- Plans.
- Monthly quotas.
- Usage events.
- Account metadata.
- Account health history.
- Operation templates.
- Admin audit events.

Initial sizing:

```text
Postgres:
  CPU: 1-2 vCPU
  RAM: 2-4 GB
  Storage: 20-50 GB to start
  Backups: daily
  Managed Postgres preferred
```

Required tables:

```text
customers
api_keys
plans
usage_events
monthly_usage
x_accounts
x_account_events
x_operations
admin_audit_events
```

### 5. Reverse Proxy / Load Balancer

Responsibilities:

- TLS termination.
- Route traffic to API containers.
- Apply basic IP-level abuse protection.
- Set request size limits.
- Forward real client IP headers.

Recommended options:

- Nginx
- Caddy
- Cloudflare
- Managed cloud load balancer

## Customer Rate Limits

Default customer burst:

```text
2 requests per second per API key
```

Monthly quota:

```text
Plan-based.
Example:
  basic: 10,000/month
  pro: 100,000/month
  ultra: custom
```

Important distinction:

- Customer rate limit controls customer access to your API.
- Upstream account scheduling controls how your API uses the 300 X accounts.

Customer request flow:

```text
1. Read API key from `x-api-key` or `Authorization: Bearer`.
2. Hash and compare with stored key.
3. Check key status.
4. Check burst counter for current second.
5. Check monthly quota.
6. Continue if allowed.
7. Record usage event after response.
```

Rate-limit response:

```json
{
  "error": {
    "code": "rate_limited",
    "message": "API key burst rate exceeded.",
    "limit": 2,
    "remaining": 0,
    "reset_at": "2026-05-15T12:00:01.000Z"
  }
}
```

## Upstream X Account Pool

Target:

```text
300 authorized X accounts
```

Each account needs:

```text
account_id
label
status
cookies/session material
csrf token
bearer/header material
last_used_at
cooldown_until
failure_count
success_count
last_error_code
last_error_at
created_at
updated_at
```

Account statuses:

```text
healthy
cooling_down
auth_failed
rate_limited
disabled
dead
```

Scheduler rules:

1. Only choose healthy accounts.
2. Prefer the least recently used healthy account.
3. Enforce `X_ACCOUNT_MIN_INTERVAL_MS`.
4. Lock account briefly while request is in flight.
5. On success, update `last_used_at` and success count.
6. On `429`, apply rate-limit cooldown.
7. On `401` or `403`, apply auth-failure cooldown.
8. On repeated failures, disable the account.
9. If no account is available, return a controlled `503 upstream_capacity_unavailable`.

Recommended starting upstream limits:

```text
X_ACCOUNT_MIN_INTERVAL_MS=1000
X_ACCOUNT_ACQUIRE_TIMEOUT_MS=5000
X_ACCOUNT_MAX_FAILURES=5
X_ACCOUNT_FAILURE_COOLDOWN_MS=10000
X_ACCOUNT_RATE_LIMIT_COOLDOWN_MS=60000
X_ACCOUNT_AUTH_FAILURE_COOLDOWN_MS=300000
```

With 300 accounts and 1 request/second/account theoretical spacing:

```text
Maximum theoretical upstream capacity = 300 requests/second
```

Do not actually plan to use that full number. Use a conservative safety target:

```text
Safe initial upstream target: 5-20 requests/second total
```

This is still far above the 0.19 rps monthly average.

## Caching Strategy

Cache is required for profitability and upstream safety.

Cache key format:

```text
public:{domain}:{endpoint}:{params_hash}
```

Stale key format:

```text
stale:public:{domain}:{endpoint}:{params_hash}
```

Recommended TTLs:

```text
User profile: 15-60 minutes
Tweet detail: 10-30 minutes
User timeline: 1-5 minutes
Search: 30-120 seconds
Followers/following: 5-30 minutes
Community/list timelines: 1-5 minutes
Trends/explore: 1-10 minutes
```

Stale fallback:

```text
STALE_IF_ERROR_SECONDS=86400
```

Cache goals:

```text
Minimum acceptable cache hit rate: 50%
Strong target: 70%+
Excellent target: 85%+
```

If cache hit rate is poor, the account pool will carry too much load and upstream failures will increase.

## Normalized Response Contract

Customers should never receive raw X GraphQL responses by default.

Standard envelope:

```json
{
  "data": {},
  "meta": {
    "cache": "hit",
    "domain": "search",
    "endpoint": "search",
    "request_id": "optional",
    "next_cursor": "optional"
  }
}
```

Error envelope:

```json
{
  "error": {
    "code": "bad_request",
    "message": "Missing required query parameter(s): q"
  }
}
```

Core normalized objects:

```text
user
tweet
media
metrics
cursor
timeline
search_result
community
list
```

Production rule:

```text
RETURN_RAW_PROVIDER_DATA=false
```

## Endpoint Groups

Initial public endpoints should focus on high-value stable use cases.

Priority 1:

```text
GET /user/info
GET /user/timeline
GET /tweet/info
GET /search
```

Priority 2:

```text
GET /user/followers
GET /user/following
GET /user/replies
GET /user/media
GET /tweet/thread
```

Priority 3:

```text
GET /community/explore
GET /community/posts
GET /list/timeline
GET /explore/page
GET /timeline/generic
```

Do not sell endpoints that are not operationally stable.

## Readiness Requirements

`/health` should only mean the process is alive.

`/readiness` should mean the system can serve production traffic.

Readiness checks:

```text
API process ready
Redis connected
Postgres connected
auth config valid
minimum healthy X accounts available
required operations loaded
transaction-header queues ready when enabled
cache layer usable
worker heartbeat recent
```

Suggested thresholds:

```text
Minimum healthy accounts for beta: 20
Minimum healthy accounts for production: 200
Critical operations loaded: 100%
Redis: connected
Postgres: connected
```

If production has fewer than the minimum healthy accounts, readiness should return `503`.

## Monitoring

Required metrics:

```text
http_requests_total
http_errors_total
http_request_duration_ms
auth_failure_total
quota_rejected_total
burst_rejected_total
cache_hit_total
cache_miss_total
stale_fallback_total
upstream_fetch_total
upstream_error_total
deduped_wait_total
x_account_success_total
x_account_failure_total
x_account_cooldown_total
x_operation_missing_total
transaction_header_queue_depth
```

Required dashboards:

```text
Customer traffic
Customer quota usage
Cache hit rate
Endpoint latency
Endpoint error rate
Upstream X status codes
Healthy account count
Accounts in cooldown
Operation availability
Transaction-header queue depth
Revenue/plan usage if billing is added
```

Required alerts:

```text
Healthy X accounts below 200
Readiness failing
Redis unavailable
Postgres unavailable
Cache hit rate below 50%
Upstream 429 spike
Upstream 401/403 spike
API 5xx rate above threshold
Latency p95 above target
Transaction-header queue empty
```

## Security

Production must fail closed.

Required production env rules:

```text
NODE_ENV=production
API_AUTH_ENABLED=true
API_KEY_HASH_SALT must not be default
ADMIN_API_TOKEN must not be default
POSTGRES_DSN required
REDIS_URL required
RETURN_RAW_PROVIDER_DATA=false
```

Dashboard rules:

```text
Dashboard static assets may be public only if they expose no secrets.
/dashboard/proxy must not be public in production.
/dashboard/proxy must require admin auth or be disabled.
```

Secret handling:

```text
Do not commit .env
Do not commit sessions/
Do not commit captures/
Do not commit browser profiles
Do not commit cookies
Do not commit auth_token
Do not commit ct0
Do not commit bearer tokens
```

## Deployment Environments

### Local Development

```text
Node API
Local Redis
Local Postgres
Demo provider by default
Small account set only
```

### Staging

```text
Node API
Managed or isolated Redis
Managed or isolated Postgres
10-30 X accounts
API auth enabled
Admin token enabled
Operation discovery enabled
Monitoring enabled
```

### Production

```text
2+ Node API containers
1+ worker containers
Managed Redis
Managed Postgres
300 X accounts
Production secrets manager
TLS/load balancer
Monitoring and alerts
Daily backups
```

## Initial Production Environment Variables

```text
NODE_ENV=production
PORT=3000

REDIS_URL=redis://...
POSTGRES_DSN=postgresql://...
POSTGRES_SSL=true
POSTGRES_POOL_MAX=10

UPSTREAM_PROVIDER=x_graphql
REQUIRE_X_CURL_CAPTURE=true
RETURN_RAW_PROVIDER_DATA=false

API_AUTH_ENABLED=true
API_KEY_HASH_SALT=<strong-random-secret>
ADMIN_API_TOKEN=<strong-random-admin-token>
CUSTOMER_DB_ENABLED=true

DEFAULT_API_KEY_MONTHLY_QUOTA=10000
DEFAULT_API_KEY_QUOTA_WINDOW_SECONDS=2592000
DEFAULT_API_KEY_BURST_PER_SECOND=2

ACCOUNT_STORE_PATH=sessions/accounts.json
OPERATION_STORE_PATH=sessions/x-operations.json

X_ACCOUNT_MAX_FAILURES=5
X_ACCOUNT_MIN_INTERVAL_MS=1000
X_ACCOUNT_ACQUIRE_TIMEOUT_MS=5000
X_ACCOUNT_FAILURE_COOLDOWN_MS=10000
X_ACCOUNT_RATE_LIMIT_COOLDOWN_MS=60000
X_ACCOUNT_AUTH_FAILURE_COOLDOWN_MS=300000

X_OPERATION_DISCOVERY_ENABLED=true
X_OPERATION_DISCOVERY_INTERVAL_MS=1800000

X_TRANSACTION_HEADER_REFRESH_ENABLED=true
X_TRANSACTION_HEADER_PREFETCH_ENABLED=true
X_TRANSACTION_HEADER_PREFETCH_INTERVAL_MS=10000
X_TRANSACTION_HEADER_PREFETCH_CONCURRENCY=1
X_TRANSACTION_HEADER_QUEUE_TARGET_SIZE=5
X_TRANSACTION_HEADER_QUEUE_MAX_SIZE=25
X_TRANSACTION_HEADER_TTL_SECONDS=120
```

## Suggested Database Tables

### customers

```text
id
email
name
plan
status
created_at
updated_at
```

### api_keys

```text
id
customer_id
key_hash
label
status
last_used_at
created_at
revoked_at
```

### usage_events

```text
id
customer_id
api_key_id
route
status
cache_state
bytes
created_at
```

### monthly_usage

```text
customer_id
window_start
window_end
used
quota
updated_at
```

### x_accounts

```text
id
label
status
session_ref
last_used_at
cooldown_until
success_count
failure_count
last_error_code
last_error_at
created_at
updated_at
```

### x_account_events

```text
id
account_id
event_type
status_code
message
created_at
```

### x_operations

```text
operation_name
query_id
features_json
field_toggles_json
variables_json
source
discovered_at
updated_at
```

### admin_audit_events

```text
id
admin_id
action
target_type
target_id
metadata_json
created_at
```

## Rollout Plan

### Stage 1: Internal

```text
Users: internal only
Accounts: 5-10
Requests/month: less than 10,000
Goal: validate endpoints and normalization
```

### Stage 2: Private Beta

```text
Users: 5-25 customers
Accounts: 25-50
Requests/month: 25,000-50,000
Goal: validate quotas, cache, account rotation
```

### Stage 3: Controlled Beta

```text
Users: 100-250 customers
Accounts: 100
Requests/month: 100,000-200,000
Goal: validate monitoring and support process
```

### Stage 4: Production Target

```text
Users: 2,000
Accounts: 300
Requests/month: 500,000
Goal: stable commercial operation
```

## Load Testing Plan

Test cases:

```text
1. 0.2 rps sustained baseline
2. 2 rps single-customer burst
3. 20 rps platform-wide burst
4. 100 concurrent customers requesting cached data
5. 100 concurrent customers requesting cache misses
6. 50 X accounts forced into cooldown
7. Redis unavailable
8. Postgres unavailable
9. X returns 429
10. X returns 401/403
11. Required operation missing
12. Transaction-header queue empty
```

Pass conditions:

```text
API remains responsive
Customer limits work
Quota limits work
Unhealthy accounts are avoided
Stale fallback works when possible
Readiness reports degraded state
No secrets appear in responses or logs
```

## Cost-Conscious Starting Setup

For early production, this is enough:

```text
1 small VPS or cloud app service for API + worker
Managed Redis small tier
Managed Postgres small tier
Object/private storage for encrypted account session backups
Cloudflare or equivalent for DNS/TLS/basic protection
```

Move to multiple API containers when:

```text
p95 latency is high
CPU is consistently above 60-70%
traffic grows beyond beta
you need zero-downtime deploys
```

## Non-Negotiables Before Selling

1. Customer API auth enabled.
2. Admin token strong and private.
3. Dashboard proxy locked down or disabled.
4. Redis and Postgres connected.
5. At least 200 healthy X accounts for full production.
6. Required operations available.
7. Cache hit rate measured.
8. Usage and quota tracking working.
9. No secrets in repository.
10. Legal/platform risk reviewed.

