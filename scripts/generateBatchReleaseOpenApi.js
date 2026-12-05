import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const [existingPath, outputPath] = process.argv.slice(2);
if (!existingPath || !outputPath) throw new Error('Pass the existing deployed specification and a new output path.');
assert.notEqual(resolve(existingPath), resolve(outputPath), 'Keep the original specification as a backup.');
const existing = JSON.parse(await readFile(existingPath, 'utf8'));
const candidate = JSON.parse(await readFile('openapi.rapidapi.json', 'utf8'));
assert.equal(Object.keys(existing.paths).length, 55, 'Expected exactly 55 existing paths.');
const additions = ['/batch/follow-ids', '/batch/users-by-ids', '/batch/relationships', '/account/follow-action'];
const release = structuredClone(existing);
release.components ||= {};
release.components.schemas ||= {};
release.components.schemas.BatchXErrorResponse = candidate.components.schemas.ErrorResponse;
if (!release.tags?.some((item) => item.name === 'Batch Endpoint')) {
  release.tags ||= [];
  release.tags.push({ name: 'Batch Endpoint', description: 'Weighted-quota batch reads and customer-authorized account actions.' });
}
for (const path of additions) {
  assert.ok(!Object.hasOwn(existing.paths, path));
  const item = JSON.parse(JSON.stringify(candidate.paths[path]).replaceAll('#/components/schemas/ErrorResponse', '#/components/schemas/BatchXErrorResponse'));
  item.post.description += ' Successful calls deduct the reported billing_units from the existing Requests quota; this is not one unit per HTTP batch. RapidAPI applies a minimum one-unit charge to 4xx responses, including invalid input, missing customer authorization and rate limits. HTTP 5xx responses are excluded from Requests usage under RapidAPI policy. Cache or buffered-cursor reuse has a minimum charge of one unit. Check X-Billing-Units and the response billing_units field.';
  item.post.responses['200'].description = 'Verified upstream result. billing_units reports the Requests quota deduction; upstream_requests counts actual X data requests, including bounded retries.';
  item.post.responses['200'].headers = { 'X-Billing-Units': { description: 'Number of Requests quota units deducted for this response.', schema: { type: 'integer', minimum: 1 } } };
  if (path !== '/batch/users-by-ids') delete item.post.responses['207'];
  if (path === '/account/follow-action') {
    item.post.description += ' Requires a separately connected, authorized customer X account. Currently provisioned by the provider; missing connection returns 409. A fresh actor verification adds one upstream call; cached verification does not. General self-service OAuth onboarding and a live authorized-action test are not complete.';
  }
  release.paths[path] = item;
}
release.paths['/batch/follow-ids'].post.requestBody.content['application/json'].example = {
  user_id: '2244994945', kind: 'followers', limit: 5000
};
release.paths['/batch/users-by-ids'].post.requestBody.content['application/json'].example = {
  user_ids: ['2244994945', '783214'], detail: 'full'
};
release.paths['/batch/relationships'].post.requestBody.content['application/json'].example = {
  source_user_id: '2244994945', target_user_ids: ['783214']
};
for (const [path, item] of Object.entries(existing.paths)) assert.deepEqual(release.paths[path], item);
assert.equal(Object.keys(release.paths).length, 59);
await writeFile(outputPath, `${JSON.stringify(release, null, 2)}\n`);
console.log(JSON.stringify({ output: outputPath, paths: 59, existing_operations_preserved: 55, new_operations: 4 }));
