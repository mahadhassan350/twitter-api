# Social Data API — Node.js quickstart

Requires Node.js 18 or newer.

```powershell
$env:RAPIDAPI_KEY="your_key"
node index.mjs
```

The example fetches a public profile and performs a search concurrently. It does not
log or persist the API key.

## Audit every endpoint like a marketplace customer

From the repository root:

```powershell
$env:RAPIDAPI_KEY="your_key"
npm run test:rapidapi:customer
```

This sends one request to every published endpoint and writes a detailed report to
`reports/rapidapi-customer-audit.json`. It treats a response as successful only when
it contains substantive data, not merely a 2xx status or an `ok`/`accepted` value.

To use the full Basic plan request budget (100 by default), rotating across the 55
endpoints after the first complete pass:

```powershell
$env:RAPIDAPI_KEY="your_key"
npm run test:rapidapi:exhaust
```

Override the known plan budget with `RAPIDAPI_REQUEST_BUDGET`. The runner stops early
when RapidAPI returns a quota-exhausted response and never prints or stores the key.

## Sustained fair-load simulation

The load mode launches requests at a fixed rate even when earlier calls are still in
flight. It rotates through every endpoint in OpenAPI order so each endpoint receives
nearly the same number of calls. Required examples are checked for missing values,
placeholders, malformed URLs, usernames, and numeric IDs before any request is sent.

```powershell
$env:RAPIDAPI_KEY="your_key"
$env:RAPIDAPI_REQUESTS_PER_SECOND="2"
$env:RAPIDAPI_LOAD_REQUESTS="100000"
npm run test:rapidapi:load
```

At two requests per second, 100,000 requests take about 13 hours 53 minutes. For a
one-minute diagnostic covering every endpoint at least once, set
`RAPIDAPI_LOAD_REQUESTS=120`. The JSON report includes overall and per-endpoint
latency percentiles, meaningful-response counts, HTTP failures, payload failures,
and quota errors.

`/media/download` is skipped by default because its expected response is an HTTP
redirect to the media CDN. Set `RAPIDAPI_SKIP_PATHS` to a comma-separated list to
change the exclusions, or to a single space to include every published endpoint.
