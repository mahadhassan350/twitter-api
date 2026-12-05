import { generateApiKey, hashApiKey } from './apiKeys.js';
import { databaseEnabled, query } from './db.js';
import { getPlan } from './plans.js';
import { supabaseRequest, supabaseRestEnabled } from './supabaseRest.js';

export function customerDbEnabled() {
  return (databaseEnabled() || supabaseRestEnabled()) && process.env.CUSTOMER_DB_ENABLED !== 'false';
}

export async function findApiKeyRecord(providedKey) {
  if (!customerDbEnabled() || !providedKey) return null;
  if (!databaseEnabled() && supabaseRestEnabled()) {
    return findApiKeyRecordSupabase(providedKey);
  }

  const keyHash = hashApiKey(providedKey);
  const result = await query(
    `
      SELECT
        c.customer_id AS id,
        c.email,
        c.name,
        c.plan,
        c.status,
        c.monthly_quota AS limit,
        c.burst_per_second,
        k.api_key_id,
        k.key_hash,
        k.revoked_at
      FROM api_keys k
      JOIN customers c ON c.customer_id = k.customer_id
      WHERE k.key_hash = $1
      LIMIT 1
    `,
    [keyHash]
  );

  const row = result.rows[0];
  if (!row || row.revoked_at || row.status !== 'active') return null;

  return {
    id: row.id,
    apiKeyId: row.api_key_id,
    hash: row.key_hash,
    plan: row.plan,
    limit: Number(row.limit),
    windowSeconds: Number(process.env.DEFAULT_API_KEY_QUOTA_WINDOW_SECONDS || 30 * 24 * 60 * 60),
    burstPerSecond: Number(row.burst_per_second)
  };
}

export async function consumeMonthlyQuota(record) {
  if (!customerDbEnabled()) return null;
  if (!databaseEnabled() && supabaseRestEnabled()) {
    return consumeMonthlyQuotaSupabase(record);
  }

  const month = currentMonth();
  const result = await query(
    `
      INSERT INTO monthly_usage (customer_id, month, used)
      VALUES ($1, $2, 1)
      ON CONFLICT (customer_id, month)
      DO UPDATE SET used = monthly_usage.used + 1, updated_at = now()
      RETURNING used
    `,
    [record.id, month]
  );

  const used = Number(result.rows[0].used);
  if (used > record.limit) {
    return {
      allowed: false,
      used,
      limit: record.limit,
      remaining: 0,
      resetAt: nextMonthReset()
    };
  }

  return {
    allowed: true,
    used,
    limit: record.limit,
    remaining: Math.max(0, record.limit - used),
    resetAt: nextMonthReset()
  };
}

export async function usageSnapshot(customerId) {
  if (!customerDbEnabled()) return null;
  if (!databaseEnabled() && supabaseRestEnabled()) {
    return usageSnapshotSupabase(customerId);
  }

  const result = await query(
    `
      SELECT c.customer_id, c.plan, c.monthly_quota, c.burst_per_second, COALESCE(m.used, 0) AS used
      FROM customers c
      LEFT JOIN monthly_usage m ON m.customer_id = c.customer_id AND m.month = $2
      WHERE c.customer_id = $1
      LIMIT 1
    `,
    [customerId, currentMonth()]
  );

  const row = result.rows[0];
  if (!row) return null;

  const used = Number(row.used);
  const limit = Number(row.monthly_quota);
  return {
    customer: row.customer_id,
    plan: row.plan,
    quota: {
      used,
      limit,
      remaining: Math.max(0, limit - used),
      reset_at: nextMonthReset()
    },
    burst_per_second: Number(row.burst_per_second)
  };
}

export async function recordUsageEvent({ customerId, apiKeyId, route, status, bytes, cache }) {
  if (!customerDbEnabled() || !customerId || customerId === 'anonymous') return;
  if (!databaseEnabled() && supabaseRestEnabled()) {
    await supabaseRequest('/usage_events', {
      method: 'POST',
      body: JSON.stringify({
        customer_id: customerId,
        api_key_id: apiKeyId || null,
        route,
        status_code: status || null,
        response_bytes: bytes || 0,
        cache_state: cache || null
      })
    });
    return;
  }

  await query(
    `
      INSERT INTO usage_events (customer_id, api_key_id, route, status_code, response_bytes, cache_state)
      VALUES ($1, $2, $3, $4, $5, $6)
    `,
    [customerId, apiKeyId || null, route, status || null, bytes || 0, cache || null]
  );
}

