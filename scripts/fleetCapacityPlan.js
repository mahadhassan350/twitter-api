// How many upstream accounts a daily request target needs.
//
// scripts/capacityPlan.js models concurrency — one request per second per
// account, which implies 86,400/day. That is not the binding constraint. X caps
// each account per operation per 15-minute window, and the best operations
// allow 500 (48,000/day) while search and followers allow 50 (4,800/day). Sizing
// from the concurrency number overestimates the fleet's capacity by between 2x
// and 18x depending on the endpoint mix.
//
// Allowances below were measured live on 2026-11-29; see
// reports/operation-allowance-survey-2026-11-29.md.
//
//   TARGET_PER_DAY=1000000 UTILISATION=0.6 node scripts/fleetCapacityPlan.js
//   SEARCH_PER_WINDOW=2000 node scripts/fleetCapacityPlan.js
//
// MIX is share-per-endpoint and defaults to the production mix observed in
// /metrics. Shares are normalised, so they need not sum to 1.
const WINDOWS_PER_DAY = 96; // 15-minute windows

const ALLOWANCE_PER_WINDOW = {
  UserByScreenName: 150,
  UserOriginalsTimeline: 250,
  UserTweetsAndReplies: 500,
  UserMedia: 500,
  Following: 500,
  BlueVerifiedFollowers: 500,
  Retweeters: 500,
  ListSearchTimeline: 500,
  ExplorePage: 500,
  HomeTimeline: 500,
  TweetDetail: 300,
  Followers: 50,
  UserHighlightsTweets: 50,
  SearchTimeline: 50
};

// Endpoint -> operation, for the routes that carry real traffic.
const ROUTE_OPERATION = {
  'user/info': 'UserByScreenName',
  'user/timeline': 'UserOriginalsTimeline',
  'user/replies': 'UserTweetsAndReplies',
  'user/media': 'UserMedia',
  'user/following': 'Following',
  'user/followers': 'Followers',
  'user/verified-followers': 'BlueVerifiedFollowers',
  'tweet/info': 'TweetDetail',
  'tweet/thread': 'TweetDetail',
  'tweet/retweets': 'Retweeters',
  'tweet/quotes': 'SearchTimeline',
  search: 'SearchTimeline'
};

// Observed production mix (/metrics, 2026-11-29).
const DEFAULT_MIX = {
  'user/info': 0.47,
  'user/timeline': 0.45,
  'tweet/retweets': 0.04,
  'tweet/thread': 0.02,
  'tweet/quotes': 0.02
};

function number(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const utilisation = Math.min(0.95, number('UTILISATION', 0.6));
const targetPerDay = number('TARGET_PER_DAY', 1_000_000);
const searchPerWindow = Number(process.env.SEARCH_PER_WINDOW) > 0
  ? Number(process.env.SEARCH_PER_WINDOW) : null;
const mix = process.env.MIX ? JSON.parse(process.env.MIX) : DEFAULT_MIX;

const perAccountPerDay = operation =>
  (ALLOWANCE_PER_WINDOW[operation] || 50) * WINDOWS_PER_DAY * utilisation;

// A mixed load is limited by the harmonic combination of its parts: the share of
// traffic going to a scarce operation costs far more fleet than its volume
// suggests.
const shares = Object.entries(mix);
const total = shares.reduce((sum, [, share]) => sum + share, 0);
let inverse = 0;
const breakdown = [];
for (const [route, rawShare] of shares) {
  const share = rawShare / total;
  const operation = ROUTE_OPERATION[route] || 'SearchTimeline';
  const capacity = perAccountPerDay(operation);
  inverse += share / capacity;
  breakdown.push({ route, operation, share: Number(share.toFixed(4)), perAccountPerDay: Math.round(capacity) });
}
const effectivePerAccountPerDay = 1 / inverse;

console.log(JSON.stringify({
  assumptions: {
    utilisation,
    windowsPerDay: WINDOWS_PER_DAY,
    note: 'utilisation is the fraction of X\'s own per-account allowance considered safe to use'
  }
}, null, 1));
for (const row of breakdown) console.log(JSON.stringify({ type: 'mix', ...row }));
console.log(JSON.stringify({
  type: 'effective',
  perAccountPerDay: Math.round(effectivePerAccountPerDay),
  note: 'one account serves this many requests per day at the given mix and utilisation'
}));

for (const target of [targetPerDay, targetPerDay * 10]) {
  console.log(JSON.stringify({
    type: 'fleet',
    targetPerDay: target,
    accountsNeeded: Math.ceil(target / effectivePerAccountPerDay),
    atUtilisation: utilisation
  }));
}

// Search is sized per window, because that is how its cap is enforced.
if (searchPerWindow) {
  const perAccount = ALLOWANCE_PER_WINDOW.SearchTimeline * utilisation;
  console.log(JSON.stringify({
    type: 'search',
    requestsPerWindow: searchPerWindow,
    requestsPerDay: searchPerWindow * WINDOWS_PER_DAY,
    searchCapableAccountsNeeded: Math.ceil(searchPerWindow / perAccount),
    perAccountPerWindow: Math.round(perAccount),
    note: 'only accounts X has not restricted for search count towards this'
  }));
}
