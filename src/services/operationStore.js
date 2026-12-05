import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export async function loadStoredOperations() {
  try {
    const raw = await readFile(operationStorePath(), 'utf8');
    return JSON.parse(raw).operations || [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    if (error instanceof SyntaxError) {
      await quarantineMalformedStore();
      return [];
    }
    throw error;
  }
}

export async function saveStoredOperations(operations) {
  const storePath = operationStorePath();
  const tempPath = `${storePath}.${process.pid}.${Date.now()}.tmp`;
  await mkdir(dirname(storePath), { recursive: true });
  await writeFile(tempPath, JSON.stringify({ operations, updatedAt: new Date().toISOString() }, null, 2));
  await rename(tempPath, storePath);
}

export function serializableOperation(template) {
  return {
    queryId: template.queryId,
    operationName: template.operationName,
    variables: template.variables,
    features: template.features,
    fieldToggles: template.fieldToggles,
    headers: serializableHeaders(template.headers),
    discoveredAt: template.discoveredAt || new Date().toISOString(),
    source: template.source || 'capture',
    // Set once a request with this query ID returned data: a verified template
    // may not be displaced by an unverified ID from X's web bundle.
    verifiedAt: template.verifiedAt,
    // Learned at runtime: X refuses this operation with an empty 404 unless the
    // request carries a valid x-client-transaction-id. Persisted so the next
    // process start does not have to rediscover it the same expensive way.
    requiresTransactionHeaders: template.requiresTransactionHeaders
  };
}

function serializableHeaders(headers = {}) {
  return Object.fromEntries(
    [
      'referer',
      'sec-ch-ua',
      'sec-ch-ua-mobile',
      'sec-ch-ua-platform',
      'x-client-transaction-id'
    ]
      .map((name) => [name, headers[name]])
      .filter(([, value]) => value)
  );
}

function operationStorePath() {
  return process.env.OPERATION_STORE_PATH || 'sessions/x-operations.json';
}

async function quarantineMalformedStore() {
  const storePath = operationStorePath();
  try {
    await rename(storePath, `${storePath}.malformed-${Date.now()}`);
  } catch {
    // Ignore malformed operation cache and rediscover from captures/browser traffic.
  }
}
