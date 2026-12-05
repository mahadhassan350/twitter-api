# Local Operational Runbook

## Goal

Run the Node/Fastify API locally without Docker, validate the customer-facing endpoints, and onboard a small number of authorized X accounts before scaling toward the 300-account fleet.

Do not store X account passwords, cookies, `auth_token`, `ct0`, bearer tokens, or capture files in chat, source code, docs, or shell history.

## Local Runtime

Install dependencies:

```powershell
npm install
```

Run tests:

```powershell
npm test
```

Run the API in demo mode:

```powershell
$env:PORT="3000"
$env:UPSTREAM_PROVIDER="demo"
$env:API_AUTH_ENABLED="true"
$env:API_KEYS="customer1:local-dev-key:pro:10000:2592000:2"
$env:API_KEY_HASH_SALT="local-dev-salt-change-before-server"
$env:ADMIN_API_TOKEN="local-admin-token-change-before-server"
npm start
```

Check health:

```powershell
curl http://127.0.0.1:3000/health
curl http://127.0.0.1:3000/readiness
```

Call as a customer:

```powershell
curl -H "x-api-key: local-dev-key" "http://127.0.0.1:3000/search?q=test"
curl -H "x-api-key: local-dev-key" "http://127.0.0.1:3000/usage/me"
```

## Local X Account Onboarding

Start with 3-5 accounts. Do not start with 300.

### Option A: Automated Normal Login Flow

This uses ordinary login fields. It does not bypass CAPTCHA, 2FA, locked-account checks, phone checks, or other X security challenges. If a challenge appears, the script marks that account as failed and continues.

Create a local credential file:

```powershell
Copy-Item X_ACCOUNTS.example.json X_ACCOUNTS.local.json
```

Edit `X_ACCOUNTS.local.json` locally. This file is ignored by git.

Run the mini fleet bootstrap:

```powershell
$env:X_CREDENTIALS_PATH="X_ACCOUNTS.local.json"
$env:X_AUTO_PROFILE_ROOT="sessions/x-profiles"
$env:X_AUTO_CLEAN_PROFILES="false"
$env:X_OPERATION_DISCOVERY_ENABLED="true"
npm run bootstrap:x:accounts
```

The script writes the successful profile list to:

```text
sessions/x-profile-dirs.local.txt
```

Use those profiles:

```powershell
$env:X_BROWSER_PROFILE_DIRS = Get-Content sessions/x-profile-dirs.local.txt
$env:UPSTREAM_PROVIDER="x_graphql"
$env:ACCOUNT_STORE_PATH="sessions/accounts.json"
$env:OPERATION_STORE_PATH="sessions/x-operations.json"
npm run fleet:health
```

### Option B: Manual Browser Flow

Use this when the automated flow hits CAPTCHA, 2FA, or account verification.

```powershell
$env:X_BOOTSTRAP_PROFILE_DIR="sessions/x-profiles/account-1"
$env:X_BOOTSTRAP_BROWSER_CHANNEL="chrome"
npm run bootstrap:x
```

When Chrome opens:

1. Log in manually to the authorized X account.
2. Complete any email, phone, or 2FA challenge inside Chrome.
3. Wait for the script to capture the logged-in session.
4. Repeat with a new profile directory for each account:
   - `sessions/x-profiles/account-2`
   - `sessions/x-profiles/account-3`
   - and so on.

After accounts are created, run with the X GraphQL provider:

```powershell
$env:UPSTREAM_PROVIDER="x_graphql"
$env:API_AUTH_ENABLED="true"
$env:API_KEYS="customer1:local-dev-key:pro:10000:2592000:2"
$env:API_KEY_HASH_SALT="local-dev-salt-change-before-server"
$env:ADMIN_API_TOKEN="local-admin-token-change-before-server"
$env:ACCOUNT_STORE_PATH="sessions/accounts.json"
$env:OPERATION_STORE_PATH="sessions/x-operations.json"
$env:X_BROWSER_PROFILE_DIRS="sessions/x-profiles/account-1,sessions/x-profiles/account-2,sessions/x-profiles/account-3"
$env:X_OPERATION_DISCOVERY_ENABLED="true"
npm run fleet:refresh
npm run fleet:health
npm start
```

Readiness:

```powershell
curl http://127.0.0.1:3000/accounts/stats
curl http://127.0.0.1:3000/capabilities
curl http://127.0.0.1:3000/readiness
```

## Dashboard Proxy

In local development, `/dashboard/proxy` is enabled by default for convenience.

On a server with `NODE_ENV=production`, `/dashboard/proxy` is disabled unless:

```powershell
$env:DASHBOARD_PROXY_ENABLED="true"
```

When enabled in production, it requires:

```text
X-Admin-Token: <ADMIN_API_TOKEN>
```

## Production-Like Local Startup Check

To test production validation locally:

```powershell
$env:NODE_ENV="production"
$env:API_AUTH_ENABLED="true"
$env:API_KEY_HASH_SALT="replace-with-strong-random-secret"
$env:ADMIN_API_TOKEN="replace-with-strong-random-admin-token"
$env:REDIS_URL="redis://127.0.0.1:6379/0"
$env:POSTGRES_DSN="postgresql://user:password@127.0.0.1:5432/social_api"
$env:RETURN_RAW_PROVIDER_DATA="false"
npm start
```

If unsafe values are used, startup should fail.

## Server Deployment Later Without Docker

Recommended first server process manager:

```text
PM2
```

The server will need:

- Node.js
- npm dependencies installed
- Redis
- Postgres
- environment variables
- persistent `sessions/` storage outside source control
- logs
- firewall/TLS/reverse proxy
