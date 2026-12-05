import pg from 'pg';

let pool = null;

export function databaseEnabled() {
  return Boolean(process.env.POSTGRES_DSN);
}

export function getPool() {
  if (!databaseEnabled()) return null;
  if (!pool) {
    pool = new pg.Pool({
      connectionString: process.env.POSTGRES_DSN,
      ssl: process.env.POSTGRES_SSL === 'false' ? false : { rejectUnauthorized: false },
      max: Number(process.env.POSTGRES_POOL_MAX || 10)
    });
  }
  return pool;
}

export async function query(text, params = []) {
  const client = getPool();
  if (!client) {
    throw new Error('POSTGRES_DSN is required for database operations.');
  }
  return client.query(text, params);
}

export async function closePool() {
  if (pool) {
    await pool.end();
    pool = null;
  }
}
