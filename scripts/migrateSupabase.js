import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const projectRef = process.env.SUPABASE_PROJECT_REF || 'xkkemuvjkfiywxzefdjn';
const accessToken = process.env.SUPABASE_ACCESS_TOKEN;
const migrationPath = process.argv[2] || join('migrations', '001_business_schema.sql');

if (!accessToken) {
  throw new Error('SUPABASE_ACCESS_TOKEN is required.');
}

const sql = await readFile(migrationPath, 'utf8');
const response = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
  method: 'POST',
  headers: {
    authorization: `Bearer ${accessToken}`,
    'content-type': 'application/json'
  },
  body: JSON.stringify({ query: sql })
});

const body = await response.text();
if (!response.ok) {
  throw new Error(`Supabase migration failed with HTTP ${response.status}: ${body}`);
}

console.log(JSON.stringify({
  ok: true,
  projectRef,
  migration: migrationPath
}, null, 2));
