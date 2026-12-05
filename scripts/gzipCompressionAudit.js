// Run inside the API container before/after an nginx reload. Logs counts and hashes only.
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { request } from 'undici';

const phase = process.env.COMPRESSION_AUDIT_PHASE || 'after';
const baselinePath = process.env.COMPRESSION_AUDIT_BASELINE;
if (!baselinePath?.startsWith('/tmp/')) throw new Error('A baseline file inside /tmp is required.');
const base = process.env.COMPRESSION_AUDIT_ORIGIN || 'https://167-233-133-202.sslip.io';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function get(path, extraHeaders = {}, authenticated = false) {
  const response = await request(new URL(path, base), {
    headers: {
      ...(authenticated ? {
        'x-rapidapi-proxy-secret': process.env.RAPIDAPI_PROXY_SECRET,
        'x-rapidapi-user': 'internal-lossless-compression-audit'
      } : {}),
      ...extraHeaders
    },
    headersTimeout: 20000,
    bodyTimeout: 20000
  });
  const wire = Buffer.from(await response.body.arrayBuffer());
  const encoding = response.headers['content-encoding'] || null;
  const decoded = encoding === 'gzip' ? gunzipSync(wire) : wire;
  return { status: response.statusCode, headers: response.headers, encoding, wire, decoded };
}

if (phase === 'before') {
  const response = await get('/plans', { 'accept-encoding': 'identity' });
  if (response.status !== 200 || response.encoding) throw new Error('Baseline must be an uncompressed HTTP 200 response.');
  JSON.parse(response.decoded);
  await writeFile(baselinePath, response.decoded, { mode: 0o600 });
  console.log(JSON.stringify({ phase, status: response.status, bytes: response.decoded.length, sha256: hash(response.decoded) }));
  process.exit(0);
}

const baseline = await readFile(baselinePath);
const cases = [
  { name: 'identity', headers: { 'accept-encoding': 'identity' }, gzip: false },
  { name: 'gzip', headers: { 'accept-encoding': 'gzip' }, gzip: true },
  { name: 'gzip_proxied', headers: { 'accept-encoding': 'gzip', via: '1.1 compression-audit' }, gzip: true },
  { name: 'gzip_disabled_by_client', headers: { 'accept-encoding': 'gzip;q=0' }, gzip: false },
  { name: 'unsupported_encoding', headers: { 'accept-encoding': 'br' }, gzip: false },
  { name: 'no_accept_encoding', headers: {}, gzip: false }
];
const results = [];
for (const fixture of cases) {
  const response = await get('/plans', fixture.headers);
  const identical = response.decoded.equals(baseline);
  const passed = response.status === 200 && identical
    && (fixture.gzip ? response.encoding === 'gzip' && response.wire.length < baseline.length : response.encoding === null)
    && String(response.headers.vary || '').toLowerCase().includes('accept-encoding');
  results.push({ name: fixture.name, status: response.status, encoding: response.encoding,
    originalBytes: baseline.length, transferBytes: response.wire.length,
    decodedBytes: response.decoded.length, byteIdentical: identical, sha256: hash(response.decoded), passed });
}

const search = await get('/search?q=OpenAI', { 'accept-encoding': 'gzip' }, true);
const searchBody = JSON.parse(search.decoded);
const items = searchBody.data?.items;
const realSearch = search.status === 200 && search.encoding === 'gzip'
  && Array.isArray(items) && items.length > 0 && searchBody.data?.source === 'x_graphql'
  && searchBody.meta?.cache === 'bypass' && String(search.headers['cache-control'] || '').includes('no-store');
results.push({ name: 'fresh_search', status: search.status, encoding: search.encoding,
  transferBytes: search.wire.length, decodedBytes: search.decoded.length,
  itemCount: items?.length || 0, cache: searchBody.meta?.cache,
  savingsPercent: Math.round((1 - search.wire.length / search.decoded.length) * 100), passed: realSearch });

const empty = await get('/search', { 'accept-encoding': 'gzip' }, true);
const emptyBody = JSON.parse(empty.decoded);
results.push({ name: 'validation_error', status: empty.status, error: emptyBody.error?.code,
  passed: empty.status === 400 && emptyBody.error?.code === 'bad_request' });
const passed = results.every((result) => result.passed);
console.log(JSON.stringify({ phase, passed, results }));
process.exit(passed ? 0 : 1);
