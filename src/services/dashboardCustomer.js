import { createCustomer, issueApiKey } from './customerStore.js';

let dashboardApiKey = null;

export async function dashboardCustomerKey({ forceRefresh = false } = {}) {
  if (!forceRefresh && dashboardApiKey) return dashboardApiKey;
  if (process.env.DASHBOARD_CUSTOMER_API_KEY) {
    dashboardApiKey = process.env.DASHBOARD_CUSTOMER_API_KEY;
    return dashboardApiKey;
  }

  const configuredKey = configuredDashboardApiKey();
  if (configuredKey) {
    dashboardApiKey = configuredKey;
    return dashboardApiKey;
  }

  const customerId = process.env.DASHBOARD_CUSTOMER_ID || 'customer_demo';
  try {
    await createCustomer({
      customerId,
      email: process.env.DASHBOARD_CUSTOMER_EMAIL || 'demo@example.com',
      name: process.env.DASHBOARD_CUSTOMER_NAME || 'Demo Customer',
      plan: process.env.DASHBOARD_CUSTOMER_PLAN || 'ultra'
    });
  } catch {
    // Customer already exists or the DB rejected a duplicate. Key creation below is what matters.
  }

  const key = await issueApiKey({
    customerId,
    label: 'Dashboard automatic test key'
  });
  dashboardApiKey = key.api_key;
  return dashboardApiKey;
}

export function invalidateDashboardCustomerKey() {
  dashboardApiKey = null;
}

export function resetDashboardCustomerKeyForTests() {
  dashboardApiKey = null;
}

function configuredDashboardApiKey() {
  const records = (process.env.API_KEYS || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const [id, secret] = item.split(':');
      return { id, secret };
    })
    .filter((record) => record.secret && !record.secret.startsWith('sha256='));

  const customerId = process.env.DASHBOARD_CUSTOMER_ID || 'customer-dashboard';
  return records.find((record) => record.id === customerId)?.secret || records[0]?.secret || null;
}
