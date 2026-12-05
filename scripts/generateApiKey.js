import { generateApiKey, hashApiKey } from '../src/services/apiKeys.js';
import { getPlan } from '../src/services/plans.js';

const customerId = process.argv[2] || `customer_${Date.now()}`;
const planId = process.argv[3] || 'pro';
const plan = getPlan(planId);
const apiKey = generateApiKey();
const hash = hashApiKey(apiKey);

console.log(JSON.stringify({
  customer_id: customerId,
  plan: planId,
  api_key: apiKey,
  api_keys_record_plain: `${customerId}:${apiKey}:${planId}:${plan.monthlyQuota}:2592000:${plan.burstPerSecond}`,
  api_keys_record_hashed: `${customerId}:sha256=${hash}:${planId}:${plan.monthlyQuota}:2592000:${plan.burstPerSecond}`
}, null, 2));
