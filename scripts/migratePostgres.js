import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { query } from '../src/services/db.js';

const migrationPath = process.argv[2] || join('migrations', '001_business_schema.sql');
const sql = await readFile(migrationPath, 'utf8');

await query(sql);
console.log(JSON.stringify({
  ok: true,
  migration: migrationPath
}, null, 2));
process.exit(0);
