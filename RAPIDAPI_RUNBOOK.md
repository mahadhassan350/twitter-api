# RapidAPI Operational Runbook

## Account Wiring

Do not put upstream account credentials in chat, source control, or docs.

Keep local credentials in:

```text
X_ACCOUNTS.local.json
```

Bootstrap accounts:

```powershell
$env:X_CREDENTIALS_PATH="X_ACCOUNTS.local.json"
$env:X_AUTO_PROFILE_ROOT="sessions/x-profiles"
$env:X_AUTO_CLEAN_PROFILES="false"
$env:X_OPERATION_DISCOVERY_ENABLED="true"
npm run bootstrap:x:accounts
```

This writes:

```text
sessions/accounts.json
sessions/x-profile-dirs.local.txt
sessions/x-operations.json
```

Treat `sessions/` as secret production state.

## RapidAPI Mode

RapidAPI handles public subscription, payment, and marketplace rate limits. The API validates that requests came through RapidAPI by checking `x-rapidapi-proxy-secret`.

Production environment:

```env
NODE_ENV=production
PORT=3000
UPSTREAM_PROVIDER=x_graphql

RAPIDAPI_MODE=true
RAPIDAPI_PROXY_SECRET=<secret configured in RapidAPI>
API_AUTH_ENABLED=true

REDIS_URL=redis://...
# Choose one database connection method:
POSTGRES_DSN=postgresql://...
# Or use Supabase REST with a project secret/service-role key (never an sbp_ personal token):
# SUPABASE_URL=https://<project-ref>.supabase.co
# SUPABASE_SECRET_KEY=<project-secret-key>
CUSTOMER_DB_ENABLED=true
API_KEY_HASH_SALT=<long random secret>
ADMIN_API_TOKEN=<long random secret>

ACCOUNT_STORE_PATH=sessions/accounts.json
OPERATION_STORE_PATH=sessions/x-operations.json
X_BROWSER_PROFILE_DIRS=<comma-separated profile dirs from sessions/x-profile-dirs.local.txt>

X_ACCOUNT_MIN_INTERVAL_MS=1000
X_ACCOUNT_ACQUIRE_TIMEOUT_MS=10000
X_ACCOUNT_MAX_FAILURES=5
X_ACCOUNT_RATE_LIMIT_COOLDOWN_MS=300000
X_ACCOUNT_AUTH_FAILURE_COOLDOWN_MS=1800000
X_ACCOUNT_FAILURE_COOLDOWN_MS=60000

RATE_LIMIT_MAX=60000
RATE_LIMIT_WINDOW=1 minute

RETURN_RAW_PROVIDER_DATA=false
DASHBOARD_PROXY_ENABLED=false
```

## RapidAPI Plan

Create a RapidAPI plan that matches:

```text
500,000 requests/month
2 requests/second
```

The local plan catalog includes `rapidapi_500k` for internal display/reference.

RapidAPI should be the public quota gate. Keep the public plan at or below the account-pool miss capacity. With `X_ACCOUNT_MIN_INTERVAL_MS=1000`, each healthy upstream account contributes about one uncached upstream request per second. Cache hits do not consume an upstream account slot.

For a live-only product, set `READ_THROUGH_CACHE_ENABLED=false` and set `CAPACITY_CACHE_HIT_RATE=0` when running the planner. This bypasses stored and stale responses; it retains only in-flight request coalescing for identical requests arriving at the same moment.

Estimate the current pool before launch:

```powershell
$env:CAPACITY_TARGET_USERS="300"
$env:CAPACITY_CACHE_HIT_RATE="0.8"
$env:CAPACITY_REQUESTS_PER_USER_PER_MINUTE="1"
$env:RAPIDAPI_PLAN_RPS="2"
npm run capacity:plan
```

For 300 users, the comfortable target is:

```text
target_miss_rps = users * requests_per_user_per_minute / 60 * (1 - cache_hit_rate)
target_miss_rps <= healthy_accounts * 1000 / X_ACCOUNT_MIN_INTERVAL_MS
```

Examples:

```text
16 accounts at 1000 ms/account = about 16 uncached requests/second
300 users at 1 request/minute and 80% cache hit rate = about 1 uncached request/second
300 users at 10 requests/minute and 80% cache hit rate = about 10 uncached requests/second
300 simultaneous cold misses need queue/timeout capacity, not just average RPS
```

## First Launch Account Math

Healthy accounts at `X_ACCOUNT_MIN_INTERVAL_MS=1000` provide roughly:

```text
healthy_accounts upstream requests/second
healthy_accounts * 2.592M upstream requests/month
```

Set RapidAPI plan limits conservatively until the account pool, transaction-header queues, and cache hit rate are proven under load.

## Per-Account Capacity Probe

The pool normally rotates sessions, so use the dedicated probe before changing the per-account pacing assumption. It scopes the running process to one stored account, disables response caching, raises only the local Fastify limiter, and stops at the first 401, 403, or 429 response.

```powershell
$env:UPSTREAM_PROVIDER="x_graphql"
$env:ACCOUNT_CAPACITY_PROBE_STAGES="1x30,2x30,4x30,6x30"
$env:ACCOUNT_CAPACITY_PROBE_ACCOUNT_OFFSET="0"
npm run test:account-capacity
```

Each stage is `requests_per_second x duration_seconds`. A passing short probe is an observed burst ceiling only, not a durable rate guarantee. Repeat it with a representative endpoint and multiple accounts, allowing cooldown time between runs. Only test accounts and upstream access you are authorized to use.

When an upstream 429 response includes `x-rate-limit-reset`, the account pool keeps that account out of rotation until the stated reset time. Without that header, it uses `X_ACCOUNT_RATE_LIMIT_COOLDOWN_MS`.

## Health Checks

After bootstrapping:

```powershell
$env:UPSTREAM_PROVIDER="x_graphql"
$env:ACCOUNT_STORE_PATH="sessions/accounts.json"
$env:OPERATION_STORE_PATH="sessions/x-operations.json"
$env:X_BROWSER_PROFILE_DIRS = Get-Content sessions/x-profile-dirs.local.txt
$env:ACCOUNT_HEALTH_REQUESTS="20"
npm run fleet:health
```

Runtime checks:

```powershell
curl http://127.0.0.1:3000/health
curl http://127.0.0.1:3000/readiness
curl http://127.0.0.1:3000/accounts/stats
curl http://127.0.0.1:3000/capabilities
```
