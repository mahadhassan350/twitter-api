import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const HOST = process.env.RAPIDAPI_HOST || 'twitter-x-api8.p.rapidapi.com';
let KEY = process.env.RAPIDAPI_KEY;
const KEY_FILE = process.env.RAPIDAPI_KEY_FILE;
const SPEC_PATH = resolve(process.env.RAPIDAPI_AUDIT_SPEC || 'openapi.rapidapi.json');
const REPORT_PATH = resolve(process.env.RAPIDAPI_CUSTOMER_REPORT || 'reports/rapidapi-customer-audit.json');
const TIMEOUT_MS = positiveInteger(process.env.RAPIDAPI_AUDIT_TIMEOUT_MS, 30_000);
const DELAY_MS = nonNegativeInteger(process.env.RAPIDAPI_AUDIT_DELAY_MS, 250);
const REQUEST_BUDGET = positiveInteger(process.env.RAPIDAPI_REQUEST_BUDGET, 100);
const EXHAUST = process.argv.includes('--exhaust');
const LOAD = process.argv.includes('--load');
const LIST_ONLY = process.argv.includes('--list');
const REQUESTS_PER_SECOND = positiveNumber(process.env.RAPIDAPI_REQUESTS_PER_SECOND, 2);
const LOAD_REQUESTS = positiveInteger(process.env.RAPIDAPI_LOAD_REQUESTS, 100_000);
const FIXTURE_OVERRIDES = parseJsonObject(process.env.RAPIDAPI_FIXTURES_JSON);

if (!KEY && KEY_FILE) {
  KEY = (await readFile(resolve(KEY_FILE), 'utf8')).trim();
  await rm(resolve(KEY_FILE), { force: true });
}

const spec = JSON.parse(await readFile(SPEC_PATH, 'utf8'));
const requestedPaths = String(process.env.RAPIDAPI_AUDIT_PATHS || '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);
const skippedPaths = new Set(
  String(process.env.RAPIDAPI_SKIP_PATHS ?? '/media/download')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
);
const operations = collectOperations(spec)
  .filter((operation) => requestedPaths.length === 0 || requestedPaths.includes(operation.path))
  .filter((operation) => !skippedPaths.has(operation.path));

if (operations.length === 0) {
  throw new Error('No OpenAPI operations matched RAPIDAPI_AUDIT_PATHS.');
}

if (LIST_ONLY) {
  for (const operation of operations) console.log(`${operation.method} ${operation.path}`);
  console.log(JSON.stringify({ operations: operations.length, request_budget: REQUEST_BUDGET }));
  process.exit(0);
}

if (!KEY) {
  throw new Error('Set RAPIDAPI_KEY in the environment. The script never prints or persists it.');
}

const targetRequests = LOAD ? LOAD_REQUESTS : EXHAUST ? REQUEST_BUDGET : operations.length;
const results = [];
let quotaExhausted = false;

if (LOAD) {
  await runFixedRateLoad();
} else {
  for (let index = 0; index < targetRequests; index += 1) {
    const operation = operations[index % operations.length];
    const pass = Math.floor(index / operations.length) + 1;
    const result = await callOperation(operation, { index, pass });
    results.push(result);
    printProgress(result, index);

    if (result.verdict === 'quota_exhausted') {
      quotaExhausted = true;
      break;
    }
    if (DELAY_MS > 0 && index < targetRequests - 1) {
      await sleep(DELAY_MS);
    }
  }
}

results.sort((a, b) => a.request_number - b.request_number);
const counts = results.reduce((out, item) => {
  out[item.verdict] = (out[item.verdict] || 0) + 1;
  return out;
}, {});
const firstPass = operations.map((operation) => {
  const result = results.find((item) => item.path === operation.path);
  return result || {
    method: operation.method,
    path: operation.path,
    summary: operation.summary,
    verdict: 'not_run',
    http_status: null,
    evidence: 'Request budget was exhausted before this endpoint ran.'
  };
});
const report = {
  generated_at: new Date().toISOString(),
  host: HOST,
  mode: LOAD ? 'fixed_rate_load' : EXHAUST ? 'exhaust' : 'single_pass',
  configured_requests_per_second: LOAD ? REQUESTS_PER_SECOND : null,
  configured_request_budget: REQUEST_BUDGET,
  requests_sent: results.length,
  quota_exhausted: quotaExhausted,
  endpoints_total: operations.length,
  skipped_paths: [...skippedPaths],
  endpoints_with_meaningful_response: firstPass.filter((item) => item.verdict === 'meaningful').length,
  latency_ms: latencySummary(results),
  endpoint_summary: endpointSummary(results),
  counts,
  first_pass: firstPass,
  requests: results
};

await mkdir(dirname(REPORT_PATH), { recursive: true });
await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ report: REPORT_PATH, ...reportSummary(report) }));

