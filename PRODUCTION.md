# Production deployment

The production stack runs immutable, non-root API and worker containers. Application source is copied into the image; only the encrypted runtime account and operation stores are mounted.

## 1. Rotate credentials

Rotate every Supabase and Upstash credential that has appeared in logs, chat, screenshots, or shell history. Store the replacements only in the server secret manager or `.env.production`, never in the image or repository.

## 2. Prepare the server

Install Docker Engine with Compose v2. Put the project behind a TLS reverse proxy such as Cloudflare plus Caddy or Nginx. Port 3000 binds to localhost only and must not be exposed directly.

Create the runtime data directory and seed it from the validated stores:

```powershell
New-Item -ItemType Directory -Force production-data
Copy-Item sessions/accounts.json production-data/accounts.json
Copy-Item sessions/x-operations.json production-data/x-operations.json
Copy-Item .env.production.example .env.production
```

On Linux, make both JSON files writable by container UID 1000 and readable only by the deployment account.

## 3. Configure secrets

Fill `.env.production`. Required values are `ADMIN_API_TOKEN`, `API_KEY_HASH_SALT`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, and the Upstash TLS `REDIS_URL`. Production validation refuses unsafe defaults, disabled API authentication, missing Redis/database configuration, personal Supabase access tokens, and raw-provider responses.

## 4. Validate and start

```powershell
docker compose --env-file .env.production -f docker-compose.production.yml config
docker compose --env-file .env.production -f docker-compose.production.yml build --pull
docker compose --env-file .env.production -f docker-compose.production.yml up -d
docker compose --env-file .env.production -f docker-compose.production.yml ps
```

The API is healthy only when `/readiness` reports loaded accounts and operations. Docker restarts unhealthy process exits automatically; the reverse proxy should remove the instance when its health check fails.

## 5. Verify before traffic

Run the 10-RPS five-minute test from a separate machine, verify at least 98% success and acceptable P95 latency, then issue customer API keys through the admin API. Start public limits at 5–8 RPS total until production telemetry establishes a higher safe limit.

Back up Supabase and `production-data` daily. Alert on readiness failure, 401/403/429 growth, account count, P95 latency, error rate, Redis capacity, and quota-write failures.

## Transaction-header failures on search and replies

`SearchTimeline` and `UserTweetsAndReplies` require a fresh X client transaction ID. The local generator now loads X's authenticated web shell using an account already present in `production-data/accounts.json`. X's logged-out shell no longer contains the required ondemand script. The optional browser-capture fallback needs a reachable Chrome debugging endpoint; the default `127.0.0.1:9222` is not present inside the production API container unless a browser service has been configured there.

After deploying the current image, check `/readiness` and inspect the `transaction_headers` queues: `localGenerator.successes` should increase when search or replies is requested, `localGenerator.lastError` should be null, and the call should no longer return `internal_error`. `/endpoint-readiness` shows the latest status for each operation. If both the generator and browser fallback are unavailable, protected routes now return `503 transaction_header_unavailable` instead of an unexplained 500. Do not publish an invented 200 response as an example for a failing operation.
