import { readFile } from 'node:fs/promises';

globalThis.auditSpec = JSON.parse(await readFile('/host-scripts/openapi.rapidapi.json', 'utf8'));
await import('file:///host-scripts/auditDeployedSemantics.mjs');
