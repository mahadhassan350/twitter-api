# RapidAPI provider connection

## Request flow

Customer -> RapidAPI Runtime -> this API -> cache/upstream providers

Customers authenticate to RapidAPI with `X-RapidAPI-Key` and
`X-RapidAPI-Host`. RapidAPI validates their subscription and forwards the
request to this service. This service does not validate the customer's
RapidAPI key. It validates the private `X-RapidAPI-Proxy-Secret` that RapidAPI
adds between its runtime and the provider origin.

## Information RapidAPI needs from us

1. A public HTTPS base URL, for example `https://api.example.com`.
2. The RapidAPI-specific OpenAPI 3.0.2 document from
   `openapi.rapidapi.json`, or endpoints entered
   manually in Provider Studio.
3. A health-check endpoint: `GET /health`.
4. Plan names, monthly quotas, rate limits, and prices.
5. API name, descriptions, category, logo, support contact, terms, and privacy
   policy.

Do not give RapidAPI the Supabase, Redis, X account, admin, or server secrets.

## Provider Studio configuration

1. Create the API in RapidAPI Provider Studio.
2. Set its base URL to the public HTTPS origin.
3. Import `openapi.rapidapi.json`. It intentionally omits the direct
   `x-api-key` scheme, because RapidAPI supplies consumer authentication.
4. Use the default RapidAPI authentication. Do not require this project's
   `x-api-key` from RapidAPI customers.
5. Create BASIC/PRO/ULTRA/MEGA or CUSTOM plans and configure their quotas.
6. Open the API's Security/Gateway firewall settings and copy its unique
   proxy secret.
7. Put that secret only in the server environment as
   `RAPIDAPI_PROXY_SECRET`.

## Server environment

```dotenv
NODE_ENV=production
RAPIDAPI_MODE=true
RAPIDAPI_PROXY_SECRET=<copy from RapidAPI Provider Studio>
RAPIDAPI_CUSTOM_PLAN_ID=rapidapi_500k
RATE_LIMIT_MAX=120
RATE_LIMIT_WINDOW=1 minute
```

RapidAPI subscription headers map as follows:

| RapidAPI value | Internal plan |
| --- | --- |
| BASIC | basic |
| PRO | rapidapi_pro_200k |
| ULTRA | rapidapi_ultra_500k |
| MEGA | rapidapi_mega_1500k |
| CUSTOM | rapidapi_500k |

Override the mapping, if needed, with:

```dotenv
RAPIDAPI_PLAN_MAP_JSON={"BASIC":"basic","PRO":"rapidapi_500k"}
```

## Verification

First confirm that direct access is rejected:

```bash
curl -i "https://api.example.com/search?q=openai"
```

It should return `403 invalid_rapidapi_proxy_secret`.

Then use RapidAPI's Test Endpoint button. A successful response proves the
runtime is forwarding the proxy secret, user identity, and subscription.
The response includes `x-customer-id` and `x-plan` for diagnosis.

Finally, call the RapidAPI public hostname using a subscribed application's
`X-RapidAPI-Key` and the API's `X-RapidAPI-Host`. Never send the provider proxy
secret from client code.

## Ownership of authentication and billing

RapidAPI validates consumer keys, subscriptions, plan quotas, and marketplace
billing. This service validates that traffic came through RapidAPI, assigns a
stable internal customer identity from `X-RapidAPI-User`, applies an additional
per-customer safety rate limit, records metrics, and serves the request.
