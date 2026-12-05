// Run inside the production API container. Prints timing and shape only, never response data or secrets.
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { request } from 'undici';

const spec = JSON.parse(await readFile(process.env.LATENCY_AUDIT_SPEC || '/tmp/openapi.rapidapi.json', 'utf8'));
const origin = process.env.LATENCY_AUDIT_ORIGIN || 'https://167-233-133-202.sslip.io';
const passes = Number(process.env.LATENCY_AUDIT_PASSES || 2);
const delayMs = Number(process.env.LATENCY_AUDIT_DELAY_MS || 100);
const paths = Object.entries(spec.paths).filter(([, item]) => item.get).map(([path]) => path);
const results = [];

const resolveParameter = (parameter) => parameter.$ref
  ? parameter.$ref.split('/').slice(1).reduce((value, part) => value?.[part], spec)
  : parameter;

async function probe(path, pass) {
  const operation = spec.paths[path].get;
  const url = new URL(path, origin);
  for (const entry of operation.parameters || []) {
    const parameter = resolveParameter(entry);
    const value = parameter.example ?? parameter.schema?.default ?? parameter.schema?.example;
    if (parameter.required && (value === undefined || value === '')) {
      return { path, pass, error: `missing required example: ${parameter.name}` };
    }
    if (parameter.in === 'query' && value !== undefined) url.searchParams.set(parameter.name, String(value));
  }
  const start = performance.now();
  try {
    const response = await request(url, {
      method: 'GET',
      maxRedirections: 0,
      headersTimeout: 30_000,
      bodyTimeout: 30_000,
      headers: {
        'accept-encoding': pass % 2 ? 'gzip' : 'identity',
        'x-rapidapi-proxy-secret': process.env.RAPIDAPI_PROXY_SECRET,
        'x-rapidapi-user': 'internal-latency-audit',
        'x-rapidapi-subscription': 'PRO'
      }
    });
    const ttfbMs = performance.now() - start;
    const wire = Buffer.from(await response.body.arrayBuffer());
    const totalMs = performance.now() - start;
    let body;
    try {
      const { gunzipSync } = await import('node:zlib');
      body = JSON.parse(response.headers['content-encoding'] === 'gzip' ? gunzipSync(wire) : wire);
    } catch { /* A redirect or non-JSON response is recorded by status and byte count. */ }
    const data = body?.data;
    const arrays = data && typeof data === 'object'
      ? Object.entries(data).filter(([, value]) => Array.isArray(value)).map(([name, value]) => ({ name, count: value.length }))
      : [];
    return {
      path, pass, status: response.statusCode,
      ttfb_ms: Math.round(ttfbMs), total_ms: Math.round(totalMs),
      transfer_bytes: wire.length,
      encoding: response.headers['content-encoding'] || 'identity',
      cache: body?.meta?.cache || null,
      source: data?.source || null,
      arrays,
      error_code: body?.error?.code || null,
      redirect: Boolean(response.headers.location)
    };
  } catch (error) {
    return { path, pass, total_ms: Math.round(performance.now() - start), error: error.code || error.name };
  }
}

for (let pass = 1; pass <= passes; pass += 1) {
  const batch = pass % 2 ? paths : [...paths].reverse();
  for (const path of batch) {
    const result = await probe(path, pass);
    results.push(result);
    console.log(JSON.stringify({ type: 'probe', ...result }));
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
}

const byPath = paths.map((path) => {
  const samples = results.filter((item) => item.path === path);
  const sorted = samples.map((item) => item.total_ms).filter(Number.isFinite).sort((a, b) => a - b);
  return {
    path,
    samples: samples.length,
    statuses: samples.map((item) => item.status ?? item.error),
    median_total_ms: sorted[Math.floor(sorted.length / 2)] ?? null,
    total_ms: samples.map((item) => item.total_ms),
    ttfb_ms: samples.map((item) => item.ttfb_ms),
    error_codes: samples.map((item) => item.error_code).filter(Boolean)
  };
});
console.log(JSON.stringify({
  type: 'summary',
  measured_at: new Date().toISOString(),
  origin,
  caveat: 'Origin HTTPS measured from production host; not the RapidAPI gateway or customer location.',
  endpoint_count: paths.length,
  passes,
  successful_endpoint_count: byPath.filter((item) => item.statuses.every((status) => status === 200 || status === 302)).length,
  endpoints: byPath
}));
