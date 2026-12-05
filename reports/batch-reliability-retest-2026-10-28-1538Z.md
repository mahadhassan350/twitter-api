# Production batch retest — 28 October 2026

Fresh production HTTPS collections completed at 2026-10-28T15:43:56.386Z (18:43:56 Istanbul).

The running image matched the deployed batch reliability release and was healthy at the start. No code, configuration, listing, account authorizations or pricing changed during this retest. Requests used the production public HTTPS origin, not local test data or mocks. The RapidAPI authenticated gateway was not retested; the browser session remains signed out.

## Fresh full collections

Every request started without a continuation cursor. The returned body was checked for exactly 5,000 distinct numeric follower IDs. Successful responses reported live upstream calls and Cache-Control: no-store, max-age=0.

| Account | HTTP | Unique IDs | Duration | Upstream calls | Billing units |
| --- | ---: | ---: | ---: | ---: | ---: |
| NASA | 200 | 5,000 | 106.572 s | 107 | 107 |
| github | 200 | 5,000 | 100.763 s | 101 | 101 |
| OpenAI | 200 | 5,000 | 99.634 s | 100 | 100 |

All three completed on their first attempt without a pause or a resumed request. There were no public HTTP 429 or server errors in those three samples. The reported billing units matched X-Billing-Units and upstream calls; no new actual RapidAPI quota-deduction measurement was made because these were direct-origin HTTPS requests.

## Andrew's exact request

His original body with user_id 987654321, followers and limit 5000 was rechecked after the three collections finished. It returned HTTP 502 in 317 ms, code x_collection_unverified: “X did not return the requested account timeline.”

That is still a failure. These results cannot be described as a complete resolution of Andrew's specific request. X did not provide a requested account timeline, and the intended X username is needed to investigate the account identity/access issue. The endpoint did not invent an empty successful response.

## Runtime evidence and limits

The redacted snapshot at 2026-10-28T15:44:19.188Z showed 16 loaded accounts, zero accounts with a last status of 429, and no active follower cooldowns. The Followers upstream counter contained 415 HTTP 200 responses and no recorded HTTP 429 entries since this API process started at 2026-10-28T15:09:04.328Z. These are process-wide cumulative observations, not a controlled before/after reliability comparison or a guarantee that future X throttling cannot occur.

The newly deployed large-batch implementation passed this repeat sample. X rate limits still apply, and retry/resume behavior remains necessary. The shared remote-cache command allowance was not upgraded or reset in this task. No credentials, customer identities, returned follower IDs, opaque cursors, raw X payloads or unfiltered metrics were saved in this report.

