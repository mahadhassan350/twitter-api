import { incrementMetric } from './metrics.js';

export function recordRawUpstreamResponse({ provider, domain, endpoint, status, body }) {
  const labels = {
    provider: safeLabel(provider, 'unknown'),
    domain: safeLabel(domain, 'unknown'),
    endpoint: safeLabel(endpoint, 'unknown'),
    status: safeStatus(status)
  };
  incrementMetric('upstream_raw_response_samples_total', labels);
  incrementMetric('upstream_raw_response_body_bytes_total', labels, Buffer.byteLength(body || ''));
}

function safeLabel(value, fallback) {
  const label = String(value || '');
  return /^[A-Za-z0-9_.:-]{1,100}$/.test(label) ? label : fallback;
}

function safeStatus(value) {
  const status = Number(value);
  return Number.isInteger(status) && status >= 100 && status <= 599 ? String(status) : 'other';
}
