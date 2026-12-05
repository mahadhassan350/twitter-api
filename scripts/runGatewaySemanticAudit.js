import {readFile} from 'node:fs/promises';
if(!process.env.RAPIDAPI_KEY)throw new Error('An existing RapidAPI application key is required.');
process.env.AUDIT_ORIGIN='https://twitter-x-api8.p.rapidapi.com';
globalThis.auditSpec=JSON.parse(await readFile(new URL('../openapi.rapidapi.json',import.meta.url),'utf8'));
await import('./auditDeployedSemantics.js');
