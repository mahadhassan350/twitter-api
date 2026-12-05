# Timeline availability incident — 31 October 2026 (Europe/Istanbul)

**Status: capacity shortfall remains unresolved.** Handling mitigations are deployed; they do not add upstream capacity.

## Customer report

The customer reported 5,370 requests in one hour and 2,170 HTTP 503 failures (40.4%). Their screenshot shows /user/timeline failures near 5,030 ms on 30 October at 18:09; the screenshot does not state its timezone. That delay matches the configured 5,000 ms account-acquisition timeout.

## Confirmed production evidence

Since 2026-10-30T00:46:25.452Z, cumulative /user/timeline counters recorded 5,174 HTTP 200 responses, 2,504 HTTP 503 responses and 2 HTTP 502 responses. The 503 error counters contain 2,324 account_pool_exhausted failures and 180 upstream_rate_limited failures. These are whole-runtime counts, not the customer's exact reported hour.

All 16 active accounts had observed UserTweets rate records with limit=50 and observed windows of 899–900 seconds. Assuming independent healthy quotas, the theoretical shared allowance is 16 × 50 × 4 = **3,200 calls/hour**, about **0.89/second**. The customer's demand was about **1.49/second**, and their reported successes equal 3,200. This strongly corroborates insufficient upstream capacity; it does not establish an exact per-request correlation.

Metrics used a customer identifier different from the displayed name, and retained request logs begin at 2026-10-31T14:00:07.309Z. Therefore the 30 October screenshot hour could not be matched to individual origin records. Do not claim all 2,170 particular failures were individually traced.

## Mitigations actually deployed

- Stop selecting an operation's account after its response reports zero remaining allowance, until the advertised reset. A successful final call stays successful; the account remains usable for other operations.
- Keep HTTP 503 on actual capacity failures and return a safe explanation instead of a generic internal-server-error message.
- Include Retry-After and retry_at when a reset time is known.

**181 regression tests passed.** Tests verify the successful final quota unit, operation-specific blocking, no extra known-over-budget upstream call, genuine 503 handling, and retry guidance. Two fresh staging reads and two fresh RapidAPI gateway reads passed. Those are regression checks, not a sustained-load capacity benchmark.

No response caching was enabled. No customer subscription quota, price, access control or request limit was changed. No additional upstream capacity was provisioned. The separate previously reported Redis command-allowance issue was not remediated by this change.

## What is required to resolve availability

The service needs authorized upstream allowance for **at least 5,370 successful timeline calls/hour for this customer alone**, plus headroom for retries and other users. At the currently observed 200/hour per independent quota bucket, the arithmetic minimum is 27 such buckets with zero headroom. That is a capacity equivalence, not a guarantee that adding accounts alone is an appropriate or sufficient solution. A suitable authorized higher-throughput source and sustained validation are required.

A correct API response in a one-off test cannot establish this throughput. Keep the incident open; do not tell the customer it is fixed or promise an unverified completion time.
