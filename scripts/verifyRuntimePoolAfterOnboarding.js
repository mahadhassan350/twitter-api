// Run inside the production API container. Prints aggregate status only.
import { loadPersistedAccounts, accountStats } from './src/services/accountPool.js';

const loaded = await loadPersistedAccounts();
const available = accountStats().length;
const expectedTotal = Number(process.env.EXPECTED_ACCOUNT_TOTAL || 18);
const response = await fetch('http://127.0.0.1:3000/user/info?username=NASA', {
  headers: {
    'x-rapidapi-proxy-secret': process.env.RAPIDAPI_PROXY_SECRET,
    'x-rapidapi-user': 'internal-upstream-pool-verification',
    'x-rapidapi-subscription': 'PRO'
  }
});
const payload = await response.json().catch(() => ({}));
const realData = JSON.stringify(payload).toLowerCase().includes('nasa');
const passed = loaded === expectedTotal && available === expectedTotal && response.status === 200 && realData;
console.log(JSON.stringify({ loaded, available, expectedTotal, status: response.status, realData, passed }));
process.exit(passed ? 0 : 1);
