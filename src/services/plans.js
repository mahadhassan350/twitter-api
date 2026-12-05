export const DEFAULT_PLAN_CATALOG = {
  basic: {
    name: 'Basic',
    monthlyQuota: 1000,
    burstPerSecond: 1,
    providerRateLimitRequests: 15,
    providerRateLimitWindowMs: 60000,
    overageUsdPerRequest: null,
    bandwidthMbIncluded: 10240,
    bandwidthUsdPerMb: 0.001
  },
  pro: {
    name: 'Pro',
    monthlyQuota: 100000,
    burstPerSecond: 2,
    overageUsdPerRequest: 0.0001,
    bandwidthMbIncluded: 10240,
    bandwidthUsdPerMb: 0.001
  },
  rapidapi_500k: {
    name: 'RapidAPI 500K',
    monthlyQuota: 500000,
    burstPerSecond: 2,
    providerRateLimitRequests: 1,
    providerRateLimitWindowMs: 1000,
    overageUsdPerRequest: null,
    bandwidthMbIncluded: 10240,
    bandwidthUsdPerMb: 0.001
  },
  rapidapi_pro_200k: {
    name: 'RapidAPI Pro 200K',
    monthlyQuota: 200000,
    burstPerSecond: 1,
    providerRateLimitRequests: 1,
    providerRateLimitWindowMs: 1000,
    overageUsdPerRequest: null,
    bandwidthMbIncluded: 10240,
    bandwidthUsdPerMb: 0.001
  },
  rapidapi_ultra_500k: {
    name: 'RapidAPI Ultra 500K',
    monthlyQuota: 500000,
    burstPerSecond: 1,
    providerRateLimitRequests: 1,
    providerRateLimitWindowMs: 1000,
    overageUsdPerRequest: null,
    bandwidthMbIncluded: 10240,
    bandwidthUsdPerMb: 0.001
  },
  rapidapi_mega_1500k: {
    name: 'RapidAPI Mega 1.5M',
    monthlyQuota: 1500000,
    burstPerSecond: 1,
    providerRateLimitRequests: 1,
    providerRateLimitWindowMs: 1000,
    overageUsdPerRequest: null,
    bandwidthMbIncluded: 10240,
    bandwidthUsdPerMb: 0.001
  },
  rapidapi_pro_500k: {
    name: 'RapidAPI Pro 500K',
    monthlyQuota: 500000,
    burstPerSecond: 2,
    providerRateLimitRequests: 2,
    providerRateLimitWindowMs: 1000,
    overageUsdPerRequest: null,
    bandwidthMbIncluded: 10240,
    bandwidthUsdPerMb: 0.001
  },
  rapidapi_ultra_1500k: {
    name: 'RapidAPI Ultra 1.5M',
    monthlyQuota: 1500000,
    burstPerSecond: 5,
    providerRateLimitRequests: 5,
    providerRateLimitWindowMs: 1000,
    overageUsdPerRequest: null,
    bandwidthMbIncluded: 10240,
    bandwidthUsdPerMb: 0.001
  },
  rapidapi_mega_3800k: {
    name: 'RapidAPI Mega 3.8M',
    monthlyQuota: 3800000,
    burstPerSecond: 10,
    providerRateLimitRequests: 10,
    providerRateLimitWindowMs: 1000,
    overageUsdPerRequest: null,
    bandwidthMbIncluded: 10240,
    bandwidthUsdPerMb: 0.001
  },
  ultra: {
    name: 'Ultra',
    monthlyQuota: 1500000,
    burstPerSecond: 2,
    overageUsdPerRequest: 0.00008,
    bandwidthMbIncluded: 10240,
    bandwidthUsdPerMb: 0.001
  },
  mega: {
    name: 'Mega',
    monthlyQuota: 10000000,
    burstPerSecond: 2,
    overageUsdPerRequest: 0.00006,
    bandwidthMbIncluded: 10240,
    bandwidthUsdPerMb: 0.001
  },
  internal: {
    name: 'Internal',
    monthlyQuota: 100000000,
    burstPerSecond: 100,
    overageUsdPerRequest: null,
    bandwidthMbIncluded: 0,
    bandwidthUsdPerMb: 0
  }
};

export function loadPlanCatalog() {
  if (!process.env.API_PLAN_CATALOG_JSON) return DEFAULT_PLAN_CATALOG;

  try {
    const configured = JSON.parse(process.env.API_PLAN_CATALOG_JSON);
    return {
      ...DEFAULT_PLAN_CATALOG,
      ...configured
    };
  } catch {
    return DEFAULT_PLAN_CATALOG;
  }
}

export function getPlan(planId = 'basic') {
  const catalog = loadPlanCatalog();
  return catalog[planId] || catalog.basic;
}

export function planStats() {
  const catalog = loadPlanCatalog();
  return Object.entries(catalog).map(([id, plan]) => ({
    id,
    ...plan
  }));
}
