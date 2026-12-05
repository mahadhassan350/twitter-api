import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';

if (process.argv.includes('--consumers')) {
  const response = await fetch('http://127.0.0.1:3000/metrics', {
    headers: {
      'x-rapidapi-proxy-secret': process.env.RAPIDAPI_PROXY_SECRET,
      'x-rapidapi-user': 'internal-incident-read',
      'x-rapidapi-subscription': 'PRO'
    },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`Metrics HTTP ${response.status}`);
  const metrics = await response.json();
  const consumers = new Map();
  for (const [key, count] of Object.entries(metrics.counters || {})) {
    if (!key.startsWith('http_requests_total{')) continue;
    const labels = Object.fromEntries(key.slice(key.indexOf('{') + 1, -1).split(',').map(label => {
      const separator = label.indexOf('=');
      return [label.slice(0, separator), label.slice(separator + 1)];
    }));
    if (!['/search', '/explore/search-twitter', '/explore/search-twitter-v2', '/explore/search-twitter-v3'].includes(labels.route)) continue;
    if (!/^rapidapi:[\w.@-]{1,100}$/.test(labels.customer || '')) continue;
    const consumer = consumers.get(labels.customer) || { username: labels.customer.slice(9), requests: 0, statuses: {} };
    consumer.requests += count;
    consumer.statuses[labels.status] = (consumer.statuses[labels.status] || 0) + count;
    consumers.set(labels.customer, consumer);
  }
  console.log(JSON.stringify({
    measuredAt: new Date().toISOString(),
    metricsStartedAt: metrics.started_at,
    consumers: [...consumers.values()].sort((a, b) => b.requests - a.requests).slice(0, 10)
  }));
  process.exit();
}

const requests = new Map();
const routes = new Map();
const seconds = new Map();
const minutes = new Map();
const queries = new Map();
const upstreamCodes = new Map();
const shapes = new Map();
const methods = new Map();
const products = new Map();
const operatorsUsed = new Map();
const days = new Map();
const hours = new Map();
const historyMode = process.argv.includes('--history');
let cursorRequests = 0;
let firstTime = Infinity;
let lastTime = 0;
let searchRequests = 0;

function increment(map, key) {
  map.set(key, (map.get(key) || 0) + 1);
}

function observeRequest(target, time, method, status) {
  let url;
  try { url = new URL(target, 'http://diagnostic.invalid'); } catch { return; }
  if (time < Date.parse(historyMode ? '2026-11-14T00:00:00Z' : '2026-11-21T00:00:00Z')) return;
  const route = url.pathname;
  if (!/^\/(explore|search|user|post|tweet|community|list|batch|account)\b/.test(route)) return;
  firstTime = Math.min(firstTime, time);
  lastTime = Math.max(lastTime, time);
  increment(routes, JSON.stringify({ route, method, status }));
  increment(methods, method);
  if (!['/search', '/explore/search-twitter', '/explore/search-twitter-v2', '/explore/search-twitter-v3'].includes(route)) return;
  searchRequests += 1;
  const day = new Date(time).toISOString().slice(0, 10);
  const hour = new Date(time).toISOString().slice(0, 13);
  increment(days, day);
  increment(hours, hour);
  increment(seconds, Math.floor(time / 1000));
  increment(minutes, Math.floor(time / 60000));
  const query = url.searchParams.get('q') || url.searchParams.get('query') || '';
  const queryHash = createHash('sha256').update(query).digest('hex').slice(0, 12);
  increment(queries, queryHash);
  const operators = ['from', 'to', 'since', 'until', 'lang', 'filter', 'min_faves']
    .filter(operator => new RegExp(`\\b${operator}:`, 'i').test(query));
  const shape = {
    cursor: Boolean(url.searchParams.get('cursor')),
    requestedCount: url.searchParams.get('count') || url.searchParams.get('limit') || 'default',
    product: ['Latest', 'Top', 'People', 'Photos', 'Videos'].includes(url.searchParams.get('product'))
      ? url.searchParams.get('product') : 'default-or-other',
    queryLength: query.length <= 50 ? '1-50' : query.length <= 200 ? '51-200' : 'over-200',
    operators
  };
  increment(products, shape.product);
  if (shape.cursor) cursorRequests += 1;
  for (const operator of operators) increment(operatorsUsed, operator);
  increment(shapes, JSON.stringify(shape));
}

for await (const line of createInterface({ input: process.stdin })) {
  if (line.startsWith('{')) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event.reqId && event.req?.url) {
      requests.set(event.reqId, { target: event.req.url, time: Number(event.time), method: event.req.method });
    }
    const code = event.err?.upstreamErrorCode;
    if (code !== undefined && /^\d{1,5}$/.test(String(code))) increment(upstreamCodes, String(code));
    if (event.reqId && event.res?.statusCode && requests.has(event.reqId)) {
      const request = requests.get(event.reqId);
      observeRequest(request.target, request.time, request.method, event.res.statusCode);
      requests.delete(event.reqId);
    }
    continue;
  }

  const match = line.match(/\[([^\]]+)\] "([A-Z]+) ([^ ]+) HTTP\/[^"]+" (\d{3}) /);
  if (!match) continue;
  const stamp = match[1].replace(/^(\d+)\/(\w+)\/(\d+):/, '$2 $1 $3 ');
  const time = Date.parse(stamp);
  if (Number.isFinite(time)) observeRequest(match[3], time, match[2], Number(match[4]));
}

const top = (map, count) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, count);
console.log(JSON.stringify({
  measuredAt: new Date().toISOString(),
  firstRequestAt: Number.isFinite(firstTime) ? new Date(firstTime).toISOString() : null,
  lastRequestAt: lastTime ? new Date(lastTime).toISOString() : null,
  routes: top(routes, 25).map(([key, count]) => ({ ...JSON.parse(key), count })),
  searchRequests,
  searchRequestsByDayUTC: Object.fromEntries([...days.entries()].sort()),
  searchRequestsByHourUTC: Object.fromEntries([...hours.entries()].sort()),
  methods: Object.fromEntries(methods),
  searchProducts: Object.fromEntries(products),
  cursorRequests,
  searchOperators: Object.fromEntries(operatorsUsed),
  peakSearchRequestsPerSecond: seconds.size ? Math.max(...seconds.values()) : 0,
  peakSearchRequestsPerMinute: minutes.size ? Math.max(...minutes.values()) : 0,
  distinctSearchQueries: queries.size,
  mostRepeatedQueries: top(queries, 8).map(([queryHash, count]) => ({ queryHash, count })),
  searchShapes: top(shapes, 12).map(([key, count]) => ({ ...JSON.parse(key), count })),
  upstreamErrorCodes: Object.fromEntries(upstreamCodes)
}));
