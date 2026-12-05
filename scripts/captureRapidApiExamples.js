import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const specPath = resolve(process.env.RAPIDAPI_AUDIT_SPEC || 'openapi.rapidapi.json');
const outputPath = resolve(process.env.RAPIDAPI_EXAMPLES_OUTPUT || 'examples/rapidapi-verified.json');
const origin = String(process.env.RAPIDAPI_AUDIT_ORIGIN || 'https://167-233-133-202.sslip.io').replace(/\/$/, '');
const secret = process.env.RAPIDAPI_PROXY_SECRET;
if (!secret) throw new Error('RAPIDAPI_PROXY_SECRET is required.');

const spec = JSON.parse(await readFile(specPath, 'utf8'));
const examples = {};
const failures = [];
for (const [path, pathItem] of Object.entries(spec.paths)) {
  const operation = pathItem.get;
  if (!operation) continue;
  const url = new URL(`${origin}${path}`);
  for (const entry of operation.parameters || []) {
    const parameter = entry.$ref
      ? entry.$ref.split('/').slice(1).reduce((value, part) => value?.[part], spec)
      : entry;
    const value = parameter.example ?? parameter.schema?.default ?? parameter.schema?.example;
    if (parameter.required && (value === undefined || value === '')) {
      failures.push({ path, reason: `Missing ${parameter.name} fixture` });
      continue;
    }
    if (parameter.in === 'query' && value !== undefined) url.searchParams.set(parameter.name, String(value));
  }
  if (failures.at(-1)?.path === path) continue;

  try {
    const response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(30_000),
      headers: {
        'x-rapidapi-proxy-secret': secret,
        'x-rapidapi-user': 'documentation-verification',
        'x-rapidapi-subscription': 'PRO'
      }
    });
    if (path === '/media/download' && response.status === 302 && response.headers.has('location')) {
      examples[path] = { status: 302, captured_at: new Date().toISOString(), redirect: true };
    } else if (response.ok && response.headers.get('content-type')?.includes('json')) {
      const body = await response.json();
      if (body?.error) throw new Error(`API error: ${body.error.code || 'unknown'}`);
      examples[path] = {
        status: response.status,
        captured_at: new Date().toISOString(),
        // Only public response fields are retained. Arrays are shortened, but
        // every remaining value comes from the real production response.
        body: excerpt(body)
      };
    } else {
      throw new Error(`HTTP ${response.status}`);
    }
    console.log(`${path}: ${examples[path].status}`);
  } catch (error) {
    failures.push({ path, reason: error.message });
    console.log(`${path}: failed (${error.name})`);
  }
  await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
}

await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify({ source: origin, examples, failures }, null, 2)}\n`);
console.log(JSON.stringify({ output: outputPath, captured: Object.keys(examples).length, failed: failures.length }));
if (failures.length) process.exitCode = 1;

function excerpt(value, depth = 0) {
  if (depth > 12) return null;
  if (Array.isArray(value)) return value.slice(0, 2).map((item) => excerpt(item, depth + 1));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !/^(raw|headers|cookie|cookies|authorization|password|secret|token|session|csrf|email|phone|ip_address)$/i.test(key))
      .map(([key, item]) => [key, excerpt(item, depth + 1)]));
  }
  return value;
}