export async function createCustomer({ customerId, email, name, plan = 'pro' }) {
  const planConfig = getPlan(plan);
  if (!databaseEnabled() && supabaseRestEnabled()) {
    const rows = await supabaseRequest('/customers', {
      method: 'POST',
      body: JSON.stringify({
        customer_id: customerId,
        email: email || null,
        name: name || null,
        plan,
        monthly_quota: planConfig.monthlyQuota,
        burst_per_second: planConfig.burstPerSecond
      })
    });
    return rows[0];
  }

  const result = await query(
    `
      INSERT INTO customers (customer_id, email, name, plan, monthly_quota, burst_per_second)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING customer_id, email, name, plan, status, monthly_quota, burst_per_second, created_at
    `,
    [
      customerId,
      email || null,
      name || null,
      plan,
      planConfig.monthlyQuota,
      planConfig.burstPerSecond
    ]
  );
  return result.rows[0];
}

export async function issueApiKey({ customerId, label = 'Default', prefix = 'sda' }) {
  const apiKey = generateApiKey(prefix);
  const keyHash = hashApiKey(apiKey);
  if (!databaseEnabled() && supabaseRestEnabled()) {
    const rows = await supabaseRequest('/api_keys', {
      method: 'POST',
      body: JSON.stringify({
        customer_id: customerId,
        key_hash: keyHash,
        label
      })
    });
    return {
      ...rows[0],
      api_key: apiKey
    };
  }

  const result = await query(
    `
      INSERT INTO api_keys (customer_id, key_hash, label)
      VALUES ($1, $2, $3)
      RETURNING api_key_id, customer_id, label, created_at
    `,
    [customerId, keyHash, label]
  );

  return {
    ...result.rows[0],
    api_key: apiKey
  };
}

export async function revokeApiKey(apiKeyId) {
  if (!databaseEnabled() && supabaseRestEnabled()) {
    const rows = await supabaseRequest(`/api_keys?api_key_id=eq.${encodeURIComponent(apiKeyId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ revoked_at: new Date().toISOString() })
    });
    return rows[0] || null;
  }

  const result = await query(
    `
      UPDATE api_keys
      SET revoked_at = now()
      WHERE api_key_id = $1
      RETURNING api_key_id, customer_id, revoked_at
    `,
    [apiKeyId]
  );
  return result.rows[0] || null;
}

export async function listCustomers() {
  if (!databaseEnabled() && supabaseRestEnabled()) {
    return supabaseRequest('/customers?select=customer_id,email,name,plan,status,monthly_quota,burst_per_second,created_at&order=created_at.desc&limit=200');
  }

  const result = await query(
    `
      SELECT customer_id, email, name, plan, status, monthly_quota, burst_per_second, created_at
      FROM customers
      ORDER BY created_at DESC
      LIMIT 200
    `
  );
  return result.rows;
}

async function findApiKeyRecordSupabase(providedKey) {
  const keyHash = hashApiKey(providedKey);
  const keys = await supabaseRequest(`/api_keys?key_hash=eq.${encodeURIComponent(keyHash)}&select=api_key_id,customer_id,key_hash,revoked_at&limit=1`);
  const key = keys[0];
  if (!key || key.revoked_at) return null;

  const customers = await supabaseRequest(`/customers?customer_id=eq.${encodeURIComponent(key.customer_id)}&select=customer_id,plan,status,monthly_quota,burst_per_second&limit=1`);
  const customer = customers[0];
  if (!customer || customer.status !== 'active') return null;

  return {
    id: customer.customer_id,
    apiKeyId: key.api_key_id,
    hash: key.key_hash,
    plan: customer.plan,
    limit: Number(customer.monthly_quota),
    windowSeconds: Number(process.env.DEFAULT_API_KEY_QUOTA_WINDOW_SECONDS || 30 * 24 * 60 * 60),
    burstPerSecond: Number(customer.burst_per_second)
  };
}

async function consumeMonthlyQuotaSupabase(record) {
  const rows = await supabaseRequest('/rpc/consume_customer_quota', {
    method: 'POST',
    body: JSON.stringify({
      p_customer_id: record.id,
      p_month: currentMonth(),
      p_increment: 1
    })
  });
  const used = Number(rows?.[0]?.used || 0);
  return {
    allowed: used <= record.limit,
    used,
    limit: record.limit,
    remaining: Math.max(0, record.limit - used),
    resetAt: nextMonthReset()
  };
}

async function usageSnapshotSupabase(customerId) {
  const customers = await supabaseRequest(`/customers?customer_id=eq.${encodeURIComponent(customerId)}&select=customer_id,plan,monthly_quota,burst_per_second&limit=1`);
  const customer = customers[0];
  if (!customer) return null;

  const usages = await supabaseRequest(`/monthly_usage?customer_id=eq.${encodeURIComponent(customerId)}&month=eq.${currentMonth()}&select=used&limit=1`);
  const used = Number(usages[0]?.used || 0);
  const limit = Number(customer.monthly_quota);
  return {
    customer: customer.customer_id,
    plan: customer.plan,
    quota: {
      used,
      limit,
      remaining: Math.max(0, limit - used),
      reset_at: nextMonthReset()
    },
    burst_per_second: Number(customer.burst_per_second)
  };
}

function currentMonth() {
  return new Date().toISOString().slice(0, 7);
}

function nextMonthReset() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
}
