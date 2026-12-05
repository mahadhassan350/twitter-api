# Batch reliability improvement — production release, 28 October 2026

Release: `batch-reliability-20261028-151000`.
Activated at 15:09:03 UTC / 18:09:03 Istanbul.
Image: `sha256:520cc8185831157b7dc2a35e4bbecea013a389f8adc5ec7f3823f469cb3c0be1`.

## Changed behavior

- Batch Followers/Following data requests are serialized and paced at one start per second by default. One ID collection is admitted at a time per API process; other batch read operations retain the existing general admission limit.
- An upstream 429 establishes a batch-operation cooldown based on Retry-After/reset metadata, with a 60-second fallback. Queued collection calls do not immediately send another X request during that cooldown. The implementation does not rotate accounts to retry a throttled page.
- Interrupted collections preserve verified IDs and the unfinished pagination position. The non-200 response provides `Retry-After`, retry metadata, `error.resume_cursor`, `error.collected_count`, and `error.progress_saved`. Resume by supplying that cursor with the same account, kind and requested limit after the retry time. State is customer-bound; another customer cannot use the token.
- The request/time budget also pauses with a non-200 response and a continuation when progress exists. No partial data is returned as a complete successful 5,000-ID batch.
- The shared remote cache was observed rejecting commands with `ERR max requests limit exceeded`, limit/usage 500,000. ID collection no longer issues thousands of optional full-profile cache writes. Explicit profile lookups use bounded local caching; new batch continuation/cooldown state is stored atomically in the existing host's persistent `/data/batch-x-state` directory.
- The persistent state directory was verified mode 0700; files are created mode 0600. New state survives API-container replacement. Separate hosts require a shared volume or a different shared state backend. The exhausted remote-cache allowance itself was not upgraded or restored; original shared-cache consumers were not changed.

## Verification

132 unit/regression tests passed, including a 5,000-ID HTTP collection interrupted after 2,000 IDs and resumed to exactly 5,000 unique IDs, cursor/customer isolation, concurrent collection admission, cooldown timing, storage restart/expiry, atomic writes, quota metadata and the original endpoint regressions.

Fresh live full collections on the staged batch implementation:

| Account | HTTP | Verified unique IDs | Duration | Upstream calls / billing units |
| --- | ---: | ---: | ---: | ---: |
| NASA | 200 | 5,000 | 106.482 s | 107 / 107 |
| GitHub | 200 | 5,000 | 100.998 s | 101 / 101 |
| OpenAI | 200 | 5,000 | 100.034 s | 100 / 100 |

The final image also includes tested expiry-maintenance hardening and bounded error-source logging. After activation, all three accounts passed fresh 100-ID requests through the production public HTTPS origin, each with two actual upstream calls. A final full OpenAI request through that HTTPS origin returned 5,000 distinct numeric IDs in **99.426 seconds**, reporting 100 upstream requests, 100 billing units and `X-Billing-Units: 100`.

A cursor created on staging before activation was successfully resumed on production after replacement of the API container, yielding the next saved ID with zero additional X requests and the existing minimum one billing unit. The opaque token and returned IDs were not printed or included here.

Other production smoke checks passed:

- Full-profile lookup: two requested profiles returned with matching IDs and numeric follower/following counts, HTTP 200, two upstream calls / two billing units.
- Relationship lookup: two requested relationships returned explicit following/followed-by boolean flags, HTTP 200, two upstream calls / two billing units.
- All five existing search routes returned nonempty collections with `meta.cache: bypass`.
- API container health is healthy. The worker was not restarted. Checksums of the main server and all eight original route modules match the pre-release image. Only four batch-specific files were overlaid onto the exact previous production image.

## Important limits and Andrew's account ID

These are sampled live validations, not a continuous-availability guarantee or a controlled proof of a percentage reliability/latency improvement. Pacing deliberately increases full-collection latency to approximately 100–110 seconds in these samples. Clients should allow about 180 seconds for a large request. X can still throttle; customers must follow retry timing and resume interrupted collections.

The RapidAPI browser session was signed out. The public production HTTPS origin and billing metadata were verified; a new authenticated RapidAPI-gateway quota-deduction check was not possible in this run. The existing charging policy is unchanged: successful calls bill current-request X data calls (minimum one); 4xx have the previously observed one-unit minimum; 5xx bill zero. Saved IDs from an earlier interrupted call do not cause those same upstream calls to be repeated or newly counted on resume. Error calls retain the existing billing policy.

Andrew's exact original request for `987654321` was rechecked against production HTTPS after release. It still returned HTTP 502 `x_collection_unverified`: X returned no requested account timeline. The implementation does not invent data or assert that this necessarily means a nonexistent account. His intended X username is needed to investigate or correct that ID. The deployment fixes batch orchestration/cache coupling, not an unverified upstream identity.

## Operation and rollback

Backups and the previous immutable image are retained under `/opt/twitter-api/backups/batch-reliability-20261028-151000` and `social-data-api:pre-batch-reliability-20261028-151000`.

The temporary staging containers were removed; backup images/source were retained. No prices, customer account connections, original endpoint definitions, shared cache configuration or worker configuration changed.

Rollback helper: `scripts/deployBatchReliability.ps1 -Mode Rollback -Release batch-reliability-20261028-151000`.
Structured redacted evidence is in `batch-reliability-release-2026-10-28.json`.
