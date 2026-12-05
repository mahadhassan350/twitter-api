const counters = new Map();
const latencies = new Map();
const startedAt = Date.now();

export function incrementMetric(name, labels = {}, value = 1) {
  const key = metricKey(name, labels);
  counters.set(key, (counters.get(key) || 0) + value);
}

export function observeLatency(name, labels, ms) {
  const key = metricKey(name, labels);
  const bucket = latencies.get(key) || [];
  bucket.push(ms);
  if (bucket.length > 1000) bucket.shift();
  latencies.set(key, bucket);
}

export function metricsSnapshot() {
  const countersObject = Object.fromEntries(counters.entries());
  const latencyObject = {};

  for (const [key, values] of latencies.entries()) {
    const sorted = [...values].sort((a, b) => a - b);
    latencyObject[key] = {
      count: values.length,
      avg_ms: avg(values),
      p95_ms: percentile(sorted, 0.95)
    };
  }

  return {
    started_at: new Date(startedAt).toISOString(),
    uptime_seconds: Math.floor((Date.now() - startedAt) / 1000),
    counters: countersObject,
    latencies: latencyObject
  };
}

export function resetMetricsForTests() {
  counters.clear();
  latencies.clear();
}

function metricKey(name, labels) {
  const suffix = Object.entries(labels)
    .filter(([, value]) => value !== undefined && value !== null)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join(',');
  return suffix ? `${name}{${suffix}}` : name;
}

function avg(values) {
  if (values.length === 0) return 0;
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1);
  return Math.round(sorted[index]);
}
