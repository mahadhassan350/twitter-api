# Search telemetry follow-up — interrupted measurement window

Measured at 2026-10-25T23:18:38.558Z (2026-10-26 Istanbul).

The production snapshot completed successfully. It reported:

- Expected metrics start: 2026-10-24T21:57:05.016Z.
- Actual metrics start: 2026-10-25T22:58:26.864Z.
- Current uptime: 1,211 seconds, approximately 20 minutes.
- Search-specific snapshot counters and latencies: empty.

The batch-endpoint deployment recreated the API and reset its process-local
telemetry. Therefore this is not the requested original 24-hour observation
window. Empty counters do not establish traffic volume or service quality for
the lost window, and no search latency improvement or regression can be
inferred. The five initial smoke requests cannot be compared or subtracted
from the replacement process as though it were the original process.

No search requests were issued and no production configuration was changed
for this follow-up. The obsolete scheduled follow-up was deleted because its
specific original measurement window can no longer be evaluated from the
current live counters. Any new observation would need an explicitly defined
replacement window; no replacement monitor was created automatically.