if (firstPass.some((item) => item.verdict !== 'meaningful') || (!quotaExhausted && EXHAUST)) {
  process.exitCode = 1;
}

async function runFixedRateLoad() {
  const intervalMs = 1_000 / REQUESTS_PER_SECOND;
  const startedAt = performance.now();
  const pending = [];

  for (let index = 0; index < targetRequests; index += 1) {
    if (quotaExhausted) break;
    const scheduledAt = startedAt + (index * intervalMs);
    const waitMs = scheduledAt - performance.now();
    if (waitMs > 0) await sleep(waitMs);

    const operation = operations[index % operations.length];
    const pass = Math.floor(index / operations.length) + 1;
    const task = callOperation(operation, { index, pass })
      .then((result) => {
        results.push(result);
        printProgress(result, index);
        if (result.verdict === 'quota_exhausted') quotaExhausted = true;
      });
    pending.push(task);
  }
  await Promise.all(pending);
}

function printProgress(result, index) {
  console.log(JSON.stringify({
    request: index + 1,
    target: targetRequests,
    pass: result.pass,
    method: result.method,
    path: result.path,
    verdict: result.verdict,
    http_status: result.http_status,
    latency_ms: result.latency_ms,
    evidence: result.evidence,
    quota_remaining: result.quota.remaining
  }));
}

function collectOperations(document) {
  const output = [];
  for (const [path, pathItem] of Object.entries(document.paths || {})) {
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
      const operation = pathItem[method];
      if (!operation) continue;
      const parameters = [...(pathItem.parameters || []), ...(operation.parameters || [])]
        .map((parameter) => resolveRef(document, parameter));
      output.push({
        method: method.toUpperCase(),
        path,
        summary: operation.summary || operation.operationId || path,
        parameters,
        requestBody: operation.requestBody
      });
    }
  }
  return output;
}

