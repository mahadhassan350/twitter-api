# Batch routes and weighted Requests quota — production deployment

Date: 2026-10-26 Istanbul (2026-10-25 UTC).

## Deployed scope

Four new POST operations are deployed and published to RapidAPI's existing
v1 listing. The definition contains 59 paths: the existing 55 plus these four:

- `/batch/follow-ids`
- `/batch/users-by-ids`
- `/batch/relationships`
- `/account/follow-action`

They use ordinary API/RapidAPI authentication; no dedicated-customer gate
was introduced. Follow/unfollow requires provisioned customer authorization.
No real follow/unfollow was performed or claimed verified.

The final API image is `social-data-api:batch-weighted-20261025-225600`.
The previous image, source files, environment and proxy configuration are
retained under `/opt/twitter-api/backups/batch-weighted-20261025-225600`.
An earlier pre-batch rollback image and backup are also retained under the
`batch-weighted-20261025-223600` release.

Only the API service was recreated. The existing worker stayed running.
The eight original route modules match the unchanged production baseline.
The only shared server registration change adds the new route plugin.
The release definition was built by retaining all 55 original deployed path
objects exactly, including existing examples, and adding four path objects.
Plan prices, monthly limits and the old 55 endpoint charging policy were not
changed. The publicly visible plan limits remain 1,000 / 500,000 / 2,000,000 /
3,800,000 units per month.

## Billing policy and live evidence

A successful new batch returns `upstream_requests` and `billing_units`, plus
`X-Billing-Units`. It sends `X-RapidAPI-Billing: Requests=N`, where N is
actual X data requests, including bounded retries, minimum one service unit.
Discovery HTML/JavaScript fetches are not counted as X data requests.
Profile/cursor reuse without an upstream data call costs one service unit.
A fresh official-provider actor verification is counted once; its reuse is
not charged again.

The following checks were made through the real public RapidAPI Playground,
not merely through the origin and not against a mock. Balances below are
Requests units for the same testing subscription; they are not customer
identifiers or API keys.

| Gateway check | Actual X data requests | Response | Requests before | Requests after | Deduction |
| --- | ---: | --- | ---: | ---: | ---: |
| Uncached profile batch | 2 | 200, billing_units=2 | 199,921 | 199,919 | 2 |
| 100 follower IDs | 2 | 200, 100 IDs | 199,919 | 199,917 | 2 |
| 100 relationship pairs | 100 | 200, 100 verified pairs | 199,917 | 199,817 | 100 |
| Missing customer X authorization | 0 | 409 | 199,817 | 199,816 | 1 |
| Missing-profile upstream verification failure | 1 | 502 | 199,816 | 199,816 | 0 |
| Full 5,000 follower-ID collection | 105 | 200, 5,000 IDs, billing_units=105 | 199,816 | 199,711 | 105 |

The 100-relationship response took 6,756 ms through the gateway. The 100-ID
response took 1,945 ms; the second uncached two-profile response took 752 ms.
The final full 5,000-ID gateway request took 47,437 ms and deducted exactly
105 units. These are single observations, not latency p95 or performance
guarantees.

The saved response shows count=5,000 and an ID array with 5,000 entries.
`complete:false` means more IDs exist beyond this batch, not that the
5,000-ID request failed. The customer-bound next_cursor continues the list.
The screenshot is `batch-weighted-5000-live-proof-2026-10-26.png`.

**Important correction:** RapidAPI did not honor a zero override on the live
409 response. Therefore all 4xx responses now honestly report the observed
one-unit minimum; 5xx responses report zero. The public README and new
operation descriptions were corrected. Do not claim that all failed calls
are free. RapidAPI documents that responses of 500 and above are not counted:
[Custom quotas](https://docs.rapidapi.com/v2/docs/custom-quotas).

The gateway substituted a generic 'API is unreachable' body for the 502.
The origin was healthy and independently returned `x_identity_unverified`
with X-Billing-Units=0; two observed identity-lookup calls (gateway and direct
verification) received upstream HTTP 200. This is a gateway error-body
substitution, not evidence that the API host was down.

The same proportional rule emits Requests=104 for a successful batch that
uses 104 data requests. HTTP wiring for that value is tested locally. The
live gateway specifically verified values two, 100 and 105, including a full
5,000-ID request. The charge is dynamic, not fixed at 100 or 104. No
additional local quota ledger double-charges RapidAPI
traffic. Direct non-RapidAPI key accounting was not changed.

## Production safety and verification

- Final automated regression suite: 120 passed, zero failures.
- Synthetic web-engine HTTP concurrency test: 100/100 verified responses,
  including IDs, profile ordering, relationship ordering and billing headers.
  This is synthetic validation, not sustained production load evidence.
- Initial isolated staging HTTP checks returned real data for ID collection,
  100 profiles and five relationship pairs. Authentication and invalid inputs
  were rejected. The first staging billing policy was later corrected to
  match the actual 4xx gateway behavior described above.
- Production health/readiness returned 200 after deployment. A representative
  original profile route returned a real profile, with no new weighted header.
- Source and image backups were made before each activation.

Production batch admission is limited to two concurrent batches per process.
Original routes keep their existing 65-second reverse-proxy timeout. Only
new batch/account paths receive a 175-second origin-proxy timeout. RapidAPI's
configured proxy timeout was increased from 60 to 180 seconds, without
changing authentication, threat protection or schema-validation settings.
Final post-correction checks confirmed invalid input returns 400/one unit,
an unconnected account action returns 409/one unit without performing an X
write, and readiness returns 200. Temporary staging containers were removed;
their images and release backups remain available. No production data volume
was removed.

## Operational limitations observed, not hidden

An initial full 5,000-ID request through production HTTPS failed after
48,892 ms with genuine upstream rate limiting. The associated observation
contained 99 successful page responses, one transient 404/retry, and one
429. It returned a non-200 failure, not an empty successful result. Its
per-account allowance headers do not prove the precise cause of that 429;
do not conclude it was customer input, a specific account, or an IP limit.

A later staging smoke check also encountered two upstream 404s and correctly
returned 503 after its bounded retry. The underlying service code was the
same as the previously successful release; the subsequent correction only
changed 4xx billing metadata. No rate-limit/access-denial bypass was added.

After the earlier cooldown, a single final full collection through RapidAPI
succeeded: 5,000 IDs returned, 105 upstream data requests, 105 quota units
deducted. This resolves the end-to-end full-batch verification gap, but does
not erase the observed intermittent 404/429 failures or establish an SLA.

The earlier isolated real-data proof remains valid evidence that the read
workloads can work: 5,000 followers in 51 seconds/104 data requests, 5,000
following IDs in 46 seconds/100 requests, 100 full profiles cold in 1.8
seconds/two requests, and 100 pairs in 6.3 seconds/100 requests. It does not
prove every production request succeeds. See the separate pre-deployment
validation report for that evidence.

Still outstanding: a real customer-authorized follow/unfollow test, secure
self-service OAuth lifecycle, controlled sustained mixed-load capacity
testing, and the gateway hard-limit boundary with weighted usage. No quota
was exhausted, subscription purchased, or public pricing changed for these
tests. The deployment is not a claim that all four requirements are fully
verified or that the web-session upstream is continuously available.
