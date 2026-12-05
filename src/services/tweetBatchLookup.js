// Every ID beyond the first costs one TweetResultByRestId call, made in series
// (~0.3 s each, measured live). 100 IDs finish in about 30 s, comfortably inside
// nginx's 65 s read timeout for this route; 200 would sit right at it and could
// time out after spending all 200 calls.
export const MAX_TWEET_IDS = 100;

// Names other scrapers and HTTP clients use for the same list. axios and qs send
// arrays as name[]=a&name[]=b.
const TWEET_ID_PARAMS = ['tweet_ids', 'tweet_ids[]', 'tweetIds', 'tweetIds[]', 'ids', 'ids[]'];

// One comma-separated value, repeated parameters, or both; spaces and a
// trailing comma are tolerated.
export function tweetIdList(value) {
  return [value].flat(Infinity)
    .filter(item => item !== undefined && item !== null)
    .flatMap(item => String(item).split(/[\s,]+/))
    .filter(Boolean);
}

export function requestedTweetIds(value) {
  const ids = tweetIdList(value);
  if (!ids.length || ids.length > MAX_TWEET_IDS || !ids.every(id=>/^\d{1,19}$/.test(id)) || new Set(ids).size!==ids.length) {
    const error=new Error(`tweet_ids must contain 1 to ${MAX_TWEET_IDS} distinct numeric post IDs, comma-separated or as repeated tweet_ids parameters.`);
    error.statusCode=400;error.code='bad_request';throw error;
  }
  return ids;
}

// Folds every accepted spelling into one canonical comma-separated tweet_ids,
// so the provider, the normalizer and the cache key all see the same list.
// With no ID parameter at all the query is returned untouched and the route's
// required-parameter check reports it.
export function tweetIdsQuery(query = {}) {
  const present = TWEET_ID_PARAMS.filter(name => query[name] !== undefined);
  if (!present.length) return query;
  const rest = Object.fromEntries(Object.entries(query).filter(([name]) => !TWEET_ID_PARAMS.includes(name)));
  return { ...rest, tweet_ids: requestedTweetIds(present.map(name => query[name])).join(',') };
}

export async function lookupTweetsIndividually(ids, fetchOne) {
  const tweets=[];
  // Serial requests keep this fallback bounded; do not burst across the account pool.
  for(const id of ids){
    const result=await fetchOne(id);
    const tweet=result?.tweets?.find(tweet=>tweet.id===id);
    if(!tweet){const error=new Error('X did not return every requested post.');error.statusCode=502;error.code='upstream_incomplete_post_lookup';error.publicMessage=true;throw error;}
    tweets.push(tweet);
  }
  return {tweets,source:'x_graphql'};
}
