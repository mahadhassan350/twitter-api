// Run once inside the existing production API container. One bounded read
// request only; never print credentials, X account IDs, user data, or queries.
const origin = 'http://127.0.0.1:3000';
const ready = await fetch(`${origin}/readiness`, { signal: AbortSignal.timeout(10000) });
const readiness = await ready.json();
const secret = process.env.RAPIDAPI_PROXY_SECRET;
if (!secret) throw new Error('RapidAPI proxy secret is unavailable in this container.');
const requestedCount = Number(process.env.BATCH_SMOKE_COUNT || 20);
if (![20, 100, 1000].includes(requestedCount)) throw new Error('Unsupported bounded smoke count.');
const kind = process.env.BATCH_SMOKE_KIND || 'followers';
if (!['followers', 'following'].includes(kind)) throw new Error('Unsupported smoke endpoint.');
const started = performance.now();
const response = await fetch(`${origin}/user/${kind}-ids?user_id=2244994945&count=${requestedCount}`, {
  headers: { 'x-rapidapi-proxy-secret': secret, 'x-rapidapi-user': 'codex-batch-smoke' },
  signal: AbortSignal.timeout(30000)
});
const elapsed = Math.round(performance.now() - started);
let payload;
try { payload = await response.json(); } catch { payload = null; }
const ids = payload?.data?.ids;
const result = {
  measured_at: new Date().toISOString(),
  upstream_provider: readiness.provider,
  available_upstream_accounts: readiness.accounts,
  old_id_kind: kind,
  old_ids_status: response.status,
  old_ids_requested_count: requestedCount,
  old_ids_duration_ms: elapsed,
  old_ids_count: Array.isArray(ids) ? ids.length : null,
  old_ids_all_numeric: Array.isArray(ids) ? ids.every((id) => /^[0-9]+$/.test(String(id))) : null,
  old_ids_cache: payload?.meta?.cache || null,
  old_ids_error_code: payload?.error?.code || null
};
process.stdout.write(`${JSON.stringify(result)}\n`);