async function callOperation(operation, { index, pass }) {
  const invalidParameters = operation.parameters
    .filter((parameter) => parameter.required)
    .map((parameter) => ({ parameter, value: parameterValue(operation, parameter) }))
    .map(({ parameter, value }) => validateParameterValue(parameter, value))
    .filter(Boolean);
  if (invalidParameters.length) {
    return baseResult(
      operation,
      index,
      pass,
      'invalid_example',
      null,
      `Invalid required parameter fixture(s): ${invalidParameters.join('; ')}`
    );
  }

  const url = new URL(`https://${HOST}${operation.path}`);
  for (const parameter of operation.parameters) {
    const value = parameterValue(operation, parameter);
    if (parameter.in === 'query' && value !== undefined) url.searchParams.set(parameter.name, String(value));
    if (parameter.in === 'path' && value !== undefined) {
      url.pathname = url.pathname.replace(`{${parameter.name}}`, encodeURIComponent(String(value)));
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const requestStartedAt = performance.now();
  try {
    const response = await fetch(url, {
      method: operation.method,
      redirect: operation.path === '/media/download' ? 'manual' : 'follow',
      signal: controller.signal,
      headers: {
        'x-rapidapi-host': HOST,
        'x-rapidapi-key': KEY,
        'user-agent': 'rapidapi-customer-audit/1.0'
      }
    });
    const quota = quotaHeaders(response.headers);

    if (isQuotaResponse(response.status, quota)) {
      return { ...baseResult(operation, index, pass, 'quota_exhausted', response.status, 'RapidAPI rejected the request because the plan quota is exhausted.', requestStartedAt), quota };
    }

    if (operation.path === '/media/download' && [301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      return {
        ...baseResult(
          operation,
          index,
          pass,
          location ? 'meaningful' : 'empty',
          response.status,
          location ? `Redirect contains a media destination (${safeOrigin(location)}).` : 'Redirect has no Location header.',
          requestStartedAt
        ),
        quota
      };
    }

    const contentType = response.headers.get('content-type') || '';
    const text = await response.text();
    const body = safeJson(text);
    if (!response.ok) {
      return {
        ...baseResult(operation, index, pass, 'http_error', response.status, errorEvidence(body, text, response.statusText), requestStartedAt),
        quota
      };
    }
    if (!contentType.toLowerCase().includes('json') || body === null) {
      return {
        ...baseResult(operation, index, pass, 'invalid_payload', response.status, `Expected JSON but received ${contentType || 'an unknown content type'}.`, requestStartedAt),
        quota
      };
    }

    const assessment = assessPayload(body);
    return {
      ...baseResult(operation, index, pass, assessment.meaningful ? 'meaningful' : 'empty', response.status, assessment.evidence, requestStartedAt),
      quota,
      payload_shape: assessment.shape,
      payload_bytes: Buffer.byteLength(text)
    };
  } catch (error) {
    const verdict = error.name === 'AbortError' ? 'timeout' : 'network_error';
    return baseResult(operation, index, pass, verdict, null, error.message, requestStartedAt);
  } finally {
    clearTimeout(timer);
  }
}

function assessPayload(body) {
  if (body?.error) {
    return { meaningful: false, evidence: errorEvidence(body, '', ''), shape: describeShape(body) };
  }
  const data = body?.data ?? body;
  const shape = describeShape(data);
  const signals = [];
  collectSignals(data, signals, 0);
  const uniqueSignals = [...new Set(signals)];
  const fakeSignals = uniqueSignals.filter((value) => /^(ok|success|accepted|true|200)$/i.test(value));
  const substantive = uniqueSignals.filter((value) =>
    value.length >= 2
    && !/^(ok|success|accepted|true|false|null|undefined|200)$/i.test(value)
  );
  const meaningful = substantive.length > 0 && !(substantive.length === 1 && fakeSignals.length > 0);
  return {
    meaningful,
    shape,
    evidence: meaningful
      ? `${substantive.length} substantive value(s); shape ${shape}.`
      : `No substantive customer data; shape ${shape}.`
  };
}

function collectSignals(value, output, depth) {
  if (depth > 6 || output.length >= 200) return;
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 20)) collectSignals(item, output, depth + 1);
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value).slice(0, 40)) {
      if (['raw', 'source', 'status', 'statusCode', 'success'].includes(key)) continue;
      collectSignals(item, output, depth + 1);
    }
    return;
  }
  if (typeof value === 'string' && value.trim()) output.push(value.trim().slice(0, 300));
  else if (typeof value === 'number' && Number.isFinite(value)) output.push(String(value));
}

function quotaHeaders(headers) {
  return {
    limit: firstHeader(headers, ['x-ratelimit-requests-limit', 'x-ratelimit-limit']),
    remaining: firstHeader(headers, ['x-ratelimit-requests-remaining', 'x-ratelimit-remaining']),
    reset: firstHeader(headers, ['x-ratelimit-requests-reset', 'x-ratelimit-reset'])
  };
}

function isQuotaResponse(status, quota) {
  if (quota.remaining === null || String(quota.remaining).trim() === '') return false;
  const remaining = Number(quota.remaining);
  return status === 429 && Number.isFinite(remaining) && remaining <= 0;
}

function firstHeader(headers, names) {
  for (const name of names) {
    const value = headers.get(name);
    if (value !== null) return value;
  }
  return null;
}

function parameterValue(operation, parameter) {
  return FIXTURE_OVERRIDES?.[operation.path]?.[parameter.name]
    ?? parameter.example
    ?? parameter.schema?.default
    ?? parameter.schema?.example;
}

