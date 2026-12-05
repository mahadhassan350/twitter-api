// Paired live HTTPS timing of identical cached payloads with and without gzip.
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { gunzipSync } from 'node:zlib';
import { request } from 'undici';

const spec = JSON.parse(await readFile('/tmp/openapi.rapidapi.json', 'utf8'));
const origin = process.env.LATENCY_AUDIT_ORIGIN || 'https://167-233-133-202.sslip.io';
const paths = ['/plans', '/user/tweets', '/list/timeline'];
const pairs = 15;
const results = [];

function urlFor(path) {
  const url = new URL(path, origin);
  for (const parameter of spec.paths[path]?.get?.parameters || []) {
    const resolved = parameter.$ref
      ? parameter.$ref.split('/').slice(1).reduce((value, part) => value?.[part], spec)
      : parameter;
    const value = resolved.example ?? resolved.schema?.default ?? resolved.schema?.example;
    if (resolved.in === 'query' && value !== undefined) url.searchParams.set(resolved.name, String(value));
  }
  return url;
}

async function call(path, encoding) {
  const start = performance.now();
  const response = await request(urlFor(path), {
    method: 'GET', headersTimeout: 30_000, bodyTimeout: 30_000,
    headers: {
      'accept-encoding': encoding,
      'x-rapidapi-proxy-secret': process.env.RAPIDAPI_PROXY_SECRET,
      'x-rapidapi-user': 'internal-latency-audit'
    }
  });
  const ttfbMs = performance.now() - start;
  const wire = Buffer.from(await response.body.arrayBuffer());
  const totalMs = performance.now() - start;
  const decoded = response.headers['content-encoding'] === 'gzip' ? gunzipSync(wire) : wire;
  const body = JSON.parse(decoded);
  if (response.statusCode !== 200 || body?.error) throw new Error(`${path}: HTTP ${response.statusCode}`);
  return { path, encoding, status: response.statusCode, cache: body?.meta?.cache || null,
    total_ms: totalMs, ttfb_ms: ttfbMs, body_ms: totalMs - ttfbMs,
    wire_bytes: wire.length, decoded_bytes: decoded.length };
}

function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  return Math.round(sorted[Math.floor(sorted.length / 2)] * 10) / 10;
}

for (const path of paths) {
  await call(path, 'identity');
  for (let i = 0; i < pairs; i += 1) {
    const order = i % 2 ? ['identity', 'gzip'] : ['gzip', 'identity'];
    for (const encoding of order) results.push(await call(path, encoding));
  }
}

console.log(JSON.stringify({ measured_at: new Date().toISOString(), origin, pairs_per_path: pairs,
  caveat: 'Measured from production host directly to origin, with cache warm; not RapidAPI gateway or remote customer latency.',
  paths: paths.map((path) => {
    const group = results.filter((item) => item.path === path);
    const identity = group.filter((item) => item.encoding === 'identity');
    const gzip = group.filter((item) => item.encoding === 'gzip');
    return { path, identity_cache_states: [...new Set(identity.map((item) => item.cache))],
      gzip_cache_states: [...new Set(gzip.map((item) => item.cache))],
      identity: { median_total_ms: median(identity.map((item) => item.total_ms)),
        median_ttfb_ms: median(identity.map((item) => item.ttfb_ms)),
        median_body_ms: median(identity.map((item) => item.body_ms)),
        median_bytes: median(identity.map((item) => item.wire_bytes)) },
      gzip: { median_total_ms: median(gzip.map((item) => item.total_ms)),
        median_ttfb_ms: median(gzip.map((item) => item.ttfb_ms)),
        median_body_ms: median(gzip.map((item) => item.body_ms)),
        median_bytes: median(gzip.map((item) => item.wire_bytes)) } };
  }) }));
