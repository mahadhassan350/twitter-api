# Live RapidAPI proportional quota proof — 26 October 2026

Target: `twitter-x-api8.p.rapidapi.com` through the public RapidAPI gateway.

## Verified result

| Request | HTTP | Requested / returned | Upstream calls | Billing body | Billing header | RapidAPI quota change | Latency |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `POST /batch/follow-ids` | 200 | 10 / 10 IDs | 1 | 1 | 1 | 199,442 → 199,441 (**−1**) | 934 ms |
| `POST /batch/relationships` | 200 | 10 / 10 relationships | 10 | 10 | 10 | 199,441 → 199,431 (**−10**) | 747 ms |

The relationship response also contained explicit boolean `following` and `followed_by` values for all ten requested targets.

**Conclusion:** proportional billing is active in production. Each successful batch deducted exactly the number of actual upstream calls reported by the endpoint.

This was a bounded functional check, not a load test. A read-only capability request established the starting quota. No production configuration was changed. No credentials, returned account IDs, customer identities, queries, or raw response bodies are included in this report.
