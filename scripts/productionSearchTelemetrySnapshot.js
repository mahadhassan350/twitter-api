// Read-only, redacted snapshot for a production search traffic window.
// Run inside the API container (for example, stream this file to `node --input-type=module`).
const origin = process.env.SEARCH_METRICS_ORIGIN || 'http://127.0.0.1:3000';
const response = await fetch(new URL('/metrics', origin), { signal: AbortSignal.timeout(15_000) });
if (!response.ok) throw new Error(`Metrics returned HTTP ${response.status}`);
const snapshot = await response.json();

const counters = Object.fromEntries(Object.entries(snapshot.counters || {})
  .filter(([key]) => key.startsWith('search_')));
const latencies = Object.fromEntries(Object.entries(snapshot.latencies || {})
  .filter(([key]) => key.startsWith('search_')));

console.log(JSON.stringify({
  measured_at: new Date().toISOString(),
  metrics_started_at: snapshot.started_at,
  uptime_seconds: snapshot.uptime_seconds,
  counters,
  latencies
}));
