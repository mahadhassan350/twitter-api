// Summarize search status metrics without logging customer IDs or response data.
const response = await fetch('http://127.0.0.1:3000/metrics', { signal: AbortSignal.timeout(15_000) });
if (!response.ok) throw new Error(`Metrics HTTP ${response.status}`);
const snapshot = await response.json();
const groups = {};
for (const [key, count] of Object.entries(snapshot.counters || {})) {
  if (!key.startsWith('http_requests_total{') || !/route=\/search[,}]/.test(key)) continue;
  const customer = /customer=([^,}]+)/.exec(key)?.[1] || 'anonymous';
  const status = /status=([^,}]+)/.exec(key)?.[1] || 'unknown';
  const kind = /(?:internal|probe|audit|test|verification|diagnostic|load|documentation)/i.test(customer)
    ? 'internal_test_or_audit'
    : customer === 'anonymous' ? 'anonymous'
      : customer.startsWith('rapidapi:') ? 'rapidapi_customer_or_owner' : 'other_authenticated';
  groups[kind] ||= {};
  groups[kind][status] = (groups[kind][status] || 0) + count;
}
console.log(JSON.stringify({ measured_at: new Date().toISOString(), metrics_started_at: snapshot.started_at, groups }));
