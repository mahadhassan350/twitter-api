// Run inside an isolated two-account API container. Prints only aggregate results.
import { accountStats, loadPersistedAccounts } from '../src/services/accountPool.js';

const loaded = await loadPersistedAccounts();
const before = accountStats();
const headers = {
  'x-rapidapi-proxy-secret': process.env.RAPIDAPI_PROXY_SECRET,
  'x-rapidapi-user': 'internal-scoped-upstream-verification',
  'x-rapidapi-subscription': 'PRO'
};
const request = async (path) => {
  const response = await fetch(`http://127.0.0.1:3000${path}`, { headers, signal: AbortSignal.timeout(20000) });
  const body = await response.json().catch(() => ({}));
  return { status: response.status, code: body?.error?.code || null,
    records: body?.meta?.result_count ?? (Array.isArray(body?.data?.items) ? body.data.items.length : body?.data ? 1 : 0) };
};

const userReads = [await request('/user/info?username=NASA'), await request('/user/info?username=SpaceX')];
const search = await request('/search?q=NASA&count=5');
const communityExplore = await request('/community/explore');
const scopeSizes = before.map((account) => account.excludedOperationNames.length).sort((a, b) => a - b);
const passed = loaded === 2
  && JSON.stringify(scopeSizes) === JSON.stringify([1, 5])
  && userReads.every((item) => item.status === 200 && item.records > 0)
  && search.status === 200 && search.records > 0
  && communityExplore.status === 503 && communityExplore.code === 'account_pool_exhausted';
console.log(JSON.stringify({ loaded, scopeSizes, userReads, search, communityExplore, passed }));
process.exit(passed ? 0 : 1);
