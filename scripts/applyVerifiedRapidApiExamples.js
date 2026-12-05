import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const specPath = resolve(process.env.RAPIDAPI_AUDIT_SPEC || 'openapi.rapidapi.json');
const capturesPath = resolve(process.env.RAPIDAPI_EXAMPLES_OUTPUT || 'examples/rapidapi-verified.json');
const spec = JSON.parse(await readFile(specPath, 'utf8'));
const captures = JSON.parse(await readFile(capturesPath, 'utf8'));
if (captures.failures?.length) throw new Error(`${captures.failures.length} capture(s) failed; refusing partial import.`);

let replaced = 0;
for (const [path, pathItem] of Object.entries(spec.paths)) {
  const operation = pathItem.get;
  if (!operation) continue;
  const capture = captures.examples?.[path];
  if (!capture) throw new Error(`Missing verified capture for ${path}.`);
  if (path === '/media/download') {
    if (capture.status !== 302) throw new Error(`Unexpected redirect status for ${path}.`);
    delete operation.responses['302']?.headers?.Location?.schema?.example;
    replaced += 1;
    continue;
  }
  if (capture.status !== 200 || !capture.body || capture.body.error) {
    throw new Error(`Invalid 200 response capture for ${path}.`);
  }
  const response = operation.responses['200'];
  if (!response?.content?.['application/json']) throw new Error(`Missing JSON response definition for ${path}.`);
  const json = response.content['application/json'];
  json.example = capture.body;
  json.schema = { ...schemaFromValue(capture.body), example: capture.body };
  response.description = 'Verified production response excerpt. Arrays contain up to two captured items; sensitive and raw fields are omitted.';
  replaced += 1;
}

await writeFile(specPath, `${JSON.stringify(spec, null, 2)}\n`);
console.log(`Updated ${replaced} verified RapidAPI response examples.`);

function schemaFromValue(value) {
  if (Array.isArray(value)) return { type: 'array', items: value.length ? schemaFromValue(value[0]) : {} };
  if (value === null) return { nullable: true };
  if (value && typeof value === 'object') {
    return {
      type: 'object',
      properties: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, schemaFromValue(item)])),
      additionalProperties: true
    };
  }
  if (typeof value === 'number') return { type: Number.isInteger(value) ? 'integer' : 'number' };
  return { type: typeof value };
}
