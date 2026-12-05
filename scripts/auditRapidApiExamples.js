import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const specPath = resolve(process.env.RAPIDAPI_AUDIT_SPEC || 'openapi.rapidapi.json');
const outputPath = resolve(process.env.RAPIDAPI_AUDIT_OUTPUT || 'reports/rapidapi-example-audit.json');
const origin = String(process.env.RAPIDAPI_AUDIT_ORIGIN || 'https://167-233-133-202.sslip.io').replace(/\/$/, '');
const proxySecret = process.env.RAPIDAPI_PROXY_SECRET;
const timeoutMs = Number(process.env.RAPIDAPI_AUDIT_TIMEOUT_MS || 30_000);
const delayMs = Number(process.env.RAPIDAPI_AUDIT_DELAY_MS || 250);

if (!proxySecret) throw new Error('RAPIDAPI_PROXY_SECRET is required');

const spec = JSON.parse(await readFile(specPath, 'utf8'));
const operations = [];

for (const [path, pathItem] of Object.entries(spec.paths || {})) {
  const operation = pathItem.get;
  if (!operation) continue;
  operations.push({
    path,
    summary: operation.summary || operation.operationId || path,
    parameters: resolveParameters(operation.parameters || [])
  });
}

const results = [];
for (let index = 0; index < operations.length; index += 1) {
  const operation = operations[index];
  const result = await auditOperation(operation, index);
  results.push(result);
  console.log(JSON.stringify({
    index: index + 1,
    total: operations.length,
    path: operation.path,
    status: result.status,
    http_status: result.http_status,
    useful_items: result.useful_items,
    error: result.error
  }));
  if (delayMs > 0 && index < operations.length - 1) {
    await new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs));
  }
}

const counts = results.reduce((summary, result) => {
  summary[result.status] = (summary[result.status] || 0) + 1;
  return summary;
}, {});
const report = {
  generated_at: new Date().toISOString(),
  origin,
  total: results.length,
  counts,
  results
};

await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ report: outputPath, total: results.length, counts }));

function resolveParameters(parameters) {
  return parameters.map((parameter) => {
    if (!parameter.$ref) return parameter;
    const name = parameter.$ref.split('/').at(-1);
    return spec.components?.parameters?.[name] || parameter;
  });
}

async function auditOperation(operation, index) {
  const missingDefaults = operation.parameters
    .filter((parameter) => parameter.required)
    .filter((parameter) => parameterValue(parameter) === undefined)
    .map((parameter) => parameter.name);

  if (missingDefaults.length > 0) {
    return {
      ...operation,
      status: 'missing_default',
      http_status: null,
      useful_items: 0,
      error: `Missing defaults: ${missingDefaults.join(', ')}`
    };
  }

  const url = new URL(`${origin}${operation.path}`);
  for (const parameter of operation.parameters) {
    const value = parameterValue(parameter);
    if (value !== undefined && parameter.in === 'query') {
      url.searchParams.set(parameter.name, String(value));
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      redirect: operation.path === '/media/download' ? 'manual' : 'follow',
      signal: controller.signal,
      headers: {
        'X-RapidAPI-Proxy-Secret': proxySecret,
        'X-RapidAPI-User': `example-audit-${index}`,
        'X-RapidAPI-Subscription': 'PRO'
      }
    });

    if (operation.path === '/media/download' && [301, 302, 303, 307, 308].includes(response.status)) {
      return {
        ...operation,
        url: url.toString(),
        status: response.headers.get('location') ? 'useful' : 'empty',
        http_status: response.status,
        useful_items: response.headers.get('location') ? 1 : 0,
        error: response.headers.get('location') ? null : 'Redirect response has no Location header'
      };
    }

    const text = await response.text();
    const body = safeJson(text);
    if (!response.ok || body?.error) {
      return {
        ...operation,
        url: url.toString(),
        status: body?.error?.code === 'bad_request' ? 'missing_parameter' : 'failed',
        http_status: response.status,
        useful_items: 0,
        error: body?.error?.message || text.slice(0, 300) || response.statusText
      };
    }

    const assessment = assessPayload(body);
    return {
      ...operation,
      url: url.toString(),
      status: assessment.useful ? 'useful' : 'empty',
      http_status: response.status,
      useful_items: assessment.count,
      payload_keys: assessment.keys,
      error: assessment.useful ? null : 'Successful response contains no usable customer data'
    };
  } catch (error) {
    return {
      ...operation,
      url: url.toString(),
      status: error.name === 'AbortError' ? 'timeout' : 'failed',
      http_status: null,
      useful_items: 0,
      error: error.message
    };
  } finally {
    clearTimeout(timer);
  }
}

function parameterValue(parameter) {
  return parameter.example
    ?? parameter.schema?.default
    ?? parameter.schema?.example;
}

function assessPayload(body) {
  const data = body?.data ?? body;
  if (!data || typeof data !== 'object') return { useful: false, count: 0, keys: [] };

  const ignored = new Set(['source', 'raw']);
  const keys = Object.keys(data).filter((key) => !ignored.has(key));
  let count = 0;
  for (const key of keys) {
    const value = data[key];
    if (Array.isArray(value)) count += value.length;
    else if (value && typeof value === 'object') count += Object.keys(value).length > 0 ? 1 : 0;
    else if (value !== null && value !== undefined && value !== '') count += 1;
  }
  return { useful: count > 0, count, keys };
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
