# Andrew's follower-ID request — deployed production check

**Later multi-account check:** subsequent fresh requests for NASA, github and OpenAI passed at 100 IDs each but failed at 5,000 IDs with upstream HTTP 429. The single control success below does not establish full-batch reliability. See `andrew-multiaccount-check-2026-10-28.md` for the broader findings; those throttling failures must not be blamed on customer account IDs.

Checked 28 October 2026; main HTTP checks completed at 14:23:39 UTC (17:23:39 Istanbul).

The current deployed API container was running. These are production-origin HTTP checks with real X upstream requests. The RapidAPI browser session was signed out and no configured gateway test key was available, so the public gateway was not independently retested on this date. No server files, configuration, listing, or account authorizations were changed.

| Check | HTTP | Duration | Valid results | Upstream requests / reported billing units |
| --- | ---: | ---: | ---: | ---: |
| Andrew's exact body: user_id 987654321, followers, limit 5000 | 502 | 676 ms | None; `x_collection_unverified` | Not returned |
| Control: user_id 2244994945, followers, limit 100 | 200 | 845 ms | 100 distinct numeric IDs | 2 / 2 |
| Profile lookup for Andrew's ID | 502 | 194 ms | None; `x_identity_unverified` | Not returned |
| Control: user_id 2244994945, followers, limit 5000 | 200 | 41,457 ms | 5,000 distinct numeric IDs | 101 / 101 |

## Direct upstream explanation

An isolated read of the deployed batch GraphQL implementation returned a payload with top-level `data` for Andrew's ID, but no user result or timeline. A control call using the same existing implementation returned a `User` result and timeline instructions. No fake IDs or empty-success response was synthesized.

The batch profile mapping also omitted Andrew's requested ID. These observations support that this particular ID is not resolvable through the current provider; they do not establish whether the account is nonexistent, deleted, suspended, protected, or otherwise inaccessible. X supplied no explicit unavailability reason in the inspected payload.

Supplementary REST users/show and users/lookup diagnostics returned HTTP 403 for both the reported ID and known control and are not evidence that Andrew's account itself is forbidden. No 429 occurred in these checks. The precise cause of Andrew's earlier upstream HTTP 404 cannot be reconstructed from that error alone; today's exact request failed differently, with a missing user timeline.

## Customer test body

```json
{
  "user_id": "2244994945",
  "kind": "followers",
  "limit": 5000
}
```

Use the numeric X ID of the actual intended account for customer work. The value above is the successfully tested control account, not a substitute for Andrew's desired target. The error message currently fails to explain this distinction clearly. A successful control test demonstrates that the deployed 5,000-ID operation works for a resolvable account, not universal reliability for every account or continuous availability.