function validateParameterValue(parameter, value) {
  if (value === undefined || value === null || value === '') return `${parameter.name} is missing`;
  const text = String(value).trim();
  if (!text) return `${parameter.name} is blank`;
  if (/^(string|example|test|your[_ -]|replace[_ -]|todo|undefined|null)$/i.test(text) || /[{}<>]/.test(text)) {
    return `${parameter.name} contains a placeholder`;
  }
  if (/(^|_)(id|ids)$/.test(parameter.name) && !/^\d+(,\d+)*$/.test(text)) {
    return `${parameter.name} must contain numeric public ID values`;
  }
  if (/url$/i.test(parameter.name)) {
    try {
      const url = new URL(text);
      if (!['http:', 'https:'].includes(url.protocol)) return `${parameter.name} must use HTTP(S)`;
    } catch {
      return `${parameter.name} must be a valid URL`;
    }
  }
  if (/username/i.test(parameter.name) && (text.startsWith('@') || /\s/.test(text))) {
    return `${parameter.name} must be a bare username`;
  }
  return null;
}

function resolveRef(document, value) {
  if (!value?.$ref) return value;
  return value.$ref.split('/').slice(1).reduce((current, part) => current?.[part.replaceAll('~1', '/').replaceAll('~0', '~')], document);
}

function safeJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

function errorEvidence(body, text, fallback) {
  return body?.error?.message || body?.message || text.slice(0, 300) || fallback || 'Unknown error';
}

function describeShape(value) {
  if (Array.isArray(value)) return `array(${value.length})`;
  if (value && typeof value === 'object') return `object(${Object.keys(value).slice(0, 12).join(',')})`;
  return typeof value;
}

function safeOrigin(location) {
  try { return new URL(location).origin; } catch { return 'relative URL'; }
}

function baseResult(operation, index, pass, verdict, httpStatus, evidence, requestStartedAt = null) {
  return {
    request_number: index + 1,
    method: operation.method,
    path: operation.path,
    summary: operation.summary,
    pass,
    verdict,
    http_status: httpStatus,
    latency_ms: requestStartedAt === null ? null : Math.round(performance.now() - requestStartedAt),
    evidence,
    quota: { limit: null, remaining: null, reset: null }
  };
}

function reportSummary(report) {
  return {
    requests_sent: report.requests_sent,
    quota_exhausted: report.quota_exhausted,
    endpoints_total: report.endpoints_total,
    endpoints_with_meaningful_response: report.endpoints_with_meaningful_response,
    counts: report.counts
  };
}

function latencySummary(items) {
  const values = items.map((item) => item.latency_ms).filter(Number.isFinite).sort((a, b) => a - b);
  if (!values.length) return { count: 0, min: null, p50: null, p95: null, p99: null, max: null };
  return {
    count: values.length,
    min: values[0],
    p50: percentile(values, 0.50),
    p95: percentile(values, 0.95),
    p99: percentile(values, 0.99),
    max: values.at(-1)
  };
}

function endpointSummary(items) {
  const groups = new Map();
  for (const item of items) {
    const group = groups.get(item.path) || { path: item.path, requests: 0, meaningful: 0, errors: 0, latency_ms: [] };
    group.requests += 1;
    if (item.verdict === 'meaningful') group.meaningful += 1;
    else group.errors += 1;
    if (Number.isFinite(item.latency_ms)) group.latency_ms.push(item.latency_ms);
    groups.set(item.path, group);
  }
  return [...groups.values()].map((group) => ({
    path: group.path,
    requests: group.requests,
    meaningful: group.meaningful,
    errors: group.errors,
    p50_latency_ms: group.latency_ms.length ? percentile(group.latency_ms.sort((a, b) => a - b), 0.50) : null,
    p95_latency_ms: group.latency_ms.length ? percentile(group.latency_ms, 0.95) : null
  }));
}

function percentile(sorted, fraction) {
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)];
}

function sleep(ms) {
  return new Promise((done) => setTimeout(done, ms));
}

function positiveInteger(value, fallback) {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function nonNegativeInteger(value, fallback) {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

function positiveNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseJsonObject(value) {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    throw new Error('RAPIDAPI_FIXTURES_JSON must be a valid JSON object.');
  }
}
